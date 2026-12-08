// 「我的預約」清單的查詢（畫面在 my-bookings-view.tsx，只吃 props）。
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { canCheckIn } from '@/lib/checkin-window'
import { cancelReasonWithLeave } from '@/lib/leave-request'
import { getCustomerCancelReasons } from '@/lib/platform-settings'
import {
  canCustomerChangeBooking,
  cancelSummaryLine,
  resolveMyBookingsView,
  type CancelInfo,
} from './booking-display'
import { customerCancelOutcome } from './cancel-outcome'
import {
  customerBookingActions,
  customerBookingNotes,
  isGroupClass,
  type CustomerBookingRuleInput,
  type FormationInfo,
} from './customer-booking-rules'
import {
  loadCancelEventsByBooking,
  loadFormation,
  loadApprovedLeaveReasonsByBooking,
  loadLeaveRequestsByBooking,
} from './customer-booking-data'
import { MyBookingsLoadFailed, MyBookingsView, type MyBookingCardData } from './my-bookings-view'

type BookingRow = {
  id: string
  status: string
  customer_notes: string | null
  created_at: string
  service_id: string
  slot_id: string
  checked_in_at: string | null
  cancel_deadline_at: string | null
  cancel_category: string | null
  cancel_reason: string | null
  cancel_actor_role: string | null
  class_disposition: string | null
  tenants: { name: string; slug: string } | null
  services: {
    name: string
    duration_minutes: number
    cancel_deadline_hours: number
    min_attendance: number
  } | null
  availability_slots: { start_at: string; end_at: string } | null
}

/** 已取消、而且堂數結果要看歷程才知道的（退回或不退回；改期與改版前的不用） */
function needsCancelEvents(b: BookingRow): boolean {
  return (
    b.status === 'cancelled' &&
    (b.class_disposition === 'refunded' || b.class_disposition === 'forfeited') &&
    b.cancel_category !== 'rescheduled'
  )
}

/**
 * Streamed body — KPI cards + grouped bookings list.
 * Wrapped in <Suspense> in the page shell so hero + push-opt-in render fast.
 */
