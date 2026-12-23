// 學員的預約明細頁：只負責查資料（畫面在 booking-detail-view.tsx）。
import { notFound } from 'next/navigation'
import { requireSession } from '@/lib/auth/get-session'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { getBookingTimeline, type TimelineEntry } from '@/lib/activity-log'
import { getCustomerCancelReasons } from '@/lib/platform-settings'
import { AppError } from '@/lib/errors'
import { cancelReasonWithLeave } from '@/lib/leave-request'
import {
  CANCEL_CATEGORY_LABEL,
  type ActorRole,
  type CancelCategory,
  type ClassDisposition,
} from '@/lib/booking-terms'
import type { StatusType } from '@/components/ui/badge'
import { isLegacyCancel } from '../booking-display'
import {
  cancelRecordClassText,
  customerCancelOutcome,
  type CancelOutcomeEvent,
} from '../cancel-outcome'
import {
  customerBookingActions,
  customerBookingNotes,
  isGroupClass,
  type CustomerBookingRuleInput,
} from '../customer-booking-rules'
import { loadFormation } from '../customer-booking-data'
import { coachContactRows } from './contact-rows'
import { BookingDetailView, type RelatedResult } from './booking-detail-view'
import {
  toLeaveRequestViews,
  withRequestedStartTimes,
  type LeaveRequestRow,
  type VoidedEvent,
} from './leave-request-views'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STATUS_TYPES: ReadonlyArray<StatusType> = [
  'pending',
  'confirmed',
  'cancelled',
  'completed',
  'no_show',
]
const ACTOR_ROLES: ReadonlyArray<ActorRole> = ['customer', 'owner', 'staff', 'system']
const DISPOSITIONS: ReadonlyArray<ClassDisposition> = ['refunded', 'forfeited', 'transferred']

const TIMELINE_FAILED_MESSAGE = '目前無法取得預約歷程，請稍後再試'

type BookingDetailRow = {
  id: string
  status: string
  customer_notes: string | null
  service_id: string
  slot_id: string
  cancel_deadline_at: string | null
  cancel_category: string | null
  cancel_reason: string | null
  cancel_actor_role: string | null
  class_disposition: string | null
  cancelled_at: string | null
  rescheduled_from_booking_id: string | null
  tenants: {
    name: string
    slug: string
    contact_line_id: string | null
    contact_phone: string | null
    contact_email: string | null
    contact_note: string | null
  } | null
  services: {
    name: string
    duration_minutes: number
    cancel_deadline_hours: number
    min_attendance: number
  } | null
  availability_slots: { start_at: string; end_at: string } | null
  customer_purchases: { classes_total: number } | null
}

function pick<T extends string>(list: ReadonlyArray<T>, value: string | null): T | null {
  return value !== null && (list as readonly string[]).includes(value) ? (value as T) : null
}

