// @vitest-environment node
// 重複規則產生時段的排程路由（src/app/api/cron/materialize-recurring/route.ts）：
//   - 讀啟用中的規則分頁讀到底（資料庫一次最多回 1000 筆）：第 1001 條規則也會產生時段
//   - 任何一頁失敗：回 500，不產生任何時段（不拿部分規則去產生）
//   - 新增失敗（撞到其他時段除外）、讀既有時段失敗：其他照做，整輪回 500（排程紀錄看得到）
//   - 總時限（50 秒）到了：不再處理，回 503；平台上限 maxDuration 60 秒
// 不連任何資料庫：連線換成假的；展開重複規則的計算換成「每條規則一個時段」，這裡只測讀規則。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAdmin, fakeBuilder, type FakeBuilder } from './helpers/fake-supabase'

const { createSupabaseAdminClient, computeOccurrences, revalidateTag, budgetExpired } = vi.hoisted(
  () => ({
    createSupabaseAdminClient: vi.fn(),
    computeOccurrences: vi.fn(),
    revalidateTag: vi.fn(),
    /** 總時限到了沒：每次檢查呼叫一次，預設永遠沒到 */
    budgetExpired: vi.fn(() => false),
  }),
)

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseAdminClient: () => createSupabaseAdminClient(),
  createSupabaseServerClient: vi.fn(),
}))
// availability-server 開頭 import 'server-only'，測試環境解析不到，整個模組 mock 掉。
// 沒有啟用中的範本（null）＝不依可預約時間過濾。
vi.mock('@/lib/availability-server', () => ({
  fetchActiveTemplate: vi.fn(async () => null),
  fetchUnavailableEvents: vi.fn(async () => []),
}))
vi.mock('@/lib/recurrence', () => ({ computeOccurrences }))
vi.mock('next/cache', () => ({ revalidateTag }))
vi.mock('@/lib/cron-budget', () => ({
  createCronBudget: () => ({
    remainingMs: () => 1000,
    expired: () => budgetExpired(),
    signal: () => new AbortController().signal,
  }),
}))

import { GET, maxDuration } from '@/app/api/cron/materialize-recurring/route'

type Builder = FakeBuilder & Record<'order' | 'range', ReturnType<typeof vi.fn>>
type SlotsBuilder = FakeBuilder & { insert: ReturnType<typeof vi.fn> }

const OCC = { startAt: '2026-12-10T02:00:00.000Z', endAt: '2026-12-10T03:00:00.000Z' }

const ruleRow = (i: number) => ({
  id: `rule-${i}`,
  tenant_id: 'tenant-1',
  member_id: 'm1',
  service_id: 'svc-1',
  freq: 'weekly',
  interval_n: 1,
  by_weekday: [4],
  by_month_day: null,
  start_date: '2026-12-01',
  start_time: '10:00',
  end_time: '11:00',
  end_condition: 'never',
  end_count: null,
  end_until: null,
})
const rowsOf = <T>(make: (i: number) => T, from: number, n: number) =>
  Array.from({ length: n }, (_, i) => make(from + i))
const page = <T>(rows: T[]) => ({ data: rows, error: null })

/** recurring_rules 依序回 rulePages 的下一頁（用完回空頁）；availability_slots 沒有既有時段、新增都成功 */
function setup(rulePages: unknown[]) {
  const ruleBuilders: Builder[] = []
  const insert = vi.fn(async () => ({ error: null }))
  let n = 0
  const admin = fakeAdmin({
    recurring_rules: () => {
      const b = fakeBuilder(rulePages[n++] ?? page([])) as Builder
      b.order = vi.fn(() => b)
      b.range = vi.fn(() => b)
      ruleBuilders.push(b)
      return b
    },
    availability_slots: () => {
      const b = fakeBuilder(page([])) as SlotsBuilder
      b.insert = insert
      return b
    },
  })
  createSupabaseAdminClient.mockReturnValue(admin)
  return { admin, ruleBuilders, insert }
}

