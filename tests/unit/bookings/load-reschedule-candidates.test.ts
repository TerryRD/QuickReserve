// @vitest-environment node
// 教練代改期頁的候選時段與已佔名額讀取（load-reschedule-candidates.ts）：
//   - 資料庫一次最多回 1000 筆：剛好 1000 筆要再讀一頁、第 1001 筆要讀到、跨好幾頁要讀到底
//   - 已佔名額只查候選時段，時段 id 分批（每批 200 個），每一批各自分頁讀到底
//   - 第 1001 筆時段出現在清單、第 1001 筆預約讓那個時段被算成已滿或被排除
//   - 任何一頁失敗都丟錯，不回部分或空的結果
// 不連任何資料庫：連線換成假的。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import { IN_ID_CHUNK } from '@/lib/supabase/read-all'
import { fakeAdmin, fakeBuilder, type FakeBuilder } from '../helpers/fake-supabase'

vi.mock('server-only', () => ({}))

import {
  loadRescheduleCandidateSlots,
  loadRescheduleTakenRows,
} from '@/app/(tenant)/bookings/[bookingId]/reschedule/load-reschedule-candidates'
import { buildRescheduleDays } from '@/app/(tenant)/bookings/[bookingId]/reschedule/reschedule-options'

type AnyClient = SupabaseClient<Database>
type Builder = FakeBuilder & Record<'gt' | 'or' | 'order' | 'range', ReturnType<typeof vi.fn>>

const DB_ERROR = { message: 'boom', code: 'XX000' }
const TENANT_ID = 'tenant-1'
const NOW = '2099-12-01T00:00:00.000Z'
const EXPIRES = '2100-01-01T00:00:00.000Z'

function slotRow(i: number) {
  return {
    id: `slot-${i}`,
    start_at: '2099-12-06T02:00:00.000Z',
    end_at: '2099-12-06T03:00:00.000Z',
    member_id: 'm1',
  }
}
function takenRow(i: number, slotId = 'slot-0', customerId = `c-${i}`) {
  return { slot_id: slotId, customer_id: customerId }
}
const rowsOf = <T>(make: (i: number) => T, from: number, n: number) =>
  Array.from({ length: n }, (_, i) => make(from + i))

/** 每次 from(table) 依序回 results 的下一個結果，或依這次的 builder 決定結果；記下每一次的 builder */
function pagedClient(table: string, results: unknown[] | ((b: Builder) => unknown)) {
  const builders: Builder[] = []
  let n = 0
  const client = fakeAdmin({
    [table]: () => {
      const result =
        typeof results === 'function'
          ? () => (results as (b: Builder) => unknown)(b)
          : (results[n++] ?? { data: [], error: null })
      const b = fakeBuilder(result) as Builder
      for (const m of ['gt', 'or', 'order', 'range'] as const) b[m] = vi.fn(() => b)
      builders.push(b)
      return b
    },
  })
  return { client, builders }
}

const candidates = (client: unknown, purchaseExpiresAt: string | null = EXPIRES) =>
  loadRescheduleCandidateSlots({
    supabase: client as AnyClient,
    tenantId: TENANT_ID,
    serviceId: 'svc-1',
    originalSlotId: 'slot-old',
    nowIso: NOW,
    purchaseExpiresAt,
  })