function toDetail(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export default async function MyBookingDetailPage({
  params,
}: {
  params: Promise<{ bookingId: string }>
}) {
  const { bookingId } = await params
  if (!UUID_PATTERN.test(bookingId)) notFound()

  const session = await requireSession()
  const supabase = await createSupabaseServerClient()

  const { data, error } = await supabase
    .from('bookings')
    .select(
      'id, status, customer_notes, service_id, slot_id, cancel_deadline_at, cancel_category, cancel_reason, cancel_actor_role, class_disposition, cancelled_at, rescheduled_from_booking_id, tenants(name, slug, contact_line_id, contact_phone, contact_email, contact_note), services(name, duration_minutes, cancel_deadline_hours, min_attendance), availability_slots(start_at, end_at), customer_purchases!bookings_purchase_id_fkey(classes_total)',
    )
    .eq('id', bookingId)
    .eq('customer_id', session.userId)
    .maybeSingle()

  if (error) {
    console.error('[my-bookings] 讀取預約明細失敗', error)
    throw new AppError('BOOKING_LOAD_FAILED', '目前無法取得預約資料，請稍後再試')
  }
  // 查不到、或不是自己的預約：一律當作不存在，不透露這筆預約是否存在
  if (!data) notFound()

  const b = data as unknown as BookingDetailRow
  const tenant = b.tenants
  const service = b.services
  const slot = b.availability_slots
  const now = new Date()
  const isCancelled = b.status === 'cancelled'
  const rescheduledOut = isCancelled && b.cancel_category === 'rescheduled'
  const minAttendance = service?.min_attendance ?? null

  const loadRelated = async (
    query: PromiseLike<{
      data: { id: string; availability_slots: { start_at: string } | null }[] | null
      error: unknown
    }>,
  ): Promise<RelatedResult> => {
    const res = await query
    if (res.error) {
      console.error('[my-bookings] 讀取改期預約失敗', res.error)
      return { ok: false }
    }
    const row = res.data?.[0]
    return {
      ok: true,
      booking: row ? { id: row.id, startAt: row.availability_slots?.start_at ?? null } : null,
    }
  }

  const [timeline, rescheduledFrom, rescheduledTo, leaveRes, eventsRes, formation, cancelReasons] =
    await Promise.all([
      getBookingTimeline(supabase, b.id).then(
        (entries): { ok: true; entries: TimelineEntry[] } => ({ ok: true, entries }),
        (e: unknown): { ok: false; message: string } => ({
          ok: false,
          message: e instanceof AppError ? e.message : TIMELINE_FAILED_MESSAGE,
        }),
      ),
      b.rescheduled_from_booking_id
        ? loadRelated(
            supabase
              .from('bookings')
              .select('id, availability_slots(start_at)')
              .eq('id', b.rescheduled_from_booking_id)
              .eq('customer_id', session.userId)
              .limit(1),
          )
        : null,
      rescheduledOut
        ? loadRelated(
            supabase
              .from('bookings')
              .select('id, availability_slots(start_at)')
              .eq('rescheduled_from_booking_id', b.id)
              .eq('customer_id', session.userId)
              .order('created_at', { ascending: false })
              .limit(1),
          )
        : null,
      // 請假申請（RLS 只回自己的），新到舊
      supabase
        .from('leave_requests')
        .select(
          'id, status, reason, requested_slot_id, handled_at, handle_note, handled_by_system, created_at, requested_slot:availability_slots!leave_requests_requested_slot_id_fkey(id, start_at, end_at)',
        )
        .eq('booking_id', b.id)
        .order('created_at', { ascending: false }),
      // 堂數結果（退不了、補堂到期日）與請假申請失效原因要用的歷程
      supabase
        .from('activity_log')
        .select('subject_id, event, detail')
        .eq('booking_id', b.id)
        .in('event', [
          'booking.cancelled',
          'booking.refund_failed',
          'purchase.makeup_issued',
          'leave_request.voided',
        ]),
      isGroupClass(minAttendance) &&
      (b.status === 'pending' || b.status === 'confirmed') &&
      slot &&
      new Date(slot.start_at).getTime() > now.getTime()
        ? loadFormation(supabase, b.slot_id)
        : Promise.resolve(null),
      // 讀取失敗時為 null（錯誤已在 getCustomerCancelReasons 內記錄），改顯示無法取消
      b.status === 'pending' || b.status === 'confirmed'
        ? getCustomerCancelReasons(supabase).catch(() => null)
        : null,
    ])

  if (leaveRes.error) console.error('[my-bookings] 讀取請假申請失敗', leaveRes.error)
  if (eventsRes.error) console.error('[my-bookings] 讀取取消與請假歷程失敗', eventsRes.error)
  const events = eventsRes.error || !eventsRes.data ? null : eventsRes.data
  const leaveRows = leaveRes.error || !leaveRes.data ? null : (leaveRes.data as LeaveRequestRow[])

  const ruleInput: CustomerBookingRuleInput = {
    status: b.status,
    startAt: slot?.start_at ?? null,
    cancelDeadlineAt: b.cancel_deadline_at,
    deadlineHours: service?.cancel_deadline_hours ?? null,
    minAttendance,
    formation,
    leaveRequests: leaveRows
      ? leaveRows.map((r) => ({ id: r.id, status: r.status, handledBySystem: r.handled_by_system }))
      : 'error',
  }
  const view = customerBookingActions(now, ruleInput)

  const newBookingHref =
    rescheduledTo?.ok && rescheduledTo.booking ? `/my-bookings/${rescheduledTo.booking.id}` : null
  const voided: VoidedEvent[] = (events ?? [])
    .filter((e) => e.event === 'leave_request.voided')
    .map((e) => ({ subjectId: e.subject_id, detail: toDetail(e.detail) }))
  const cancelEvents: CancelOutcomeEvent[] | 'error' = events
    ? events
        .filter((e) => e.event !== 'leave_request.voided')
        .map((e) => ({ event: e.event, detail: toDetail(e.detail) }))
    : 'error'

  const category = pick(Object.keys(CANCEL_CATEGORY_LABEL) as CancelCategory[], b.cancel_category)
  const disposition = pick(DISPOSITIONS, b.class_disposition)
  const cancelOutcome = isCancelled
    ? customerCancelOutcome(
        { category: b.cancel_category, disposition: b.class_disposition },
        cancelEvents,
      )
    : null

  return (
    <BookingDetailView
      booking={{
        id: b.id,
        status: pick(STATUS_TYPES, b.status) ?? 'pending',
        serviceId: b.service_id,
        customerNotes: b.customer_notes,
        cancelDeadlineAt: b.cancel_deadline_at,
        cancelDeadlinePassed:
          !!b.cancel_deadline_at && now.getTime() > new Date(b.cancel_deadline_at).getTime(),
      }}
      tenant={tenant ? { name: tenant.name, slug: tenant.slug } : null}
      service={service ? { name: service.name, durationMinutes: service.duration_minutes } : null}
      slot={slot ? { startAt: slot.start_at, endAt: slot.end_at } : null}
      purchaseTotal={b.customer_purchases?.classes_total ?? null}
      rescheduledFrom={rescheduledFrom}
      rescheduledTo={rescheduledTo}
      cancel={
        cancelOutcome
          ? {
              // 沒有取消類別的舊預約一律視為改版前取消（isLegacyCancel）
              category: category && !isLegacyCancel(category) ? category : 'legacy',
              // 請假造成的取消，原因從自己被同意的請假申請讀（資料庫不再複製到預約）
              reason: cancelReasonWithLeave(b, leaveRows ?? []),
              actorRole: pick(ACTOR_ROLES, b.cancel_actor_role),
              cancelledAt: b.cancelled_at,
              disposition,
              outcome: cancelOutcome,
              classText: cancelRecordClassText(cancelOutcome, cancelEvents),
            }
          : null
      }
      contactRows={coachContactRows(tenant)}
      timeline={
        timeline.ok && leaveRows
          ? { ok: true, entries: withRequestedStartTimes(timeline.entries, leaveRows) }
          : timeline
      }
      leaveRequests={leaveRows ? toLeaveRequestViews(leaveRows, voided, newBookingHref) : 'error'}
      view={view}
      notes={customerBookingNotes(ruleInput, view)}
      cancelReasons={cancelReasons}
    />
  )
}
