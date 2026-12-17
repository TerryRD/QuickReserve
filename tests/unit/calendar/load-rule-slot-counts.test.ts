// @vitest-environment node
// 重複規則頁的「每條規則未來時段數」（load-rule-slot-counts.ts）：
//   - 資料庫一次最多回 1000 筆：剛好 1000 筆要再讀一頁、1001 筆要讀到第二頁（第 1001 個時段要算到）
//   - 規則 id 分批（每批 200 個），每一批各自分頁讀到底
//   - 條件（未來、沒取消）與穩定排序帶對
//   - 任何一頁、任何一批失敗都丟錯，不回部分的數字
// 不連任何資料庫：連線換成假的。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import { DB_PAGE_SIZE, IN_ID_CHUNK } from '@/lib/supabase/read-all'
import { fakeAdmin, fakeBuilder, type FakeBuilder } from '../helpers/fake-supabase'

vi.mock('server-only', () => ({}))

import { loadRuleSlotCounts } from '@/app/(tenant)/calendar/rules/load-rule-slot-counts'

type AnyClient = SupabaseClient<Database>
type Builder = FakeBuilder & Record<'order' | 'range', ReturnType<typeof vi.fn>>

const DB_ERROR = { message: 'boom', code: 'XX000' }
const NOW = new Date('2026-12-03T04:00:00.000Z')

const slot = (i: number, ruleId: string) => ({ id: `slot-${i}`, recurring_rule_id: ruleId })
const slotsOf = (ruleId: string, from: number, n: number) =>
  Array.from({ length: n }, (_, i) => slot(from + i, ruleId))

/**
 * 每次 from('availability_slots') 依序回 results 的下一個結果；results 也可以是
 * 「依這次的 builder 決定結果」的函式（依帶進來的規則 id 與 range 回資料）。記下每一次的 builder。
 */