const taken = (client: unknown, slotIds: string[]) =>
  loadRescheduleTakenRows({ supabase: client as AnyClient, tenantId: TENANT_ID, slotIds })

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('loadRescheduleCandidateSlots：候選時段分頁讀到底', () => {
  it('不足 1000 個：只讀一頁；條件、排序、範圍都帶對', async () => {
    const { client, builders } = pagedClient('availability_slots', [
      { data: rowsOf(slotRow, 0, 3), error: null },
    ])
    expect(await candidates(client)).toHaveLength(3)
    expect(builders).toHaveLength(1)
    const b = builders[0]!
    expect(b.eq.mock.calls).toEqual([
      ['tenant_id', TENANT_ID],
      ['service_id', 'svc-1'],
    ])
    expect(b.in).toHaveBeenCalledWith('status', ['available', 'pending'])
    expect(b.gt).toHaveBeenCalledWith('start_at', NOW)
    expect(b.neq).toHaveBeenCalledWith('id', 'slot-old')
    expect(b.lte).toHaveBeenCalledWith('start_at', EXPIRES)
    // 排序要穩定（最後用 id），分頁之間才不會重複或漏掉
    expect(b.order.mock.calls).toEqual([['start_at'], ['id']])
    expect(b.range).toHaveBeenCalledWith(0, 999)
  })

  it('堂數沒有到期日：不加上課時間上限', async () => {
    const { client, builders } = pagedClient('availability_slots', [{ data: [], error: null }])
    await expect(candidates(client, null)).resolves.toEqual([])
    expect(builders[0]!.lte).not.toHaveBeenCalled()
  })

  it('剛好 1000 個：再讀一頁（0 筆）才停，1000 個都在', async () => {
    const { client, builders } = pagedClient('availability_slots', [
      { data: rowsOf(slotRow, 0, 1000), error: null },
      { data: [], error: null },
    ])
    expect(await candidates(client)).toHaveLength(1000)
    expect(builders).toHaveLength(2)
    expect(builders[1]!.range).toHaveBeenCalledWith(1000, 1999)
  })

  it('1001 個：第 1001 個時段在第二頁，有出現在可改的清單裡', async () => {
    const { client } = pagedClient('availability_slots', [
      { data: rowsOf(slotRow, 0, 1000), error: null },
      { data: rowsOf(slotRow, 1000, 1), error: null },
    ])
    const slots = await candidates(client)
    expect(slots).toHaveLength(1001)
    const days = buildRescheduleDays(slots, [], {
      customerId: 'c1',
      maxCapacity: 1,
      memberNames: new Map(),
    })
    expect(days.flatMap((d) => d.slots.map((s) => s.id))).toContain('slot-1000')
  })

  it('跨好幾頁（2500 個）：讀三頁，順序不變', async () => {
    const { client, builders } = pagedClient('availability_slots', [
      { data: rowsOf(slotRow, 0, 1000), error: null },
      { data: rowsOf(slotRow, 1000, 1000), error: null },
      { data: rowsOf(slotRow, 2000, 500), error: null },
    ])
    const slots = await candidates(client)
    expect(slots.map((s) => s.id)).toEqual(rowsOf((i) => `slot-${i}`, 0, 2500))
    expect(builders.map((b) => b.range.mock.calls[0])).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ])
  })

  it('第一頁或後面的頁失敗：都丟「讀取可改期時段失敗」，不當成沒有時段', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const first = pagedClient('availability_slots', [{ data: null, error: DB_ERROR }])
    await expect(candidates(first.client)).rejects.toThrow('讀取可改期時段失敗')

    const second = pagedClient('availability_slots', [
      { data: rowsOf(slotRow, 0, 1000), error: null },
      { data: null, error: DB_ERROR },
    ])
    await expect(candidates(second.client)).rejects.toThrow('讀取可改期時段失敗')
  })
})

