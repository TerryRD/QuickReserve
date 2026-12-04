// @vitest-environment node
// 教練端預約管理三個頁面（清單 M7、明細 M8 ④、代改期 M10）：查詢失敗不當成沒有、按鈕與標記的組合、
// 代改期的時段查詢條件。不連任何資料庫：後端連線換成假的，依資料表依序回傳準備好的結果。
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

type Result = {
  data: unknown
  error: { message: string; code?: string } | null
  count?: number | null
}
type Call = { table: string; method: string; args: unknown[] }

const h = vi.hoisted(() => ({
  session: null as unknown,
  queues: {} as Record<string, Result[]>,
  calls: [] as { table: string; method: string; args: unknown[] }[],
}))

/** 可以一路串接、最後 await 拿到結果的假查詢；每個呼叫都記下來，方便檢查查詢條件 */
function fakeQuery(table: string, result: Result) {
  const builder: Record<string | symbol, unknown> = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'then') {
          return (ok: (v: Result) => unknown, fail: (e: unknown) => unknown) =>
            Promise.resolve(result).then(ok, fail)
        }
        return (...args: unknown[]) => {
          h.calls.push({ table, method: String(prop), args })
          return builder
        }
      },
    },
  )
  return builder
}

const client = {
  from: (table: string) => {
    const next = h.queues[table]?.shift()
    if (!next) throw new Error(`測試沒有準備資料表 ${table} 的結果`)
    h.calls.push({ table, method: 'from', args: [] })
    return fakeQuery(table, next)
  },
  // 資料庫函式：結果放在 `rpc:函式名稱` 的佇列，呼叫參數一樣記下來
  rpc: async (name: string, args: unknown) => {
    const key = `rpc:${name}`
    const next = h.queues[key]?.shift()
    if (!next) throw new Error(`測試沒有準備函式 ${name} 的結果`)
    h.calls.push({ table: key, method: 'rpc', args: [args] })
    return next
  },
}

vi.mock('@/lib/auth/get-session', () => ({
  requireTenantMember: async () => h.session,
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => client,
  createSupabaseAdminClient: vi.fn(),
}))
vi.mock('@/lib/activity-log', () => ({
  getBookingTimeline: async () => [],
}))
vi.mock('next-safe-action/hooks', () => ({
  useAction: () => ({ execute: vi.fn(), executeAsync: vi.fn(), isPending: false }),
}))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
  useRouter: () => ({ push: vi.fn() }),
}))
vi.mock('@/app/(tenant)/bookings/actions', () => ({
  confirmBookingAction: {},
  cancelBookingByTenantAction: {},
  lateCancelBookingAction: {},
  rescheduleBookingByTenantAction: {},
  resolveLeaveRequestAction: {},
}))

import TenantBookingsPage from '@/app/(tenant)/bookings/page'
import TenantBookingDetailPage from '@/app/(tenant)/bookings/[bookingId]/page'
import TenantRescheduleBookingPage from '@/app/(tenant)/bookings/[bookingId]/reschedule/page'

const TENANT_ID = 'tenant-1'
const OWNER = { userId: 'u-owner', tenantId: TENANT_ID, memberId: 'm-owner', role: 'tenant_owner' }
const STAFF = { userId: 'u-staff', tenantId: TENANT_ID, memberId: 'm-staff', role: 'tenant_staff' }
const BOOKING_ID = '11111111-1111-4111-8111-111111111111'

const MEMBERS = [
  { id: 'm-owner', user_id: 'u-owner', role: 'owner', display_name: '王教練', invited_email: null },
  {
    id: 'm-staff',
    user_id: 'u-staff',
    role: 'staff',
    display_name: '阿明助教',
    invited_email: null,
  },
]

// 開課在很久以後；取消期限已過 → Owner 在「學員臨時取消」的期間
const FUTURE_START = '2099-12-05T02:00:00.000Z'
const FUTURE_END = '2099-12-05T03:00:00.000Z'
const PAST_DEADLINE = '2020-01-01T00:00:00.000Z'

