// @vitest-environment node
// 建立／預覽重複規則（recurring-actions.ts）前的衝突檢查：查這位教練在規則期間內未取消的既有時段。
//   - 資料庫一次最多回 1000 筆：剛好 1000 筆要再讀一頁、第 1001 筆既有時段也要被列為衝突、跨頁讀到底
//   - 排序穩定（start_at、id），條件帶對（自己的時段、期間重疊、排除已取消）
//   - 任何一頁失敗：回錯誤（白話、不帶技術原因），不可當成沒有衝突，也不可以新增規則或時段
// 不連任何資料庫：連線換成假的。
import { beforeEach, describe, expect, it, vi } from 'vitest'

const requireTenantMember = vi.fn()
const createSupabaseServerClient = vi.fn()

vi.mock('@/lib/auth/get-session', () => ({
  requireTenantMember: () => requireTenantMember(),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => createSupabaseServerClient(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))
// 沒有可預約時間範本 → 不再依範本過濾，專心測衝突檢查
vi.mock('@/lib/availability-server', () => ({
  fetchActiveTemplate: vi.fn(async () => null),
  fetchUnavailableEvents: vi.fn(async () => []),
}))

import {
  createRecurringRuleAction,
  previewRecurringRuleAction,
} from '@/app/(tenant)/calendar/recurring-actions'

const TENANT_ID = '44444444-4444-4444-8444-444444444444'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const SESSION = { userId: 'u1', tenantId: TENANT_ID, memberId: 'm1', role: 'tenant_owner' }
const DB_ERROR = { message: 'boom', code: 'XX000' }

type Result = { data: unknown; error: unknown }
type Call = { method: string; args: unknown[] }

// 規則：2027-01-04 起每天 10:00–11:00，共 3 次（台灣時間 → UTC 02:00–03:00）
const RULE = {
  serviceId: SERVICE_ID,
  freq: 'daily' as const,
  intervalN: 1,
  startDate: '2027-01-04',
  startTime: '10:00',
  endTime: '11:00',
  endCondition: 'count' as const,
  endCount: 3,
}

/** 不撞到規則的既有時段（凌晨，規則期間內） */
function freeSlot(i: number) {
  return {
    id: `slot-${i}`,
    start_at: '2027-01-04T20:00:00.000Z',
    end_at: '2027-01-04T21:00:00.000Z',
    services: { name: '一對一' },
  }
}
/** 撞到規則第三次（2027-01-06 10:00–11:00）的既有時段 */
function clashSlot(i: number) {
  return {
    id: `slot-${i}`,
    start_at: '2027-01-06T02:30:00.000Z',
    end_at: '2027-01-06T03:30:00.000Z',
    services: { name: '團班' },
  }
}
const rowsOf = <T>(make: (i: number) => T, from: number, n: number) =>
  Array.from({ length: n }, (_, i) => make(from + i))

/**
 * 假連線：
 *   - services：回這個教練團隊的服務
 *   - availability_slots 的查詢：依序回 pages 的下一頁，記下每一頁的查詢呼叫；insert 記下來
 *   - recurring_rules 的 insert：回新規則 id
 */
function withDb(pages: Result[]) {
  const slotPages: Call[][] = []
  const inserts: { table: string; rows: unknown }[] = []
  let n = 0

  function slotQuery() {
    const calls: Call[] = []
    slotPages.push(calls)
    const result = pages[n++] ?? { data: [], error: null }
    const b: Record<string, unknown> = {
      then: (ok: (v: Result) => unknown, fail: (e: unknown) => unknown) =>
        Promise.resolve(result).then(ok, fail),
    }
    for (const m of ['select', 'eq', 'neq', 'gte', 'lte', 'order', 'range']) {
      b[m] = (...args: unknown[]) => {
        calls.push({ method: m, args })
        return b
      }
    }
    return b
  }

  const from = vi.fn((table: string) => {
    if (table === 'services') {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.maybeSingle = async () => ({ data: { id: SERVICE_ID, tenant_id: TENANT_ID }, error: null })
      return b
    }
    if (table === 'availability_slots') {
      const q = slotQuery()
      return {
        ...q,
        insert: vi.fn(async (rows: unknown) => {
          slotPages.pop()
          n--
          inserts.push({ table, rows })
          return { error: null }
        }),
      }
    }
    if (table === 'recurring_rules') {
      const b: Record<string, unknown> = {}
      b.insert = (rows: unknown) => {
        inserts.push({ table, rows })
        return b
      }
      b.select = () => b
      b.single = async () => ({ data: { id: 'rule-1' }, error: null })
      b.delete = () => b
      b.eq = async () => ({ error: null })
      return b
    }
    throw new Error(`測試沒有準備資料表 ${table}`)
  })
  createSupabaseServerClient.mockResolvedValue({ from })
  return { slotPages, inserts }
}

beforeEach(() => {
  vi.restoreAllMocks()
  requireTenantMember.mockReset().mockResolvedValue(SESSION)
  createSupabaseServerClient.mockReset()
})

describe('重複規則的衝突檢查：既有時段分頁讀到底', () => {
  it('不足 1000 個：只讀一頁；條件、排序、範圍都帶對', async () => {
    const { slotPages } = withDb([{ data: [clashSlot(0)], error: null }])
    const res = await previewRecurringRuleAction(RULE)
    expect(res.data).toEqual({
      occurrencesCount: 3,
      conflictsCount: 1,
      availabilitySkippedCount: 0,
    })

    expect(slotPages).toHaveLength(1)
    const calls = slotPages[0]!
    expect(calls).toContainEqual({ method: 'eq', args: ['member_id', 'm1'] })
    expect(calls).toContainEqual({ method: 'neq', args: ['status', 'cancelled'] })
    expect(calls).toContainEqual({ method: 'gte', args: ['end_at', '2027-01-04T02:00:00.000Z'] })
    expect(calls).toContainEqual({ method: 'lte', args: ['start_at', '2027-01-06T03:00:00.000Z'] })
    // 排序要穩定（最後用 id），分頁之間才不會重複或漏掉
    expect(calls.filter((c) => c.method === 'order').map((c) => c.args)).toEqual([
      ['start_at'],
      ['id'],
    ])
    expect(calls.filter((c) => c.method === 'range').map((c) => c.args)).toEqual([[0, 999]])
  })

  it('剛好 1000 個：再讀一頁（0 筆）才停', async () => {
    const { slotPages } = withDb([
      { data: rowsOf(freeSlot, 0, 1000), error: null },
      { data: [], error: null },
    ])
    const res = await previewRecurringRuleAction(RULE)
    expect(res.data?.conflictsCount).toBe(0)
    expect(slotPages).toHaveLength(2)
    expect(slotPages[1]!.find((c) => c.method === 'range')!.args).toEqual([1000, 1999])
  })

  it('1001 個：第 1001 個既有時段在第二頁，有被列為衝突', async () => {
    withDb([
      { data: rowsOf(freeSlot, 0, 1000), error: null },
      { data: [clashSlot(1000)], error: null },
    ])
    const res = await createRecurringRuleAction(RULE)
    expect(res.serverError).toBeUndefined()
    expect(res.data?.ruleId).toBeNull()
    expect(res.data?.conflicts).toEqual([
      {
        id: 'slot-1000',
        startAt: '2027-01-06T02:30:00.000Z',
        endAt: '2027-01-06T03:30:00.000Z',
        serviceName: '團班',
        hasBooking: false,
        bookingId: null,
      },
    ])
  })

  it('跨好幾頁（2500 個）：讀三頁，第三頁的衝突也算到；略過衝突時只新增沒撞到的兩次', async () => {
    const { slotPages, inserts } = withDb([
      { data: rowsOf(freeSlot, 0, 1000), error: null },
      { data: rowsOf(freeSlot, 1000, 1000), error: null },
      { data: [...rowsOf(freeSlot, 2000, 499), clashSlot(2499)], error: null },
    ])
    const res = await createRecurringRuleAction({ ...RULE, skipConflicts: true })
    expect(slotPages.map((p) => p.find((c) => c.method === 'range')!.args)).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ])
    expect(res.data).toMatchObject({ ruleId: 'rule-1', created: 2, skipped: 1 })
    expect(res.data?.conflicts.map((c) => c.id)).toEqual(['slot-2499'])
    const slotInsert = inserts.find((i) => i.table === 'availability_slots')!
    expect((slotInsert.rows as { start_at: string }[]).map((r) => r.start_at)).toEqual([
      '2027-01-04T02:00:00.000Z',
      '2027-01-05T02:00:00.000Z',
    ])
  })

  it('第一頁失敗：建立回錯誤（白話、不帶技術原因），沒有新增規則也沒有新增時段', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { inserts } = withDb([{ data: null, error: DB_ERROR }])
    const res = await createRecurringRuleAction({ ...RULE, skipConflicts: true })
    expect(res.data).toBeUndefined()
    expect(res.serverError).toEqual({
      code: 'SLOTS_READ_FAILED',
      message: '目前無法確認有沒有撞到既有時段，請稍後再試',
      details: null,
    })
    expect(inserts).toEqual([])
  })

  it('後面的頁失敗：一樣回錯誤，不拿前幾頁當成沒有衝突去新增', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { inserts } = withDb([
      { data: rowsOf(freeSlot, 0, 1000), error: null },
      { data: null, error: DB_ERROR },
    ])
    const res = await createRecurringRuleAction({ ...RULE, skipConflicts: true })
    expect(res.serverError?.code).toBe('SLOTS_READ_FAILED')
    expect(inserts).toEqual([])
  })

  it('預覽時讀取失敗：回錯誤，不回「0 個衝突」', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    withDb([{ data: null, error: DB_ERROR }])
    const res = await previewRecurringRuleAction(RULE)
    expect(res.data).toBeUndefined()
    expect(res.serverError?.code).toBe('SLOTS_READ_FAILED')
  })
})
