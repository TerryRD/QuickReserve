// @vitest-environment node
// 教練端明細頁的請假申請區塊（示意圖 M8 ①②③）：誰看得到處理區、傳給顯示元件的欄位、讀取失敗不當成沒有申請。
// 不連任何資料庫：連線換成假的，依資料表依序回傳準備好的結果。
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

type Result = { data: unknown; error: { message: string } | null }

const h = vi.hoisted(() => ({
  session: null as unknown,
  queues: {} as Record<string, Result[]>,
  rpcResults: [] as Result[],
  rpcCalls: [] as { name: string; args: unknown }[],
  timeline: [] as unknown[],
  panelProps: null as null | { viewer: string; requests: unknown[]; actions?: unknown },
  resolveProps: null as null | { requestId: string; reschedule: unknown },
}))

function fakeQuery(result: Result) {
  const builder: Record<string | symbol, unknown> = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then') {
          return (ok: (v: Result) => unknown, fail: (e: unknown) => unknown) =>
            Promise.resolve(result).then(ok, fail)
        }
        return () => builder
      },
    },
  )
  return builder
}

const client = {
  from: (table: string) => {
    const next = h.queues[table]?.shift()
    if (!next) throw new Error(`測試沒有準備資料表 ${table} 的結果`)
    return fakeQuery(next)
  },
  rpc: async (name: string, args: unknown) => {
    h.rpcCalls.push({ name, args })
    const next = h.rpcResults.shift()
    if (!next) throw new Error(`測試沒有準備函式 ${name} 的結果`)
    return next
  },
}

vi.mock('@/lib/auth/get-session', () => ({ requireTenantMember: async () => h.session }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => client,
  createSupabaseAdminClient: vi.fn(),
}))
vi.mock('@/lib/activity-log', () => ({ getBookingTimeline: async () => h.timeline }))
vi.mock('next-safe-action/hooks', () => ({
  useAction: () => ({ execute: vi.fn(), isPending: false }),
}))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))
vi.mock('@/app/(tenant)/bookings/actions', () => ({
  confirmBookingAction: {},
  cancelBookingByTenantAction: {},
  lateCancelBookingAction: {},
  rescheduleBookingByTenantAction: {},
  resolveLeaveRequestAction: {},
}))
// 記下頁面傳給顯示元件與處理元件的參數，再交給真的元件畫出來
vi.mock('@/components/bookings/leave-request-panel', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/components/bookings/leave-request-panel')>()
  return {
    ...real,
    LeaveRequestPanel: (props: Parameters<typeof real.LeaveRequestPanel>[0]) => {
      h.panelProps = props
      return real.LeaveRequestPanel(props)
    },
  }
})
vi.mock('@/app/(tenant)/bookings/[bookingId]/leave-resolve-actions', async (importOriginal) => {
  const real = await importOriginal<{ default: (p: never) => unknown }>()
  return {
    default: (props: { requestId: string; reschedule: unknown }) => {
      h.resolveProps = props
      return (real.default as (p: typeof props) => unknown)(props)
    },
  }
})

import TenantBookingDetailPage from '@/app/(tenant)/bookings/[bookingId]/page'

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
const FUTURE_START = '2099-12-05T02:00:00.000Z'
const FUTURE_END = '2099-12-05T03:00:00.000Z'
// 想改去的時段：2099/12/07（一）14:00–15:00（台灣時間）
const REQ_START = '2099-12-07T06:00:00.000Z'
const REQ_END = '2099-12-07T07:00:00.000Z'

const ok = (data: unknown): Result => ({ data, error: null })
const fail: Result = { data: null, error: { message: 'boom' } }

function queue(table: string, ...results: Result[]) {
  h.queues[table] = [...(h.queues[table] ?? []), ...results]
}