const req = () =>
  new Request('http://localhost/api/cron/materialize-recurring', {
    headers: { authorization: 'Bearer s3cret' },
  })

const insertedRuleIds = (insert: ReturnType<typeof vi.fn>) =>
  insert.mock.calls.map((args) => (args[0] as { recurring_rule_id: string }).recurring_rule_id)

describe('重複規則產生時段排程路由：讀規則分頁讀到底', () => {
  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', 's3cret')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    createSupabaseAdminClient.mockReset()
    computeOccurrences.mockReset()
    computeOccurrences.mockReturnValue([OCC])
    revalidateTag.mockReset()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('只讀啟用中的規則、依 id 排序、從第 0 筆開始讀', async () => {
    const { ruleBuilders, insert } = setup([page([ruleRow(0)])])

    const res = await GET(req())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(ruleBuilders).toHaveLength(1)
    expect(ruleBuilders[0]!.eq).toHaveBeenCalledWith('is_active', true)
    expect(ruleBuilders[0]!.order.mock.calls).toEqual([['id']])
    expect(ruleBuilders[0]!.range).toHaveBeenCalledWith(0, 999)
    expect(insertedRuleIds(insert)).toEqual(['rule-0'])
    expect(body).toMatchObject({ rules: 1, created: 1 })
  })

  it('剛好 1000 條：再讀一頁（0 條）才停，1000 條都產生時段', async () => {
    const { ruleBuilders, insert } = setup([page(rowsOf(ruleRow, 0, 1000)), page([])])

    const body = await (await GET(req())).json()

    expect(ruleBuilders).toHaveLength(2)
    expect(ruleBuilders[1]!.range).toHaveBeenCalledWith(1000, 1999)
    expect(insert).toHaveBeenCalledTimes(1000)
    expect(body).toMatchObject({ rules: 1000, created: 1000 })
  })

  it('1001 條：第 1001 條（第二頁）的規則也有產生時段', async () => {
    const { ruleBuilders, insert } = setup([page(rowsOf(ruleRow, 0, 1000)), page([ruleRow(1000)])])

    const body = await (await GET(req())).json()

    expect(ruleBuilders).toHaveLength(2)
    expect(insert).toHaveBeenCalledTimes(1001)
    expect(insertedRuleIds(insert)).toContain('rule-1000')
    expect(body).toMatchObject({ rules: 1001, created: 1001 })
  })

  it.each([
    ['第一頁失敗', [{ data: null, error: { message: 'boom' } }]],
    ['第二頁失敗', [page(rowsOf(ruleRow, 0, 1000)), { data: null, error: { message: 'boom' } }]],
  ])('%s → 500，不產生任何時段', async (_name, pages) => {
    const { admin, insert } = setup(pages)

    const res = await GET(req())

    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'boom' })
    expect(computeOccurrences).not.toHaveBeenCalled()
    expect(insert).not.toHaveBeenCalled()
    expect(admin.from).not.toHaveBeenCalledWith('availability_slots')
    expect(revalidateTag).not.toHaveBeenCalled()
  })
})