describe('loadRescheduleTakenRows：已佔名額依候選時段 id 分批、每批分頁讀到底', () => {
  it('不足 1000 筆：只讀一頁；只查候選時段、與 slot_taken_count 相同的狀態條件、排序穩定', async () => {
    const { client, builders } = pagedClient('bookings', [
      { data: [takenRow(0), takenRow(1)], error: null },
    ])
    expect(await taken(client, ['slot-0', 'slot-1'])).toEqual([takenRow(0), takenRow(1)])
    const b = builders[0]!
    expect(b.select).toHaveBeenCalledWith('slot_id, customer_id')
    expect(b.eq.mock.calls).toEqual([['tenant_id', TENANT_ID]])
    expect(b.in).toHaveBeenCalledWith('slot_id', ['slot-0', 'slot-1'])
    expect(b.or).toHaveBeenCalledWith('status.neq.cancelled,cancel_category.eq.late_cancel')
    expect(b.order.mock.calls).toEqual([['id']])
    expect(b.range).toHaveBeenCalledWith(0, 999)
  })

  it('沒有候選時段：不查資料庫，回空陣列', async () => {
    const { client } = pagedClient('bookings', [])
    await expect(taken(client, [])).resolves.toEqual([])
    expect(client.from).not.toHaveBeenCalled()
  })

  it('剛好 1000 筆：再讀一頁才停，1000 筆都在', async () => {
    const { client, builders } = pagedClient('bookings', [
      { data: rowsOf((i) => takenRow(i), 0, 1000), error: null },
      { data: [], error: null },
    ])
    expect(await taken(client, ['slot-0'])).toHaveLength(1000)
    expect(builders).toHaveLength(2)
  })

  it('1001 筆：第 1001 筆預約讓那個時段被算成已滿，不出現在清單', async () => {
    // 1000 筆佔掉 slot-0 以外的時段；第 1001 筆佔掉 slot-0（一對一，名額 1）
    const { client } = pagedClient('bookings', [
      { data: rowsOf((i) => takenRow(i, 'slot-1'), 0, 1000), error: null },
      { data: [takenRow(1000, 'slot-0')], error: null },
    ])
    const rows = await taken(client, ['slot-0', 'slot-1', 'slot-2'])
    expect(rows).toHaveLength(1001)
    const days = buildRescheduleDays(rowsOf(slotRow, 0, 3), rows, {
      customerId: 'c1',
      maxCapacity: 1,
      memberNames: new Map(),
    })
    expect(days.flatMap((d) => d.slots.map((s) => s.id))).toEqual(['slot-2'])
  })

  it('1001 筆：第 1001 筆是這位學員自己的預約 → 那個時段被排除（團班還有名額也一樣）', async () => {
    const { client } = pagedClient('bookings', [
      { data: rowsOf((i) => takenRow(i, 'slot-1'), 0, 1000), error: null },
      { data: [takenRow(1000, 'slot-0', 'c1')], error: null },
    ])
    const rows = await taken(client, ['slot-0', 'slot-1', 'slot-2'])
    const days = buildRescheduleDays(rowsOf(slotRow, 0, 3), rows, {
      customerId: 'c1',
      maxCapacity: 5000,
      memberNames: new Map(),
    })
    expect(days.flatMap((d) => d.slots.map((s) => s.id))).toEqual(['slot-1', 'slot-2'])
  })

  it('候選時段上千個：時段 id 每批最多 200 個，每批各自讀到底，全部合起來', async () => {
    const slotIds = rowsOf((i) => `slot-${i}`, 0, 450) // 3 批：200、200、50
    // 假資料庫：每個時段 5 筆，依這次帶的時段 id 與 range 回資料（第一批 1000 筆 → 要讀第二頁）
    const { client, builders } = pagedClient('bookings', (b) => {
      const ids = b.in.mock.calls[0]![1] as string[]
      const [from, to] = b.range.mock.calls[0]! as [number, number]
      const all = ids.flatMap((id) => rowsOf((i) => takenRow(i, id), 0, 5))
      return { data: all.slice(from, to + 1), error: null }
    })
    const rows = await taken(client, slotIds)
    expect(rows).toHaveLength(450 * 5)
    const chunks = builders.map((b) => b.in.mock.calls[0]![1] as string[])
    expect(Math.max(...chunks.map((c) => c.length))).toBe(IN_ID_CHUNK)
    expect(new Set(chunks.flat())).toEqual(new Set(slotIds))
    expect(builders).toHaveLength(5)
  })

  it('任何一頁、任何一批失敗：丟「讀取可改期時段失敗」，不當成都有名額', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const secondPage = pagedClient('bookings', [
      { data: rowsOf((i) => takenRow(i), 0, 1000), error: null },
      { data: null, error: DB_ERROR },
    ])
    await expect(taken(secondPage.client, ['slot-0'])).rejects.toThrow('讀取可改期時段失敗')

    const secondChunk = pagedClient('bookings', [
      { data: [takenRow(0)], error: null },
      { data: null, error: DB_ERROR },
    ])
    await expect(
      taken(
        secondChunk.client,
        rowsOf((i) => `slot-${i}`, 0, 201),
      ),
    ).rejects.toThrow('讀取可改期時段失敗')
  })
})