function booking(over: Record<string, unknown> = {}) {
  return {
    id: BOOKING_ID,
    status: 'confirmed',
    customer_id: 'c1',
    customer_notes: null,
    cancel_deadline_at: '2020-01-01T00:00:00.000Z',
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

function requestedSlot(over: Record<string, unknown> = {}) {
  return {
    id: 'slot-req',
    start_at: REQ_START,
    end_at: REQ_END,
    member_id: 'm-owner',
    status: 'available',
    services: { max_capacity: 1 },
    ...over,
  }
}

function leave(over: Record<string, unknown> = {}) {
  return {
    id: 'lr-1',
    status: 'pending',
    reason: '公司臨時要加班，趕不過去',
    requested_slot_id: 'slot-req',
    handled_at: null,
    handled_by: null,
    handle_note: null,
    handled_by_system: false,
    created_at: '2099-12-01T13:14:00.000Z',
    requested_slot: requestedSlot(),
    ...over,
  }
}

/** 依頁面查詢順序準備：預約、改期後的新預約、成員、請假申請 */
function prepare(opts: {
  booking?: Record<string, unknown>
  rescheduledTo?: unknown
  leaves?: Result
}) {
  queue('bookings', ok(booking(opts.booking)), ok(opts.rescheduledTo ?? null))
  queue('tenant_members', ok(MEMBERS))
  queue('leave_requests', opts.leaves ?? ok([]))
}

const detailPage = async () =>
  renderToStaticMarkup(
    await TenantBookingDetailPage({ params: Promise.resolve({ bookingId: BOOKING_ID }) }),
  )

beforeEach(() => {
  h.session = OWNER
  h.queues = {}
  h.rpcResults = []
  h.rpcCalls = []
  h.timeline = []
  h.panelProps = null
  h.resolveProps = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('教練端明細頁的請假申請區塊（M8）', () => {
  it('Owner、審核中、開課前、時段還有名額：有處理區，同意改期可以選；名額問資料庫 slot_taken_count', async () => {
    prepare({ leaves: ok([leave()]) })
    h.rpcResults.push(ok(0))
    const out = await detailPage()
    expect(out).toContain('送出處理')
    expect(out).toContain('請在開課前處理。開課前沒有處理，就視為不同意。')
    expect(out).toContain('王教練的時段（還有名額）')
    expect(h.rpcCalls).toEqual([{ name: 'slot_taken_count', args: { p_slot_id: 'slot-req' } }])
    expect(h.resolveProps).toEqual({
      requestId: 'lr-1',
      reschedule: { allowed: true, hint: '改到學員選的 12/07（一）14:00，堂數跟著過去' },
    })
    // 區塊在標題與「預約資料」之間
    expect(out.indexOf('送出處理')).toBeLessThan(out.indexOf('預約資料'))
    expect(out.indexOf('</header>')).toBeLessThan(out.indexOf('送出處理'))
  })

  it('助教自己的時段、審核中：有處理區', async () => {
    h.session = STAFF
    prepare({ leaves: ok([leave({ requested_slot_id: null, requested_slot: null })]) })
    const out = await detailPage()
    expect(out).toContain('送出處理')
    expect(out).toContain('學員沒有指定')
    expect(h.resolveProps?.reschedule).toEqual({
      allowed: false,
      reason: '學員沒有指定想改去的時段，無法直接同意改期',
    })
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('助教看別人時段、有審核中的申請：讀不到申請內容，標記由 team_pending_leave_booking_ids 判斷；只有「請假申請」標記，沒有處理區', async () => {
    h.session = STAFF
    prepare({
      booking: {
        availability_slots: { start_at: FUTURE_START, end_at: FUTURE_END, member_id: 'm-owner' },
      },
      // 讀取規則：助教只讀得到自己時段的申請，別人時段的對他回空
      leaves: ok([]),
    })
    h.rpcResults.push(ok([BOOKING_ID, 'other-booking']))
    const out = await detailPage()
    expect(out).toContain('請假申請')
    expect(out).not.toContain('公司臨時要加班，趕不過去')
    expect(out).not.toContain('送出處理')
    expect(h.panelProps?.actions).toBeUndefined()
    expect(h.panelProps?.requests).toEqual([])
    expect(h.rpcCalls).toEqual([
      { name: 'team_pending_leave_booking_ids', args: { p_tenant_id: TENANT_ID } },
    ])
  })

  it('助教看別人時段、這筆預約沒有請假申請：區塊不顯示，也沒有標記', async () => {
    h.session = STAFF
    prepare({
      booking: {
        availability_slots: { start_at: FUTURE_START, end_at: FUTURE_END, member_id: 'm-owner' },
      },
      leaves: ok([]),
    })
    h.rpcResults.push(ok(['other-booking']))
    const out = await detailPage()
    expect(out).not.toContain('學員原因')
    expect(out).not.toContain('送出處理')
    expect(out).not.toContain('請假申請')
    expect(h.panelProps?.requests).toEqual([])
  })

  it('助教看別人時段、讀不到審核中的請假申請 → 整頁讀取失敗，不當成沒有申請', async () => {
    h.session = STAFF
    prepare({
      booking: {
        availability_slots: { start_at: FUTURE_START, end_at: FUTURE_END, member_id: 'm-owner' },
      },
      leaves: ok([]),
    })
    h.rpcResults.push(fail)
    await expect(detailPage()).rejects.toThrow('讀取請假申請失敗')
  })

  it('已開課、還在審核中：沒有處理區，紀錄還在', async () => {
    prepare({
      booking: {
        availability_slots: {
          start_at: '2020-06-01T02:00:00.000Z',
          end_at: '2020-06-01T03:00:00.000Z',
          member_id: 'm-staff',
        },
      },
      leaves: ok([leave()]),
    })
    h.rpcResults.push(ok(0))
    const out = await detailPage()
    expect(out).toContain('公司臨時要加班，趕不過去')
    expect(out).toContain('審核中')
    expect(out).not.toContain('送出處理')
    expect(h.panelProps?.actions).toBeUndefined()
  })

  it.each([
    [
      '額滿（名額已佔滿）',
      requestedSlot(),
      ok(1),
      '王教練的時段（已額滿）',
      '學員想改去的時段已經額滿，無法同意改期',
    ],
    [
      '已取消',
      requestedSlot({ status: 'cancelled' }),
      null,
      '王教練的時段（已取消）',
      '學員想改去的時段已取消，無法同意改期',
    ],
  ])('想改去的時段%s：寫在想改去後面，同意改期停用', async (_l, slot, taken, note, reason) => {
    prepare({ leaves: ok([leave({ requested_slot: slot })]) })
    if (taken) h.rpcResults.push(taken)
    const out = await detailPage()
    expect(out).toContain(note)
    expect(h.resolveProps?.reschedule).toEqual({ allowed: false, reason })
  })

  it('處理後的各種狀態：傳給元件的處理人、新預約連結、失效原因都正確，沒有處理區', async () => {
    h.timeline = [
      {
        id: 'a1',
        event: 'leave_request.voided',
        actorRole: 'system',
        actorName: null,
        reason: null,
        detail: { cause: 'checked_in' },
        createdAt: '2099-11-20T00:00:00.000Z',
      },
    ]
    prepare({
      rescheduledTo: { id: 'b-new', availability_slots: { start_at: REQ_START } },
      leaves: ok([
        leave({
          id: 'lr-3',
          status: 'approved_reschedule',
          handled_at: '2099-12-01T14:03:00.000Z',
          handled_by: 'u-owner',
          handle_note: '沒問題，週六見',
        }),
        leave({
          id: 'lr-2',
          status: 'rejected',
          handled_at: '2099-11-25T00:00:00.000Z',
          handled_by_system: true,
          requested_slot_id: null,
          requested_slot: null,
        }),
        leave({
          id: 'lr-1',
          status: 'void',
          handled_at: '2099-11-20T00:00:00.000Z',
          handled_by_system: true,
        }),
      ]),
    })
    const out = await detailPage()
    expect(out).not.toContain('送出處理')
    expect(h.rpcCalls).toHaveLength(0)
    const [approved, rejected, voided] = h.panelProps!.requests as Record<string, unknown>[]
    expect(approved).toMatchObject({
      id: 'lr-3',
      handledByLabel: '王教練',
      newBookingHref: '/bookings/b-new',
      requestedSlot: { note: '王教練的時段' },
    })
    expect(rejected).toMatchObject({ id: 'lr-2', handledByLabel: null, newBookingHref: null })
    expect(voided).toMatchObject({ id: 'lr-1', voidCause: 'checked_in' })
    expect(out).toContain('href="/bookings/b-new"')
    expect(out).toContain('王教練 · ')
  })

  it('讀不到請假申請 → 整頁讀取失敗，不當成沒有申請', async () => {
    prepare({ leaves: fail })
    await expect(detailPage()).rejects.toThrow('讀取請假申請失敗')
  })

  it('有附時段卻讀不到那個時段 → 讀取失敗，不當成學員沒有指定', async () => {
    prepare({ leaves: ok([leave({ requested_slot: null })]) })
    await expect(detailPage()).rejects.toThrow('讀取請假申請失敗')
  })

  it('讀不到想改去時段的名額 → 讀取失敗，不當成還有名額', async () => {
    prepare({ leaves: ok([leave()]) })
    h.rpcResults.push(fail)
    await expect(detailPage()).rejects.toThrow('讀取請假申請失敗')
  })
})