// 「時段是否已存在」用時間值比對：資料庫回 +00:00 結尾、程式產生 .000Z 結尾，要視為同一時間；
// 已存在的不分狀態（教練關閉的 cancelled 也算），不可重建成可預約；讀既有時段失敗就跳過那條規則、不新增。
describe('重複規則產生時段排程路由：既有時段的比對', () => {
  /** availability_slots 第 n 次讀取回 existingReads[n]（用完回空清單）；新增都成功 */
  function setupExisting(rules: unknown[], existingReads: unknown[]) {
    const insert = vi.fn(async () => ({ error: null }))
    const slotBuilders: SlotsBuilder[] = []
    let n = 0
    const admin = fakeAdmin({
      recurring_rules: () => {
        const b = fakeBuilder(page(rules)) as Builder
        b.order = vi.fn(() => b)
        b.range = vi.fn(() => b)
        return b
      },
      availability_slots: () => {
        const b = fakeBuilder(existingReads[n++] ?? page([])) as SlotsBuilder
        b.insert = insert
        slotBuilders.push(b)
        return b
      },
    })
    createSupabaseAdminClient.mockReturnValue(admin)
    return { insert, slotBuilders }
  }

  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', 's3cret')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    createSupabaseAdminClient.mockReset()
    computeOccurrences.mockReset()
    computeOccurrences.mockReturnValue([OCC])
    revalidateTag.mockReset()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('資料庫回 +00:00、程式產生 .000Z 的同一時間 → 視為已存在，不新增', async () => {
    const { insert } = setupExisting(
      [ruleRow(0)],
      [page([{ start_at: '2026-12-10T02:00:00+00:00' }])],
    )

    const res = await GET(req())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(insert).not.toHaveBeenCalled()
    expect(body).toMatchObject({ created: 0, read_failed: 0 })
    expect(revalidateTag).not.toHaveBeenCalled()
  })

  it('教練已關閉（cancelled）的時段不重建：讀既有時段不篩狀態，同一時間就不新增', async () => {
    const { insert, slotBuilders } = setupExisting(
      [ruleRow(0)],
      [page([{ start_at: '2026-12-10T02:00:00+00:00', status: 'cancelled' }])],
    )

    const body = await (await GET(req())).json()

    expect(insert).not.toHaveBeenCalled()
    expect(body).toMatchObject({ created: 0 })
    // 只依規則篩，不帶任何狀態條件（帶了 status 就會漏掉已關閉的時段）
    expect(slotBuilders[0]!.eq.mock.calls).toEqual([['recurring_rule_id', 'rule-0']])
    expect(slotBuilders[0]!.in).not.toHaveBeenCalled()
    expect(slotBuilders[0]!.neq).not.toHaveBeenCalled()
  })

  it('不同時間才新增：既有時段在別的時間，這個時間照常新增', async () => {
    const { insert } = setupExisting(
      [ruleRow(0)],
      [page([{ start_at: '2026-12-17T02:00:00+00:00' }])],
    )

    const body = await (await GET(req())).json()

    expect(insertedRuleIds(insert)).toEqual(['rule-0'])
    expect(body).toMatchObject({ created: 1 })
  })

  it('讀既有時段失敗 → 那條規則不新增、記 read_failed，其他規則照常產生，整輪回 500', async () => {
    const { insert } = setupExisting(
      [ruleRow(0), ruleRow(1)],
      [{ data: null, error: { message: 'boom' } }, page([])],
    )

    const res = await GET(req())
    const body = await res.json()

    expect(res.status).toBe(500)
    expect(insertedRuleIds(insert)).toEqual(['rule-1'])
    expect(body).toMatchObject({ rules: 2, created: 1, read_failed: 1 })
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('讀取既有時段失敗'),
      'boom',
      { ruleId: 'rule-0' },
    )
  })
})

