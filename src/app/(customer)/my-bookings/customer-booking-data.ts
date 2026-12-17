import 'server-only'
// 學員端「我的預約」卡片、明細頁、改期入口共用的查詢。每支查詢失敗都回 'error'，
// 不回空陣列或預設值冒充正常結果（B6.9）；畫面拿到 'error' 就顯示無法操作或讀取失敗。
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import type { CancelOutcomeEvent } from './cancel-outcome'
import {
  customerBookingActions,
  isGroupClass,
  type CustomerBookingActionView,
  type CustomerBookingRuleInput,
  type FormationInfo,
  type LeaveRequestLite,
} from './customer-booking-rules'

type Client = SupabaseClient<Database>

/**
 * 團班的有效人數、開班人數、成班時間（slot_formation_info）。
 * 學員讀不到別人的預約，所以人數只能由這支資料庫函式算；它只回給在這個時段有預約的學員，回空結果也當成讀取失敗。
 */
export async function loadFormation(
  supabase: Client,
  slotId: string,
): Promise<FormationInfo | 'error'> {
  const { data, error } = await supabase.rpc('slot_formation_info', { p_slot_id: slotId })
  const row = Array.isArray(data) ? data[0] : undefined
  if (
    error ||
    !row ||
    typeof row.active_count !== 'number' ||
    typeof row.min_attendance !== 'number'
  ) {
    console.error('[my-bookings] 讀取成班資訊失敗', slotId, error)
    return 'error'
  }
  return {
    activeCount: row.active_count,
    minAttendance: row.min_attendance,
    formedAt: row.formed_at,
  }
}

/** 多筆預約的請假申請（判斷按鈕用的欄位），依預約分組 */
export async function loadLeaveRequestsByBooking(
  supabase: Client,
  bookingIds: readonly string[],
): Promise<Map<string, LeaveRequestLite[]> | 'error'> {
  const byBooking = new Map<string, LeaveRequestLite[]>()
  if (bookingIds.length === 0) return byBooking
  const { data, error } = await supabase
    .from('leave_requests')
    .select('id, booking_id, status, handled_by_system')
    .in('booking_id', [...bookingIds])
  if (error || !data) {
    console.error('[my-bookings] 讀取請假申請失敗', error)
    return 'error'
  }
  for (const r of data) {
    const list = byBooking.get(r.booking_id) ?? []
    list.push({ id: r.id, status: r.status, handledBySystem: r.handled_by_system })
    byBooking.set(r.booking_id, list)
  }
  return byBooking
}

/**
 * 請假造成的已取消預約，被同意的那筆請假申請的原因（依預約分組）。
 * 2026-12-03 起資料庫不再把請假原因複製到預約的取消原因，卡片上的原因改從這裡取（見 cancelReasonWithLeave）。
 * 讀取失敗回 'error'。
 */
export async function loadApprovedLeaveReasonsByBooking(
  supabase: Client,
  bookingIds: readonly string[],
): Promise<Map<string, { status: string; reason: string | null }[]> | 'error'> {
  const byBooking = new Map<string, { status: string; reason: string | null }[]>()
  if (bookingIds.length === 0) return byBooking
  const { data, error } = await supabase
    .from('leave_requests')
    .select('booking_id, status, reason')
    .in('booking_id', [...bookingIds])
    .in('status', ['approved_refund', 'approved_reschedule'])
  if (error || !data) {
    console.error('[my-bookings] 讀取請假原因失敗', error)
    return 'error'
  }
  for (const r of data) {
    const list = byBooking.get(r.booking_id) ?? []
    list.push({ status: r.status, reason: r.reason })
    byBooking.set(r.booking_id, list)
  }
  return byBooking
}

/** 這位學員所有預約的取消相關歷程（判斷「退不了」用），依預約分組 */
export async function loadCancelEventsByBooking(
  supabase: Client,
  customerId: string,
): Promise<Map<string, CancelOutcomeEvent[]> | 'error'> {
  const { data, error } = await supabase
    .from('activity_log')
    .select('booking_id, event, detail')
    .eq('customer_id', customerId)
    .in('event', ['booking.cancelled', 'booking.refund_failed'])
  if (error || !data) {
    console.error('[my-bookings] 讀取取消歷程失敗', error)
    return 'error'
  }
  const byBooking = new Map<string, CancelOutcomeEvent[]>()
  for (const r of data) {
    if (!r.booking_id) continue
    const list = byBooking.get(r.booking_id) ?? []
    const detail =
      r.detail !== null && typeof r.detail === 'object' && !Array.isArray(r.detail)
        ? (r.detail as Record<string, unknown>)
        : null
    list.push({ event: r.event, detail })
    byBooking.set(r.booking_id, list)
  }
  return byBooking
}

/**
 * 一筆自己的預約現在能做什麼（改期入口用：公開頁與預約確認頁的改期模式）。
 * 預約讀不到時回 'error'；不是自己的或不存在回 'not_found'。
 */
export async function loadOwnBookingActionView(
  supabase: Client,
  customerId: string,
  bookingId: string,
  now: Date,
): Promise<CustomerBookingActionView | 'error' | 'not_found'> {
  const { data, error } = await supabase
    .from('bookings')
    .select(
      'id, status, slot_id, cancel_deadline_at, services(cancel_deadline_hours, min_attendance), availability_slots(start_at)',
    )
    .eq('id', bookingId)
    .eq('customer_id', customerId)
    .maybeSingle()
  if (error) {
    console.error('[my-bookings] 讀取改期的原預約失敗', error)
    return 'error'
  }
  if (!data) return 'not_found'
  const service = data.services as { cancel_deadline_hours: number; min_attendance: number } | null
  const slot = data.availability_slots as { start_at: string } | null
  const minAttendance = service?.min_attendance ?? null
  const [formation, leaves] = await Promise.all([
    isGroupClass(minAttendance) ? loadFormation(supabase, data.slot_id) : Promise.resolve(null),
    loadLeaveRequestsByBooking(supabase, [data.id]),
  ])
  const input: CustomerBookingRuleInput = {
    status: data.status,
    startAt: slot?.start_at ?? null,
    cancelDeadlineAt: data.cancel_deadline_at,
    deadlineHours: service?.cancel_deadline_hours ?? null,
    minAttendance,
    formation,
    leaveRequests: leaves === 'error' ? 'error' : (leaves.get(data.id) ?? []),
  }
  return customerBookingActions(now, input)
}