export default async function MyBookingsContent({ userId }: { userId: string }) {
  const supabase = await createSupabaseServerClient()

  const [bookingsRes, pendingCountRes, completedCountRes, cancelledCountRes, cancelReasons] =
    await Promise.all([
      supabase
        .from('bookings')
        .select(
          'id, status, customer_notes, created_at, service_id, slot_id, checked_in_at, cancel_deadline_at, cancel_category, cancel_reason, cancel_actor_role, class_disposition, tenants(name, slug), services(name, duration_minutes, cancel_deadline_hours, min_attendance), availability_slots(start_at, end_at)',
        )
        .eq('customer_id', userId)
        .order('created_at', { ascending: false }),
      supabase
        .from('bookings')
        .select('id', { count: 'exact', head: true })
        .eq('customer_id', userId)
        .eq('status', 'pending'),
      supabase
        .from('bookings')
        .select('id', { count: 'exact', head: true })
        .eq('customer_id', userId)
        .eq('status', 'completed'),
      supabase
        .from('bookings')
        .select('id', { count: 'exact', head: true })
        .eq('customer_id', userId)
        .eq('status', 'cancelled'),
      // 讀取失敗時為 null（錯誤已在 getCustomerCancelReasons 內記錄），卡片改顯示無法取消
      getCustomerCancelReasons(supabase).catch(() => null),
    ])

  const view = resolveMyBookingsView({
    bookings: { data: bookingsRes.data as BookingRow[] | null, error: bookingsRes.error },
    pending: pendingCountRes,
    completed: completedCountRes,
    cancelled: cancelledCountRes,
  })
  if (!view.ok) {
    console.error('[my-bookings] 讀取預約失敗', view.failures)
    return <MyBookingsLoadFailed />
  }
  const { bookings, pendingCount, completedCount, cancelledCount } = view
  const now = new Date()

  // 還沒開課的待確認／已確認才需要判斷按鈕：請假申請一次查；團班逐筆查成班資訊（一對一不查）
  const upcoming = bookings.filter((b) =>
    canCustomerChangeBooking(b.status, b.availability_slots?.start_at, now),
  )
  const groupUpcoming = upcoming.filter((b) => isGroupClass(b.services?.min_attendance ?? null))
  // 請假造成、預約本身沒寫原因的已取消預約：原因從被同意的請假申請讀（見 cancelReasonWithLeave）
  const leaveCancelledIds = bookings
    .filter(
      (b) =>
        b.status === 'cancelled' &&
        !b.cancel_reason &&
        (b.cancel_category === 'leave' || b.cancel_category === 'rescheduled'),
    )
    .map((b) => b.id)
  const [leaveByBooking, formations, cancelEvents, leaveReasons] = await Promise.all([
    loadLeaveRequestsByBooking(
      supabase,
      upcoming.map((b) => b.id),
    ),
    Promise.all(
      groupUpcoming.map(async (b) => [b.id, await loadFormation(supabase, b.slot_id)] as const),
    ).then((entries) => new Map<string, FormationInfo | 'error'>(entries)),
    bookings.some(needsCancelEvents)
      ? loadCancelEventsByBooking(supabase, userId)
      : Promise.resolve(new Map()),
    loadApprovedLeaveReasonsByBooking(supabase, leaveCancelledIds),
  ])

  const cards: MyBookingCardData[] = bookings.map((b) => {
    const slot = b.availability_slots
    const service = b.services
    const ruleInput: CustomerBookingRuleInput = {
      status: b.status,
      startAt: slot?.start_at ?? null,
      cancelDeadlineAt: b.cancel_deadline_at,
      deadlineHours: service?.cancel_deadline_hours ?? null,
      minAttendance: service?.min_attendance ?? null,
      formation: formations.get(b.id) ?? null,
      leaveRequests: leaveByBooking === 'error' ? 'error' : (leaveByBooking.get(b.id) ?? []),
    }
    const actionView = customerBookingActions(now, ruleInput)
    const cancelInfo: CancelInfo = {
      category: b.cancel_category,
      // 讀請假原因失敗時不顯示原因（錯誤已記錄）；卡片其他內容照常
      reason: cancelReasonWithLeave(
        b,
        leaveReasons === 'error' ? [] : (leaveReasons.get(b.id) ?? []),
      ),
      actorRole: b.cancel_actor_role,
      disposition: b.class_disposition,
    }
    const isCancelled = b.status === 'cancelled'
    const bookingCancelEvents = cancelEvents === 'error' ? 'error' : (cancelEvents.get(b.id) ?? [])
    return {
      id: b.id,
      status: b.status,
      customerNotes: b.customer_notes,
      checkedInAt: b.checked_in_at,
      serviceId: b.service_id,
      tenant: b.tenants,
      service: service ? { name: service.name, durationMinutes: service.duration_minutes } : null,
      slot: slot ? { startAt: slot.start_at, endAt: slot.end_at } : null,
      cancelSummary: isCancelled ? cancelSummaryLine(cancelInfo, bookingCancelEvents) : null,
      cancelOutcome: isCancelled
        ? customerCancelOutcome(cancelInfo, bookingCancelEvents).text
        : null,
      view: actionView,
      notes: customerBookingNotes(ruleInput, actionView),
      // Render-time visibility gate only; checkin_booking RPC is the authoritative check.
      canCheckin:
        b.status === 'confirmed' &&
        !b.checked_in_at &&
        !!slot &&
        canCheckIn(now, slot.start_at, slot.end_at),
    }
  })

  return (
    <MyBookingsView
      now={now}
      bookings={cards}
      pendingCount={pendingCount}
      completedCount={completedCount}
      cancelledCount={cancelledCount}
      cancelReasons={cancelReasons}
    />
  )
}

export function MyBookingsContentSkeleton() {
  return (
    <>
      <section className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="h-24 animate-pulse rounded-2xl border border-border bg-muted/40"
          />
        ))}
      </section>
      <div className="space-y-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="h-32 animate-pulse rounded-2xl border border-border bg-muted/40"
            style={{ animationDelay: `${i * 80}ms` }}
          />
        ))}
      </div>
    </>
  )
}
