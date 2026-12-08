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
 * 請假造成的取消（同意退回、同意改期）cancel_reason 是空的，卡片不顯示原因，要看原因點進明細
 * （明細頁用 cancelReasonWithLeave 從請假申請取；2026-12-03 terry 同意的設計第 1 題做法 A）。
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
 * 這筆已取消預約的「原因」要不要對看的人遮起來（terry 2026-12-03 決定：
 * 助教看別的教練時段的預約，只看得到請假標記與學員名字，不顯示請假原因與處理說明）。
 *
 * 只在「看的人不能操作這筆預約」（助教看別人的時段）時才可能遮；Owner 與助教看自己的時段一律不遮。
 * 要遮的情況（依資料庫實際寫入的欄位，見 20261203100300 的 resolve_leave_request）：
 * - 同意退回：cancel_category = 'leave'、leave_source = 'request'。2026-12-03 起資料庫不再把學員的請假原因
 *   寫進 cancel_reason（只留在 leave_requests.reason）；這裡仍遮，當第二道防線（也擋改版前寫進去的資料）。
 * - 有 leave_source 的取消（請假來源；日後的教練代登、爭議也會寫這個欄位）。
 * - 改期（cancel_category = 'rescheduled'）：同意改期同樣不再把請假原因寫進 cancel_reason；
 *   教練代改期的 cancel_reason 是教練填的原因。預約本身沒有欄位分得出「這次改期是不是請假造成的」
 *   （只有歷程的 via 分得出，助教讀不到別人時段的歷程），所以別人時段的改期一律不顯示原因。
 * 其他類別（例如教練取消、學員取消）維持原樣顯示。
 * 清單卡片（cancelSummary）與明細頁的取消紀錄都用這個判斷；行事曆日後若要顯示取消原因，也要用這個。
 */
export function hidesCancelReason(
  viewer: TenantBookingViewer,
  booking: { cancel_category: string | null; leave_source: string | null },
): boolean {
  if (viewer.role === 'tenant_owner' || viewer.isOwnSlot) return false
  return (
    booking.cancel_category === 'leave' ||
    booking.cancel_category === 'rescheduled' ||
    !!booking.leave_source
  )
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

function pick(
  actions: readonly TenantBookingAction[],
  order: readonly TenantBookingAction[],
): TenantBookingAction[] {
  return order.filter((a) => actions.includes(a))
}

/**
 * 預約管理清單卡片上的按鈕（依顯示順序，示意圖 M7、terry 2026/11/30 決定 1）：
 * 「處理請假」排最前面（連到明細頁）；待確認是「確認」「拒絕」；已確認是「取消」「代改期」。
 * 「學員臨時取消」不放清單（不退回堂數，避免和「取消」按錯），只在明細頁。「明細」連結另外一直顯示。
 */
export function listCardActions(actions: readonly TenantBookingAction[]): TenantBookingAction[] {
  return pick(actions, ['handle_leave', 'confirm', 'reject', 'cancel', 'reschedule'])
}

/**
 * 教練端明細頁最下方的按鈕組（依顯示順序，示意圖 M8 ④）：
 * 待確認是「確認」「拒絕」；已確認是「取消」「代改期」「學員臨時取消」。
 * 不出「處理請假」：請假申請的處理區塊就在這一頁。
 */
export function detailPageActions(actions: readonly TenantBookingAction[]): TenantBookingAction[] {
  return pick(actions, ['confirm', 'reject', 'cancel', 'reschedule', 'late_cancel'])
}

/** 團班（開班人數 ≥ 2，與資料庫的成班判定相同）才顯示成班資訊 */
export function isFormationService(minAttendance: number | null | undefined): boolean {
  return (minAttendance ?? 0) >= 2
}

/**
 * 有效預約數（待確認＋已確認），與資料庫 slot_active_count 的算法相同。
 * rows 是同一批時段的預約，只需要 slot_id 與 status；回傳 slot_id → 人數。
 */
export function countActiveBySlot(
  rows: readonly { slot_id: string; status: string }[],
): Map<string, number> {
  const counts = new Map<string, number>()
  for (const r of rows) {
    if (r.status !== 'pending' && r.status !== 'confirmed') continue
    counts.set(r.slot_id, (counts.get(r.slot_id) ?? 0) + 1)
  }
  return counts
}
