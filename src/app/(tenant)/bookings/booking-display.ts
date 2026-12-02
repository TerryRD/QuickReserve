// 預約管理清單與教練端預約明細頁共用的顯示規則（狀態樣式、取消摘要）。日期格式見 @/lib/taipei-time
import {
  BOOKING_STATUS_LABEL,
  CANCEL_CATEGORY_LABEL,
  CLASS_DISPOSITION_LABEL,
  classDispositionText,
  previewReason,
  type BookingStatus,
  type CancelCategory,
  type ClassDisposition,
} from '@/lib/booking-terms'

export const STATUS_STYLES: Record<string, string> = {
  pending: 'bg-amber-100 text-amber-800',
  confirmed: 'bg-emerald-100 text-emerald-800',
  completed: 'bg-slate-100 text-slate-700',
  no_show: 'bg-slate-100 text-slate-500',
  cancelled: 'bg-slate-100 text-slate-500',
}

export function statusLabel(status: string): string {
  return Object.hasOwn(BOOKING_STATUS_LABEL, status)
    ? BOOKING_STATUS_LABEL[status as BookingStatus]
    : '其他'
}

export function asCategory(value: string | null): CancelCategory | null {
  return value && Object.hasOwn(CANCEL_CATEGORY_LABEL, value) ? (value as CancelCategory) : null
}

export function asDisposition(value: string | null): ClassDisposition | null {
  return value && Object.hasOwn(CLASS_DISPOSITION_LABEL, value) ? (value as ClassDisposition) : null
}

/**
 * 已取消卡片的一行摘要，例：「教練取消 · 已退回 1 堂 · 原因：場地臨時整修」。
 * 改版前的舊資料（legacy）只寫類別；沒有類別時回傳 null。
 */
export function cancelSummary(row: {
  cancel_category: string | null
  cancel_reason: string | null
  class_disposition: string | null
}): string | null {
  const category = asCategory(row.cancel_category)
  if (!category) return null
  const categoryLabel = CANCEL_CATEGORY_LABEL[category]
  if (category === 'legacy') return categoryLabel
  const parts = [categoryLabel]
  const disposition = asDisposition(row.class_disposition)
  if (disposition) parts.push(classDispositionText(disposition))
  const reason = previewReason(row.cancel_reason)
  if (reason) parts.push(`原因：${reason}`)
  return parts.join(' · ')
}

/**
 * 教練端預約卡片／明細頁可以出現的動作：
 * confirm 確認、reject 拒絕（待確認）、cancel 取消（已確認）、late_cancel 學員臨時取消、
 * reschedule 代改期、handle_leave 處理請假（連到明細頁）。
 */
export type TenantBookingAction =
  | 'confirm'
  | 'reject'
  | 'cancel'
  | 'late_cancel'
  | 'reschedule'
  | 'handle_leave'

export type TenantBookingViewer = {
  role: 'tenant_owner' | 'tenant_staff'
  /** 這筆預約的時段是不是這位成員自己的（availability_slots.member_id = 自己） */
  isOwnSlot: boolean
}

export type TenantBookingActionInput = {
  /** bookings.status */
  status: string
  /** availability_slots.start_at */
  startAt: string
  /** bookings.cancel_deadline_at；舊資料可能沒有，沒有時用開課時間減 deadlineHours 推算 */
  cancelDeadlineAt: string | null
  /** services.cancel_deadline_hours（只在 cancelDeadlineAt 沒有值時用到） */
  deadlineHours: number
  /** 這筆預約有沒有審核中的請假申請 */
  hasPendingLeave: boolean
}

/**
 * 教練端這筆預約要顯示哪些動作（依顯示順序）。純資料進、純資料出，之後的包可以整個換掉
 * page.tsx 與 [bookingId]/page.tsx 現在用 canActOnBooking＋狀態判斷按鈕的寫法。
 * 規則（臨界值照 20261203100200 的 confirm_booking、cancel_booking、late_cancel_booking、reschedule_booking
 * 與 20261203100300 的 resolve_leave_request）：
 * - 助教看別人時段的預約：什麼都不顯示（Owner 看整個租戶）。
 * - 待確認：「確認」（資料庫沒有時間限制，沿用現況）；開課前有「拒絕」。
 * - 已確認、開課前（開課時間一到就算開課）：「取消」「代改期」；
 *   超過取消期限（剛好等於期限還不算）而且是 Owner：多「學員臨時取消」；
 *   有審核中的請假申請：多「處理請假」。
 * 這只決定畫面要不要顯示；真正的權限與時間檢查在資料庫函式。
 */
export function tenantBookingActions(
  viewer: TenantBookingViewer,
  booking: TenantBookingActionInput,
  now: Date,
): TenantBookingAction[] {
  if (viewer.role === 'tenant_staff' && !viewer.isOwnSlot) return []

  const nowMs = now.getTime()
  const startMs = new Date(booking.startAt).getTime()
  const beforeStart = nowMs < startMs

  if (booking.status === 'pending') {
    return beforeStart ? ['confirm', 'reject'] : ['confirm']
  }
  if (booking.status !== 'confirmed' || !beforeStart) return []

  const deadlineMs = booking.cancelDeadlineAt
    ? new Date(booking.cancelDeadlineAt).getTime()
    : startMs - booking.deadlineHours * 3600_000
  const actions: TenantBookingAction[] = ['cancel']
  if (viewer.role === 'tenant_owner' && nowMs > deadlineMs) actions.push('late_cancel')
  actions.push('reschedule')
  if (booking.hasPendingLeave) actions.push('handle_leave')
  return actions
}