function queue(table: string, ...results: Result[]) {
  h.queues[table] = [...(h.queues[table] ?? []), ...results]
}
const ok = (data: unknown): Result => ({ data, error: null })
/** 預約管理清單那一查的結果：多帶資料庫算的總筆數（分頁用）；沒給就等於這一頁的筆數 */
const list = (rows: unknown[], count: number = rows.length): Result => ({
  data: rows,
  error: null,
  count,
})
const fail: Result = { data: null, error: { message: 'boom' } }
const PENDING_LEAVE_RPC = 'rpc:team_pending_leave_booking_ids'
/** 審核中請假申請的預約 id（卡片標記與「請假申請」篩選），由資料庫函式 team_pending_leave_booking_ids 提供 */
function pendingLeaves(result: Result) {
  queue(PENDING_LEAVE_RPC, result)
}

function callsOf(table: string): Call[] {
  return h.calls.filter((c) => c.table === table)
}

async function html(page: Promise<ReactElement>): Promise<string> {
  return renderToStaticMarkup(await page)
}

beforeEach(() => {
  h.session = OWNER
  h.queues = {}
  h.calls = []
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

function listBooking(over: Record<string, unknown> = {}) {
  return {
    id: BOOKING_ID,
    status: 'confirmed',
    customer_notes: null,
    customer_id: 'c1',
    created_at: '2099-11-01T00:00:00.000Z',
    cancel_deadline_at: PAST_DEADLINE,
    cancel_category: null,
    cancel_reason: null,
    class_disposition: null,
    customers: { display_name: '小美' },
    services: {
      name: '核心團課',
      duration_minutes: 60,
      min_attendance: 2,
      cancel_deadline_hours: 24,
    },
    availability_slots: {
      id: 'slot-1',
      start_at: FUTURE_START,
      end_at: FUTURE_END,
      member_id: 'm-owner',
      formed_at: null,
    },
    ...over,
  }
}

const listPage = (status?: string) =>
  html(TenantBookingsPage({ searchParams: Promise.resolve(status ? { status } : {}) }))

describe('預約管理清單（M7）', () => {
  it('讀不到請假申請（資料庫函式回錯誤）→ 整頁讀取失敗，不當成沒有請假', async () => {
    pendingLeaves(fail)
    await expect(listPage()).rejects.toThrow('讀取請假申請失敗')
    // 標記一律問資料庫函式、只帶這個教練團隊；不直接讀請假申請表
    expect(callsOf(PENDING_LEAVE_RPC)).toEqual([
      { table: PENDING_LEAVE_RPC, method: 'rpc', args: [{ p_tenant_id: TENANT_ID }] },
    ])
    expect(callsOf('leave_requests')).toHaveLength(0)
  })

  it('讀不到成班人數 → 整頁讀取失敗，不當成 0 人', async () => {
    pendingLeaves(ok([]))
    queue('bookings', list([listBooking()]), fail)
    await expect(listPage()).rejects.toThrow('讀取成班人數失敗')
  })

  it('Owner、取消期限後、有請假的團班：請假標記、尚未成班（人數）、處理請假／取消／代改期，沒有學員臨時取消', async () => {
    pendingLeaves(ok([BOOKING_ID]))
    queue(
      'bookings',
      list([listBooking()]),
      ok([
        { slot_id: 'slot-1', status: 'confirmed' },
        { slot_id: 'slot-1', status: 'pending' },
      ]),
    )
    const out = await listPage()
    expect(out).toContain('請假申請')
    expect(out).toContain('尚未成班（2/2）')
    expect(out).toContain('處理請假')
    expect(out).toContain(`href="/bookings/${BOOKING_ID}/reschedule"`)
    expect(out).toContain('>代改期<')
    expect(out).toContain('>取消<')
    expect(out).not.toContain('學員臨時取消')
    // 成班人數一次查完、只查待確認與已確認
    const countQuery = callsOf('bookings').filter((c) => c.method === 'in')
    expect(countQuery).toContainEqual({
      table: 'bookings',
      method: 'in',
      args: ['slot_id', ['slot-1']],
    })
    expect(countQuery).toContainEqual({
      table: 'bookings',
      method: 'in',
      args: ['status', ['pending', 'confirmed']],
    })
  })

  it('已成班的時段只顯示「已成班」，不查人數', async () => {
    pendingLeaves(ok([]))
    queue(
      'bookings',
      list([
        listBooking({
          availability_slots: {
            id: 'slot-1',
            start_at: FUTURE_START,
            end_at: FUTURE_END,
            member_id: 'm-owner',
            formed_at: '2099-11-02T00:00:00.000Z',
          },
        }),
      ]),
    )
    const out = await listPage()
    expect(out).toContain('已成班')
    expect(callsOf('bookings').filter((c) => c.method === 'from')).toHaveLength(1)
  })

  it('已開課：只剩明細連結（不再顯示取消）', async () => {
    pendingLeaves(ok([]))
    queue(
      'bookings',
      list([
        listBooking({
          services: {
            name: '一對一重訓',
            duration_minutes: 60,
            min_attendance: 1,
            cancel_deadline_hours: 24,
          },
          availability_slots: {
            id: 'slot-1',
            start_at: '2020-06-01T02:00:00.000Z',
            end_at: '2020-06-01T03:00:00.000Z',
            member_id: 'm-owner',
            formed_at: null,
          },
        }),
      ]),
    )
    const out = await listPage()
    expect(out).toContain('>明細<')
    expect(out).not.toContain('>取消<')
    expect(out).not.toContain('代改期')
  })

  it('助教看別人時段的預約：沒有任何按鈕，保留「誰的時段」', async () => {
    h.session = STAFF
    pendingLeaves(ok([]))
    queue('bookings', list([listBooking()]), ok([{ slot_id: 'slot-1', status: 'confirmed' }]))
    queue('tenant_members', ok(MEMBERS))
    const out = await listPage()
    expect(out).toContain('王教練的時段')
    expect(out).not.toContain('>取消<')
    expect(out).not.toContain('代改期')
    expect(out).toContain('>明細<')
  })

  it('助教看別人時段、那筆預約有審核中的請假：看得到「請假申請」標記，但沒有「處理請假」等任何按鈕', async () => {
    h.session = STAFF
    pendingLeaves(ok([BOOKING_ID]))
    queue('bookings', list([listBooking()]), ok([{ slot_id: 'slot-1', status: 'confirmed' }]))
    queue('tenant_members', ok(MEMBERS))
    const out = await listPage()
    expect(out).toContain('請假申請</span>')
    expect(out).not.toContain('處理請假')
    expect(out).not.toContain('>取消<')
    expect(out).not.toContain('代改期')
  })

  it('「請假申請」篩選：只查有審核中申請的預約', async () => {
    pendingLeaves(ok([BOOKING_ID]))
    queue('bookings', list([]))
    const out = await listPage('leave')
    expect(callsOf('bookings')).toContainEqual({
      table: 'bookings',
      method: 'in',
      args: ['id', [BOOKING_ID]],
    })
    expect(callsOf('bookings').some((c) => c.method === 'eq' && c.args[0] === 'status')).toBe(false)
    expect(out).toContain('尚無預約')
  })

  it('「請假申請」篩選但沒有任何審核中的申請：不查預約，顯示尚無預約', async () => {
    pendingLeaves(ok([]))
    const out = await listPage('leave')
    expect(callsOf('bookings')).toHaveLength(0)
    expect(out).toContain('尚無預約')
  })
})

describe('預約管理清單分頁（一頁 20 筆）', () => {
  /** 一對一（不查成班人數），每筆不同 id */
  function oneOnOne(i: number) {
    return listBooking({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      services: {
        name: '一對一重訓',
        duration_minutes: 60,
        min_attendance: 1,
        cancel_deadline_hours: 24,
      },
    })
  }
  const rows = (n: number) => Array.from({ length: n }, (_, i) => oneOnOne(i))
  const pagedList = (params: Record<string, string>) =>
    html(TenantBookingsPage({ searchParams: Promise.resolve(params) }))
  const rangeCalls = () =>
    callsOf('bookings')
      .filter((c) => c.method === 'range')
      .map((c) => c.args)

  it('第 1 頁：讀第 0～19 列、請資料庫算總數、排序穩定；顯示共幾筆與第 1～20 筆，上一頁按不下去', async () => {
    pendingLeaves(ok([]))
    queue('bookings', list(rows(20), 45))
    const out = await pagedList({})
    expect(rangeCalls()).toEqual([[0, 19]])
    const select = callsOf('bookings').find((c) => c.method === 'select')!
    expect(select.args[1]).toEqual({ count: 'exact' })
    expect(
      callsOf('bookings')
        .filter((c) => c.method === 'order')
        .map((c) => c.args),
    ).toEqual([
      ['created_at', { ascending: false }],
      ['id', { ascending: false }],
    ])
    expect(out).toContain('共 <b class="text-foreground">45</b> 筆，這一頁是第 1～20 筆')
    expect(out).toContain('第 <b class="text-foreground">1</b> 頁，共 3 頁')
    expect(out).toMatch(/<span[^>]*aria-disabled="true"[^>]*>.*?上一頁<\/span>/)
    expect(out).toContain('href="/bookings?page=2"')
  })

  it('最後一頁：讀第 40～59 列；第 41～45 筆，下一頁按不下去，上一頁回第 2 頁', async () => {
    pendingLeaves(ok([]))
    queue('bookings', list(rows(5), 45))
    const out = await pagedList({ page: '3' })
    expect(rangeCalls()).toEqual([[40, 59]])
    expect(out).toContain('這一頁是第 41～45 筆')
    expect(out).toContain('第 <b class="text-foreground">3</b> 頁，共 3 頁')
    expect(out).toMatch(/<span[^>]*aria-disabled="true"[^>]*>下一頁.*?<\/span>/)
    expect(out).toContain('href="/bookings?page=2"')
  })

  it('剛好 20 筆：只有 1 頁，不顯示換頁列，只顯示共 20 筆', async () => {
    pendingLeaves(ok([]))
    queue('bookings', list(rows(20), 20))
    const out = await pagedList({})
    expect(out).toContain('共 <b class="text-foreground">20</b> 筆')
    expect(out).not.toContain('這一頁是第')
    expect(out).not.toContain('aria-label="換頁"')
  })

  it('21 筆：第 1 頁 20 筆，出現換頁列（共 2 頁），下一頁到第 2 頁', async () => {
    pendingLeaves(ok([]))
    queue('bookings', list(rows(20), 21))
    const out = await pagedList({})
    expect(out).toContain('aria-label="換頁"')
    expect(out).toContain('第 <b class="text-foreground">1</b> 頁，共 2 頁')
    expect(out).toContain('href="/bookings?page=2"')
  })

  it('21 筆的第 2 頁：只有第 21 筆', async () => {
    pendingLeaves(ok([]))
    queue('bookings', list(rows(1), 21))
    const out = await pagedList({ page: '2' })
    expect(rangeCalls()).toEqual([[20, 39]])
    expect(out).toContain('這一頁是第 21～21 筆')
    expect(out).toContain('href="/bookings"')
  })

  it('篩選＋分頁：篩選條件照帶，換頁連結保留篩選；切換篩選的連結一律回第 1 頁', async () => {
    pendingLeaves(ok([]))
    queue('bookings', list(rows(20), 50))
    const out = await pagedList({ status: 'cancelled', page: '2' })
    expect(callsOf('bookings')).toContainEqual({
      table: 'bookings',
      method: 'eq',
      args: ['status', 'cancelled'],
    })
    expect(rangeCalls()).toEqual([[20, 39]])
    expect(out).toContain('href="/bookings?status=cancelled&amp;page=3"')
    expect(out).toContain('href="/bookings?status=cancelled"')
    // 篩選列：不帶頁數
    expect(out).toContain('href="/bookings?status=pending"')
    expect(out).not.toContain('status=pending&amp;page')
  })

  it('網址頁數超過最後一頁：改讀並顯示最後一頁，不顯示空白', async () => {
    pendingLeaves(ok([]))
    queue('bookings', list([], 45), list(rows(5), 45))
    const out = await pagedList({ page: '9' })
    expect(rangeCalls()).toEqual([
      [160, 179],
      [40, 59],
    ])
    expect(out).toContain('第 <b class="text-foreground">3</b> 頁，共 3 頁')
    expect(out).not.toContain('尚無預約')
  })

  // 資料庫遇到起始列超過總筆數時，回「範圍超出」錯誤（PGRST103），不是空清單＋總筆數
  const outOfRange: Result = {
    data: null,
    error: { message: 'Requested range not satisfiable', code: 'PGRST103' },
    count: null,
  }

  it('網址頁數超過最後一頁、資料庫回範圍超出：先讀第 1 頁拿總筆數，再顯示最後一頁', async () => {
    pendingLeaves(ok([]))
    queue('bookings', outOfRange, list(rows(20), 45), list(rows(5), 45))
    const out = await pagedList({ page: '9' })
    expect(rangeCalls()).toEqual([
      [160, 179],
      [0, 19],
      [40, 59],
    ])
    expect(out).toContain('第 <b class="text-foreground">3</b> 頁，共 3 頁')
    expect(out).toContain('這一頁是第 41～45 筆')
  })

  it('改讀最後一頁時剛好有人取消、又回範圍超出：顯示第 1 頁，頁碼也是第 1 頁', async () => {
    pendingLeaves(ok([]))
    queue('bookings', outOfRange, list(rows(20), 45), outOfRange, list(rows(20), 40))
    const out = await pagedList({ page: '9' })
    expect(rangeCalls()).toEqual([
      [160, 179],
      [0, 19],
      [40, 59],
      [0, 19],
    ])
    expect(out).toContain('第 <b class="text-foreground">1</b> 頁，共 2 頁')
    expect(out).toContain('這一頁是第 1～20 筆')
  })

  it('資料庫回範圍超出、其實總共 20 筆以內：顯示第 1 頁', async () => {
    pendingLeaves(ok([]))
    queue('bookings', outOfRange, list(rows(3), 3))
    const out = await pagedList({ page: '2' })
    expect(rangeCalls()).toEqual([
      [20, 39],
      [0, 19],
    ])
    expect(out).toContain('共 <b class="text-foreground">3</b> 筆')
    expect(out).not.toContain('尚無預約')
  })

  it('資料庫回範圍超出、其實沒有預約：顯示尚無預約', async () => {
    pendingLeaves(ok([]))
    queue('bookings', outOfRange, list([], 0))
    const out = await pagedList({ page: '2' })
    expect(out).toContain('尚無預約')
  })

  it('第 1 頁就回範圍超出（不該發生）：當讀取失敗，不無限重讀', async () => {
    pendingLeaves(ok([]))
    queue('bookings', outOfRange)
    await expect(pagedList({})).rejects.toThrow('讀取預約失敗')
  })

  it('網址頁數不是正整數：當第 1 頁', async () => {
    for (const page of ['abc', '0', '-2', '1.5', '']) {
      h.calls = []
      pendingLeaves(ok([]))
      queue('bookings', list(rows(3), 3))
      await pagedList({ page })
      expect(rangeCalls(), `page=${page}`).toEqual([[0, 19]])
    }
  })

  it('沒有預約：顯示尚無預約，沒有筆數、沒有換頁列', async () => {
    pendingLeaves(ok([]))
    queue('bookings', list([], 0))
    const out = await pagedList({})
    expect(out).toContain('尚無預約')
    expect(out).not.toContain('筆，')
    expect(out).not.toContain('aria-label="換頁"')
  })

  it('讀取失敗、或算不出總筆數：整頁讀取失敗，不顯示 0 筆或尚無預約', async () => {
    pendingLeaves(ok([]))
    queue('bookings', fail)
    await expect(pagedList({})).rejects.toThrow('讀取預約失敗')

    h.calls = []
    pendingLeaves(ok([]))
    queue('bookings', { data: rows(3), error: null, count: null })
    await expect(pagedList({})).rejects.toThrow('讀取預約失敗')
  })
})

function detailBooking(over: Record<string, unknown> = {}) {
  return {
    id: BOOKING_ID,
    status: 'confirmed',
    customer_id: 'c1',
    customer_notes: null,
    cancel_deadline_at: PAST_DEADLINE,
    cancel_category: null,
    cancel_reason: null,
    cancel_actor_role: null,
    cancelled_by: null,
    cancelled_at: null,
    class_disposition: null,
    rescheduled_from_booking_id: null,
    customers: { display_name: '張小安' },
    services: { name: '一對一重訓', duration_minutes: 60, cancel_deadline_hours: 24 },
    availability_slots: { start_at: FUTURE_START, end_at: FUTURE_END, member_id: 'm-staff' },
    customer_purchases: { classes_total: 10, classes_used: 4 },
    ...over,
  }
}

const detailPage = () =>
  html(TenantBookingDetailPage({ params: Promise.resolve({ bookingId: BOOKING_ID }) }))

describe('教練端明細頁按鈕組（M8 ④）', () => {
  it('讀不到請假申請 → 整頁讀取失敗，不當成沒有請假', async () => {
    queue('bookings', ok(detailBooking()), ok(null))
    queue('tenant_members', ok(MEMBERS))
    queue('leave_requests', fail)
    await expect(detailPage()).rejects.toThrow('讀取請假申請失敗')
  })

  it('Owner、取消期限後、有請假：標題旁請假標記；取消、代改期、學員臨時取消；沒有處理請假按鈕', async () => {
    queue('bookings', ok(detailBooking()), ok(null))
    queue('tenant_members', ok(MEMBERS))
    // 明細頁改成讀出整筆請假申請（任務 25），假資料跟著補齊欄位
    queue(
      'leave_requests',
      ok([
        {
          id: 'lr-1',
          status: 'pending',
          reason: '公司臨時要加班',
          requested_slot_id: null,
          handled_at: null,
          handled_by: null,
          handle_note: null,
          handled_by_system: false,
          created_at: '2099-12-01T13:14:00.000Z',
          requested_slot: null,
        },
      ]),
    )
    const out = await detailPage()
    expect(out).toContain('請假申請')
    expect(out).toContain('>取消<')
    expect(out).toContain(`href="/bookings/${BOOKING_ID}/reschedule"`)
    expect(out).toContain('學員臨時取消')
    expect(out).not.toContain('處理請假')
  })

  it('助教自己的時段、取消期限後：沒有學員臨時取消', async () => {
    h.session = STAFF
    queue('bookings', ok(detailBooking()), ok(null))
    queue('tenant_members', ok(MEMBERS))
    queue('leave_requests', ok([]))
    const out = await detailPage()
    expect(out).toContain('>取消<')
    expect(out).toContain('代改期')
    expect(out).not.toContain('學員臨時取消')
    expect(out).not.toContain('請假申請')
  })

  it('已開課：整列按鈕不顯示', async () => {
    queue(
      'bookings',
      ok(
        detailBooking({
          availability_slots: {
            start_at: '2020-06-01T02:00:00.000Z',
            end_at: '2020-06-01T03:00:00.000Z',
            member_id: 'm-staff',
          },
        }),
      ),
      ok(null),
    )
    queue('tenant_members', ok(MEMBERS))
    queue('leave_requests', ok([]))
    const out = await detailPage()
    expect(out).not.toContain('>取消<')
    expect(out).not.toContain('代改期')
    expect(out).not.toContain('學員臨時取消')
  })
})

function rescheduleBooking(over: Record<string, unknown> = {}) {
  return {
    id: BOOKING_ID,
    status: 'confirmed',
    customer_id: 'c1',
    service_id: 'svc-1',
    cancel_deadline_at: PAST_DEADLINE,
    customers: { display_name: '張小安' },
    services: {
      name: '一對一重訓',
      duration_minutes: 60,
      max_capacity: 1,
      cancel_deadline_hours: 24,
    },
    availability_slots: {
      id: 'slot-old',
      start_at: FUTURE_START,
      end_at: FUTURE_END,
      member_id: 'm-owner',
    },
    customer_purchases: { expires_at: '2100-01-01T00:00:00.000Z' },
    ...over,
  }
}

const reschedulePage = () =>
  html(TenantRescheduleBookingPage({ params: Promise.resolve({ bookingId: BOOKING_ID }) }))

describe('代改期畫面（M10）', () => {
  it('助教看別人時段：只顯示原因，不顯示表單、不查時段', async () => {
    h.session = STAFF
    queue('bookings', ok(rescheduleBooking()))
    const out = await reschedulePage()
    expect(out).toContain('只有這個時段的教練或 Owner 可以代改期')
    expect(out).not.toContain('確認改期')
    expect(callsOf('availability_slots')).toHaveLength(0)
  })

  it('待確認：顯示要先確認的說明', async () => {
    queue('bookings', ok(rescheduleBooking({ status: 'pending' })))
    const out = await reschedulePage()
    expect(out).toContain('這筆預約還在待確認，要先確認才能改期')
    expect(out).not.toContain('確認改期')
  })

  it('可以代改：時段查詢條件（同服務、可預約狀態、未開課、排除原時段、不晚於堂數到期日），依日期列出', async () => {
    queue('bookings', ok(rescheduleBooking()), ok([{ slot_id: 'slot-full', customer_id: 'x' }]))
    queue('tenant_members', ok(MEMBERS))
    queue(
      'availability_slots',
      ok([
        {
          id: 'slot-a',
          start_at: '2099-12-06T02:00:00.000Z',
          end_at: '2099-12-06T03:00:00.000Z',
          member_id: 'm-staff',
        },
        {
          id: 'slot-full',
          start_at: '2099-12-06T06:00:00.000Z',
          end_at: '2099-12-06T07:00:00.000Z',
          member_id: 'm-owner',
        },
      ]),
    )
    const out = await reschedulePage()
    expect(out).toContain('張小安')
    expect(out).toContain('12/05（六）10:00–11:00')
    expect(out).toContain('12/06（日）')
    expect(out).toContain('10:00–11:00')
    expect(out).toContain('阿明助教')
    expect(out).not.toContain('14:00–15:00')
    expect(out).toContain('確認改期')

    const slotCalls = callsOf('availability_slots')
    expect(slotCalls).toContainEqual({
      table: 'availability_slots',
      method: 'eq',
      args: ['service_id', 'svc-1'],
    })
    expect(slotCalls).toContainEqual({
      table: 'availability_slots',
      method: 'in',
      args: ['status', ['available', 'pending']],
    })
    expect(slotCalls).toContainEqual({
      table: 'availability_slots',
      method: 'neq',
      args: ['id', 'slot-old'],
    })
    expect(slotCalls).toContainEqual({
      table: 'availability_slots',
      method: 'lte',
      args: ['start_at', '2100-01-01T00:00:00.000Z'],
    })
    expect(slotCalls.some((c) => c.method === 'gt' && c.args[0] === 'start_at')).toBe(true)
    // 名額一次查完（與 slot_taken_count 相同的條件），不是每個時段各查一次
    const takenCalls = callsOf('bookings').filter((c) => c.method === 'or')
    expect(takenCalls).toEqual([
      {
        table: 'bookings',
        method: 'or',
        args: ['status.neq.cancelled,cancel_category.eq.late_cancel'],
      },
    ])
    // 名額只查候選時段；兩個查詢都分頁讀到底（排序穩定、帶範圍）
    expect(callsOf('bookings')).toContainEqual({
      table: 'bookings',
      method: 'in',
      args: ['slot_id', ['slot-a', 'slot-full']],
    })
    expect(slotCalls.filter((c) => c.method === 'order').map((c) => c.args)).toEqual([
      ['start_at'],
      ['id'],
    ])
    expect(slotCalls).toContainEqual({
      table: 'availability_slots',
      method: 'range',
      args: [0, 999],
    })
    expect(callsOf('bookings')).toContainEqual({
      table: 'bookings',
      method: 'range',
      args: [0, 999],
    })
  })

  it('沒有可改的時段：顯示空狀態，不顯示表單', async () => {
    queue('bookings', ok(rescheduleBooking({ customer_purchases: null })), ok([]))
    queue('tenant_members', ok(MEMBERS))
    queue('availability_slots', ok([]))
    const out = await reschedulePage()
    expect(out).toContain('目前沒有可以改去的時段')
    expect(out).not.toContain('確認改期')
    expect(callsOf('availability_slots').some((c) => c.method === 'lte')).toBe(false)
  })

  it('讀不到時段 → 整頁讀取失敗，不當成沒有時段', async () => {
    queue('bookings', ok(rescheduleBooking()), ok([]))
    queue('tenant_members', ok(MEMBERS))
    queue('availability_slots', fail)
    await expect(reschedulePage()).rejects.toThrow('讀取可改期時段失敗')
  })

  it('讀不到名額 → 整頁讀取失敗，不當成都有名額', async () => {
    queue('bookings', ok(rescheduleBooking()), fail)
    queue('tenant_members', ok(MEMBERS))
    // 有候選時段才會查名額
    queue(
      'availability_slots',
      ok([
        {
          id: 'slot-a',
          start_at: '2099-12-06T02:00:00.000Z',
          end_at: '2099-12-06T03:00:00.000Z',
          member_id: 'm-staff',
        },
      ]),
    )
    await expect(reschedulePage()).rejects.toThrow('讀取可改期時段失敗')
  })
})