function pagedClient(results: unknown[] | ((b: Builder) => unknown)) {
  const builders: Builder[] = []
  let n = 0
  const client = fakeAdmin({
    availability_slots: () => {
      const result =
        typeof results === 'function'
          ? () => (results as (b: Builder) => unknown)(b)
          : (results[n++] ?? { data: [], error: null })
      const b = fakeBuilder(result) as Builder
      b.order = vi.fn(() => b)
      b.range = vi.fn(() => b)
      builders.push(b)
      return b
    },
  })
  return { client: client as unknown as AnyClient, builders }
}

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('loadRuleSlotCounts：每條規則的未來時段數讀到底', () => {
  it('不足 1000 個：只讀一頁；條件、排序、範圍都帶對，依規則累加', async () => {
    const { client, builders } = pagedClient([
      { data: [...slotsOf('r1', 0, 2), ...slotsOf('r2', 2, 1)], error: null },
    ])
    const counts = await loadRuleSlotCounts({ supabase: client, ruleIds: ['r1', 'r2'], now: NOW })
    expect(counts).toEqual({ r1: 2, r2: 1 })
    expect(builders).toHaveLength(1)
    const b = builders[0]!
    expect(b.in).toHaveBeenCalledWith('recurring_rule_id', ['r1', 'r2'])
    expect(b.gte).toHaveBeenCalledWith('start_at', NOW.toISOString())
    expect(b.neq).toHaveBeenCalledWith('status', 'cancelled')
    // 排序要穩定（唯一的 id），分頁之間才不會重複或漏掉
    expect(b.order.mock.calls).toEqual([['id']])
    expect(b.range).toHaveBeenCalledWith(0, DB_PAGE_SIZE - 1)
  })

  it('剛好 1000 個：再讀一頁（0 筆）才停，1000 個都算到', async () => {
    const { client, builders } = pagedClient([
      { data: slotsOf('r1', 0, 1000), error: null },
      { data: [], error: null },
    ])
    const counts = await loadRuleSlotCounts({ supabase: client, ruleIds: ['r1'], now: NOW })
    expect(counts).toEqual({ r1: 1000 })
    expect(builders).toHaveLength(2)
    expect(builders[1]!.range).toHaveBeenCalledWith(1000, 1999)
  })

  it('1001 個：第 1001 個時段（另一條規則的）有算到', async () => {
    const { client, builders } = pagedClient([
      { data: slotsOf('r1', 0, 1000), error: null },
      { data: slotsOf('r2', 1000, 1), error: null },
    ])
    const counts = await loadRuleSlotCounts({ supabase: client, ruleIds: ['r1', 'r2'], now: NOW })
    expect(counts).toEqual({ r1: 1000, r2: 1 })
    expect(builders).toHaveLength(2)
  })

  it('跨好幾頁（2500 個）：讀三頁，全部算到', async () => {
    const { client, builders } = pagedClient([
      { data: slotsOf('r1', 0, 1000), error: null },
      { data: slotsOf('r1', 1000, 1000), error: null },
      { data: slotsOf('r1', 2000, 500), error: null },
    ])
    const counts = await loadRuleSlotCounts({ supabase: client, ruleIds: ['r1'], now: NOW })
    expect(counts).toEqual({ r1: 2500 })
    expect(builders.map((b) => b.range.mock.calls[0])).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ])
  })

  it('規則上百條：規則 id 每批最多 200 個，每批各自讀到底，全部合起來', async () => {
    const ruleIds = Array.from({ length: 450 }, (_, i) => `r-${i}`) // 3 批：200、200、50
    // 假資料庫：每條規則 5 個時段，依這次帶的規則 id 與 range 回資料（第一批 1000 個 → 要讀第二頁）
    const { client, builders } = pagedClient((b) => {
      const ids = b.in.mock.calls[0]![1] as string[]
      const [from, to] = b.range.mock.calls[0]! as [number, number]
      const all = ids.flatMap((id) => slotsOf(id, 0, 5))
      return { data: all.slice(from, to + 1), error: null }
    })
    const counts = await loadRuleSlotCounts({ supabase: client, ruleIds, now: NOW })

    expect(Object.keys(counts)).toHaveLength(450)
    expect(Object.values(counts).every((n) => n === 5)).toBe(true)
    const chunks = builders.map((b) => b.in.mock.calls[0]![1] as string[])
    expect(Math.max(...chunks.map((c) => c.length))).toBe(IN_ID_CHUNK)
    expect(new Set(chunks.flat())).toEqual(new Set(ruleIds))
    // 第一批 200 條 × 5＝1000 個，剛好一頁 → 再讀一頁；第二批同；第三批 250 個一頁
    expect(builders).toHaveLength(5)
  })

  it('沒有規則：不查資料庫，回空物件', async () => {
    const { client } = pagedClient([])
    await expect(loadRuleSlotCounts({ supabase: client, ruleIds: [], now: NOW })).resolves.toEqual(
      {},
    )
    expect((client as unknown as { from: ReturnType<typeof vi.fn> }).from).not.toHaveBeenCalled()
  })

  it('任何一頁、任何一批失敗：丟「讀取規則的時段數失敗」，不回部分的數字', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const firstPage = pagedClient([{ data: null, error: DB_ERROR }])
    await expect(
      loadRuleSlotCounts({ supabase: firstPage.client, ruleIds: ['r1'], now: NOW }),
    ).rejects.toThrow('讀取規則的時段數失敗')

    const secondPage = pagedClient([
      { data: slotsOf('r1', 0, 1000), error: null },
      { data: null, error: DB_ERROR },
    ])
    await expect(
      loadRuleSlotCounts({ supabase: secondPage.client, ruleIds: ['r1'], now: NOW }),
    ).rejects.toThrow('讀取規則的時段數失敗')

    // 第一批成功、第二批失敗
    const secondChunk = pagedClient([
      { data: slotsOf('r-0', 0, 3), error: null },
      { data: null, error: DB_ERROR },
    ])
    await expect(
      loadRuleSlotCounts({
        supabase: secondChunk.client,
        ruleIds: Array.from({ length: 201 }, (_, i) => `r-${i}`),
        now: NOW,
      }),
    ).rejects.toThrow('讀取規則的時段數失敗')
  })
})
