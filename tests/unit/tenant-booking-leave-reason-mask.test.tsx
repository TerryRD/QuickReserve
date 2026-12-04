// @vitest-environment node
// 助教看別的教練時段的預約：不顯示請假原因（terry 2026-12-03 決定）。
//   - hidesCancelReason：Owner、助教自己的時段、助教別人的時段 × 請假造成的取消／改期／一般取消
//   - 預約管理清單的已取消卡片、明細頁的取消紀錄都套用同一個判斷；Owner 與助教自己的時段照常顯示
// 不連任何資料庫：後端連線換成假的，依資料表依序回傳準備好的結果（寫法同 tenant-booking-manage-pages.test.tsx）。
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

type Result = { data: unknown; error: { message: string } | null; count?: number | null }

const h = vi.hoisted(() => ({
  session: null as unknown,
  queues: {} as Record<string, Result[]>,
}))

/** 可以一路串接、最後 await 拿到結果的假查詢 */
function fakeQuery(result: Result) {
  const builder: Record<string | symbol, unknown> = new Proxy(
    {},
    {
      get(_target, prop) {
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
  // 審核中請假申請的預約 id（team_pending_leave_booking_ids）：這組測試都沒有審核中的申請
  rpc: async () => ({ data: [], error: null }),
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
import {
  hidesCancelReason,
  type TenantBookingViewer,
} from '@/app/(tenant)/bookings/booking-display'

const TENANT_ID = 'tenant-1'
const OWNER = { userId: 'u-owner', tenantId: TENANT_ID, memberId: 'm-owner', role: 'tenant_owner' }
const STAFF = { userId: 'u-staff', tenantId: TENANT_ID, memberId: 'm-staff', role: 'tenant_staff' }
const BOOKING_ID = '11111111-1111-4111-8111-111111111111'
const LEAVE_REASON = '公司臨時要加班'
const COACH_REASON = '場地臨時整修'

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

const START = '2099-12-05T02:00:00.000Z'
const END = '2099-12-05T03:00:00.000Z'

function queue(table: string, ...results: Result[]) {
  h.queues[table] = [...(h.queues[table] ?? []), ...results]
}
const ok = (data: unknown): Result => ({ data, error: null })

async function html(page: Promise<ReactElement>): Promise<string> {
  return renderToStaticMarkup(await page)
}

beforeEach(() => {
  h.session = OWNER
  h.queues = {}
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

/** 同意退回造成的取消：resolve_leave_request 寫入的欄位 */
const LEAVE_REFUND = {
  cancel_category: 'leave',
  cancel_reason: LEAVE_REASON,
  leave_source: 'request',
  class_disposition: 'refunded',
}
/** 同意改期造成的舊預約取消：reschedule_booking_core 寫入的欄位（沒有 leave_source） */
const LEAVE_RESCHEDULE = {
  cancel_category: 'rescheduled',
  cancel_reason: LEAVE_REASON,
  leave_source: null,
  class_disposition: 'transferred',
}
/** 一般的教練取消（不是請假造成的） */
const COACH_CANCEL = {
  cancel_category: 'coach_cancelled',
  cancel_reason: COACH_REASON,
  leave_source: null,
  class_disposition: 'refunded',
}

describe('hidesCancelReason：要不要遮掉取消原因', () => {
  const owner: TenantBookingViewer = { role: 'tenant_owner', isOwnSlot: false }
  const staffOwn: TenantBookingViewer = { role: 'tenant_staff', isOwnSlot: true }
  const staffOther: TenantBookingViewer = { role: 'tenant_staff', isOwnSlot: false }

  it.each([
    ['Owner', owner],
    ['助教自己的時段', staffOwn],
  ])('%s：請假取消、請假改期、一般取消都不遮', (_label, viewer) => {
    expect(hidesCancelReason(viewer, LEAVE_REFUND)).toBe(false)
    expect(hidesCancelReason(viewer, LEAVE_RESCHEDULE)).toBe(false)
    expect(hidesCancelReason(viewer, COACH_CANCEL)).toBe(false)
  })

  it('助教別人的時段：請假造成的取消要遮', () => {
    expect(hidesCancelReason(staffOther, LEAVE_REFUND)).toBe(true)
  })

  it('助教別人的時段：改期一律遮（分不出是不是請假造成的）', () => {
    expect(hidesCancelReason(staffOther, LEAVE_RESCHEDULE)).toBe(true)
  })

  it('助教別人的時段：有請假來源的取消也遮（不論類別）', () => {
    expect(
      hidesCancelReason(staffOther, {
        cancel_category: 'coach_cancelled',
        leave_source: 'coach_entry',
      }),
    ).toBe(true)
  })

  it('助教別人的時段：一般教練取消、學員取消維持顯示', () => {
    expect(hidesCancelReason(staffOther, COACH_CANCEL)).toBe(false)
    expect(hidesCancelReason(staffOther, { cancel_category: 'customer', leave_source: null })).toBe(
      false,
    )
  })
})

function listBooking(memberId: string, cancel: Record<string, unknown>) {
  return {
    id: BOOKING_ID,
    status: 'cancelled',
    customer_notes: null,
    customer_id: 'c1',
    created_at: '2099-11-01T00:00:00.000Z',
    cancel_deadline_at: null,
    customers: { display_name: '小美' },
    services: {
      name: '一對一重訓',
      duration_minutes: 60,
      min_attendance: 1,
      cancel_deadline_hours: 24,
    },
    availability_slots: {
      id: 'slot-1',
      start_at: START,
      end_at: END,
      member_id: memberId,
      formed_at: null,
    },
    ...cancel,
  }
}

async function listPage(memberId: string, cancel: Record<string, unknown>): Promise<string> {
  queue('bookings', { data: [listBooking(memberId, cancel)], error: null, count: 1 })
  if ((h.session as { role: string }).role === 'tenant_staff') queue('tenant_members', ok(MEMBERS))
  return html(TenantBookingsPage({ searchParams: Promise.resolve({}) }))
}

describe('預約管理清單：已取消卡片的原因', () => {
  it('助教看別人時段、同意退回而取消：沒有原因文字，類別與堂數照常', async () => {
    h.session = STAFF
    const out = await listPage('m-owner', LEAVE_REFUND)
    expect(out).toContain('小美')
    expect(out).toContain('請假')
    expect(out).toContain('已退回')
    expect(out).not.toContain(LEAVE_REASON)
    expect(out).not.toContain('原因：')
  })

  it('助教看別人時段、同意改期而取消的舊預約：沒有原因文字', async () => {
    h.session = STAFF
    const out = await listPage('m-owner', LEAVE_RESCHEDULE)
    expect(out).toContain('改期')
    expect(out).not.toContain(LEAVE_REASON)
  })

  it('助教自己的時段：請假原因照常顯示', async () => {
    h.session = STAFF
    const out = await listPage('m-staff', LEAVE_REFUND)
    expect(out).toContain(`原因：${LEAVE_REASON}`)
  })

  it('Owner：請假原因照常顯示', async () => {
    const out = await listPage('m-staff', LEAVE_REFUND)
    expect(out).toContain(`原因：${LEAVE_REASON}`)
  })

  it('助教看別人時段、一般教練取消：原因維持顯示（現況）', async () => {
    h.session = STAFF
    const out = await listPage('m-owner', COACH_CANCEL)
    expect(out).toContain(`原因：${COACH_REASON}`)
  })
})

function detailBooking(memberId: string, cancel: Record<string, unknown>) {
  return {
    id: BOOKING_ID,
    status: 'cancelled',
    customer_id: 'c1',
    customer_notes: null,
    cancel_deadline_at: null,
    cancel_actor_role: 'owner',
    cancelled_by: 'u-owner',
    cancelled_at: '2099-12-01T00:00:00.000Z',
    rescheduled_from_booking_id: null,
    customers: { display_name: '張小安' },
    services: { name: '一對一重訓', duration_minutes: 60, cancel_deadline_hours: 24 },
    availability_slots: { start_at: START, end_at: END, member_id: memberId },
    customer_purchases: { classes_total: 10, classes_used: 4 },
    ...cancel,
  }
}

async function detailPage(memberId: string, cancel: Record<string, unknown>): Promise<string> {
  queue('bookings', ok(detailBooking(memberId, cancel)), ok(null))
  queue('tenant_members', ok(MEMBERS))
  queue('leave_requests', ok([]))
  return html(TenantBookingDetailPage({ params: Promise.resolve({ bookingId: BOOKING_ID }) }))
}

describe('預約明細頁：取消紀錄的原因', () => {
  it('助教看別人時段、同意退回而取消：取消紀錄沒有原因文字，類別照常', async () => {
    h.session = STAFF
    const out = await detailPage('m-owner', LEAVE_REFUND)
    expect(out).toContain('取消紀錄')
    expect(out).toContain('請假')
    expect(out).not.toContain(LEAVE_REASON)
  })

  it('助教看別人時段、同意改期而取消的舊預約：取消紀錄沒有原因文字', async () => {
    h.session = STAFF
    const out = await detailPage('m-owner', LEAVE_RESCHEDULE)
    expect(out).toContain('取消紀錄')
    expect(out).not.toContain(LEAVE_REASON)
  })

  it('助教自己的時段：請假原因照常顯示', async () => {
    h.session = STAFF
    const out = await detailPage('m-staff', LEAVE_REFUND)
    expect(out).toContain(LEAVE_REASON)
  })

  it('Owner：請假原因照常顯示', async () => {
    const out = await detailPage('m-staff', LEAVE_REFUND)
    expect(out).toContain(LEAVE_REASON)
  })

  it('助教看別人時段、一般教練取消：原因維持顯示（現況）', async () => {
    h.session = STAFF
    const out = await detailPage('m-owner', COACH_CANCEL)
    expect(out).toContain(COACH_REASON)
  })
})