// 新增失敗與總時限：撞到其他時段（排他限制 23P01）是正常略過；其他新增失敗要讓排程紀錄看得到（非 200）。
describe('重複規則產生時段排程路由：新增失敗與總時限', () => {
  const OCC2 = { startAt: '2026-12-17T02:00:00.000Z', endAt: '2026-12-17T03:00:00.000Z' }

  /** 新增依序回 insertResults 的下一個（用完回成功）；沒有既有時段 */
  function setupInsert(rules: unknown[], insertResults: unknown[]) {
    let n = 0
    const insert = vi.fn(async () => insertResults[n++] ?? { error: null })
    const admin = fakeAdmin({
      recurring_rules: () => {
        const b = fakeBuilder(page(rules)) as Builder
        b.order = vi.fn(() => b)
        b.range = vi.fn(() => b)
        return b
      },
      availability_slots: () => {
        const b = fakeBuilder(page([])) as SlotsBuilder
        b.insert = insert
        return b
      },
    })
    createSupabaseAdminClient.mockReturnValue(admin)
    return { insert }
  }

  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', 's3cret')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    createSupabaseAdminClient.mockReset()
    computeOccurrences.mockReset()
    computeOccurrences.mockReturnValue([OCC, OCC2])
    revalidateTag.mockReset()
    budgetExpired.mockReset()
    budgetExpired.mockReturnValue(false)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('平台上限 maxDuration 是 60 秒', () => {
    expect(maxDuration).toBe(60)
  })

  it('全部新增成功 → 200，insert_failed 0', async () => {
    setupInsert([ruleRow(0)], [])
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ created: 2, insert_failed: 0, read_failed: 0 })
  })

  it('撞到其他時段（23P01）→ 略過、仍回 200', async () => {
    setupInsert([ruleRow(0)], [{ error: { code: '23P01', message: 'conflict' } }])
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ created: 1, skipped: 1, insert_failed: 0 })
    expect(console.error).not.toHaveBeenCalled()
  })

  it('其他新增失敗 → 記 insert_failed、其他時段與規則照常新增，整輪回 500', async () => {
    const { insert } = setupInsert(
      [ruleRow(0), ruleRow(1)],
      [{ error: { code: '23503', message: 'fk' } }],
    )
    const res = await GET(req())
    const body = await res.json()

    expect(res.status).toBe(500)
    expect(insert).toHaveBeenCalledTimes(4)
    expect(body).toMatchObject({ rules: 2, created: 3, skipped: 0, insert_failed: 1 })
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('新增時段失敗'), 'fk', {
      ruleId: 'rule-0',
    })
    // 成功新增的團隊仍更新公開時段快取
    expect(revalidateTag).toHaveBeenCalled()
  })

  it('撞到其他時段與其他失敗同時發生 → 500，兩個數字分開記', async () => {
    setupInsert(
      [ruleRow(0)],
      [{ error: { code: '23P01', message: 'conflict' } }, { error: { message: 'boom' } }],
    )
    const res = await GET(req())
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ created: 0, skipped: 1, insert_failed: 1 })
  })

  it('還沒開始就超過總時限 → 503、停在 rule，不新增', async () => {
    budgetExpired.mockReturnValue(true)
    const { insert } = setupInsert([ruleRow(0)], [])
    const res = await GET(req())

    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ timedOut: true, stage: 'rule', created: 0 })
    expect(insert).not.toHaveBeenCalled()
  })

  it('新增到一半超過總時限 → 503、停在 insert，已新增的保留，後面的規則不處理', async () => {
    // 檢查順序：規則 0 開始前（未到）→ 第 1 個時段前（未到）→ 第 2 個時段前（到了）
    budgetExpired.mockReturnValueOnce(false).mockReturnValueOnce(false).mockReturnValue(true)
    const { insert } = setupInsert([ruleRow(0), ruleRow(1)], [])
    const res = await GET(req())

    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ timedOut: true, stage: 'insert', created: 1 })
    expect(insertedRuleIds(insert)).toEqual(['rule-0'])
    // 已新增的時段要讓公開頁看得到
    expect(revalidateTag).toHaveBeenCalled()
  })

  it('第一條規則做完、第二條開始前超過總時限 → 503、停在 rule', async () => {
    budgetExpired
      .mockReturnValueOnce(false) // 規則 0 開始前
      .mockReturnValueOnce(false) // 規則 0 第 1 個時段
      .mockReturnValueOnce(false) // 規則 0 第 2 個時段
      .mockReturnValue(true) // 規則 1 開始前
    const { insert } = setupInsert([ruleRow(0), ruleRow(1)], [])
    const res = await GET(req())

    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ timedOut: true, stage: 'rule', created: 2 })
    expect(insertedRuleIds(insert)).toEqual(['rule-0', 'rule-0'])
  })
})
