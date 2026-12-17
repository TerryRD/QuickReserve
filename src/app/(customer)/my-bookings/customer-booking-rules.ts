// 學員端「我的預約」卡片與明細頁：要顯示哪些按鈕、哪幾句說明（純函式，示意圖 M1、M2）。
// 按鈕規則一律來自 customerChangeOptions／canSubmitLeave，畫面不自己判斷；
// 判斷依據讀不到時一律「目前無法操作」，不猜（計畫 Global Constraints）。
import { customerChangeOptions, type CustomerLeaveReason } from '@/lib/cancel-deadline'
import { formationText } from '@/lib/booking-terms'
import { canSubmitLeave } from '@/lib/leave-request'
import { formatTaipeiTime, taipeiParts } from '@/lib/taipei-time'
import { canCustomerChangeBooking } from './booking-display'

/** slot_formation_info 的結果 */
export type FormationInfo = { activeCount: number; minAttendance: number; formedAt: string | null }

/** 判斷用的請假申請欄位 */
export type LeaveRequestLite = { id: string; status: string; handledBySystem: boolean }

export type CustomerBookingRuleInput = {
  status: string
  startAt: string | null
  cancelDeadlineAt: string | null
  /** services.cancel_deadline_hours；讀不到為 null */
  deadlineHours: number | null
  /** services.min_attendance；≥ 2 是團班；讀不到為 null */
  minAttendance: number | null
  /** 團班的成班資訊；一對一傳 null；讀取失敗傳 'error' */
  formation: FormationInfo | null | 'error'
  /** 這筆預約的請假申請；讀取失敗傳 'error' */
  leaveRequests: readonly LeaveRequestLite[] | 'error'
}

export type CustomerBookingActionView =
  /** 不是尚未開課的待確認／已確認：沒有任何操作（已取消、已出席、上課中…） */
  | { kind: 'none' }
  /** 判斷依據讀不到：不顯示任何按鈕，寫「目前無法操作，請稍後再試」 */
  | { kind: 'unavailable' }
  /** 可以自己取消（已確認還可以改期；待確認不能改期） */
  | { kind: 'self'; canReschedule: boolean }
  /** 不能自己取消或改期，只能送請假申請 */
  | { kind: 'leave'; leaveReason: CustomerLeaveReason }
  /** 已送出請假申請、等教練回覆：可以撤回 */
  | { kind: 'leave_pending'; requestId: string; leaveReason: CustomerLeaveReason | null }
  /** 請假申請被不同意過，不能再送 */
  | { kind: 'leave_rejected' }

export const UNAVAILABLE_TEXT = '目前無法操作，請稍後再試'

export function isGroupClass(minAttendance: number | null): boolean {
  return minAttendance !== null && minAttendance >= 2
}

/** 學員現在對這筆預約可以做什麼。卡片與明細頁用同一段判斷（M2：「按鈕的規則與卡片完全相同」） */
export function customerBookingActions(
  now: Date,
  b: CustomerBookingRuleInput,
): CustomerBookingActionView {
  if (!canCustomerChangeBooking(b.status, b.startAt, now) || !b.startAt) return { kind: 'none' }
  if (b.deadlineHours === null || b.minAttendance === null) return { kind: 'unavailable' }
  const group = isGroupClass(b.minAttendance)
  if (group && (b.formation === null || b.formation === 'error')) return { kind: 'unavailable' }
  if (b.leaveRequests === 'error') return { kind: 'unavailable' }

  const formation = group && b.formation && b.formation !== 'error' ? b.formation : null
  const input = {
    status: b.status,
    cancelDeadlineAt: b.cancelDeadlineAt,
    startAt: b.startAt,
    deadlineHours: b.deadlineHours,
    minAttendance: b.minAttendance,
    formedAt: formation?.formedAt ?? null,
    // 一對一不看人數（minAttendance < 2 時 customerChangeOptions 不會用到）
    activeCount: formation?.activeCount ?? 1,
  }
  const options = customerChangeOptions(now, input)

  // 有審核中的申請：先撤回才能做別的（撤回後回到能自己取消或送請假的狀態）
  const pending = b.leaveRequests.find((r) => r.status === 'pending')
  if (pending) {
    return { kind: 'leave_pending', requestId: pending.id, leaveReason: options.leaveReason }
  }
  if (options.canCancel) return { kind: 'self', canReschedule: options.canReschedule }
  if (options.mustUseLeave && options.leaveReason) {
    return canSubmitLeave(now, input, b.leaveRequests)
      ? { kind: 'leave', leaveReason: options.leaveReason }
      : { kind: 'leave_rejected' }
  }
  return { kind: 'unavailable' }
}

/** 例：12/4（五）10:00（月、日不補零，與示意圖相同） */
export function shortDateTime(iso: string): string {
  const p = taipeiParts(iso)
  return `${p.month}/${p.day}（${p.weekday}）${formatTaipeiTime(iso)}`
}

/**
 * 團班的成班說明（terry 2026-11-30：未成班要寫出時間點）。
 * - 未成班：尚未成班（1/2）。12/4（五）10:00 前未達 2 人，這堂課會自動取消並退回 1 堂。
 *   時間點＝開課時間 − 服務的取消期限時數（與資料庫 auto_cancel_unformed_slots 相同）。
 * - 已成班、自己走了會低於開班人數（lockedAtMin）：已成班。這堂課目前剛好達到開班人數，取消或改期需要教練同意。
 * - 已成班：已成班，確定開課。
 */
export function formationLine(
  info: FormationInfo,
  slot: { startAt: string; deadlineHours: number },
  lockedAtMin: boolean,
): string {
  const head = formationText(info.activeCount, info.minAttendance, info.formedAt)
  if (!info.formedAt) {
    const cutoff = new Date(new Date(slot.startAt).getTime() - slot.deadlineHours * 3600_000)
    return `${head}。${shortDateTime(cutoff.toISOString())} 前未達 ${info.minAttendance} 人，這堂課會自動取消並退回 1 堂。`
  }
  return lockedAtMin
    ? `${head}。這堂課目前剛好達到開班人數，取消或改期需要教練同意。`
    : `${head}，確定開課。`
}

export const PAST_DEADLINE_TEXT = '已過取消期限，取消或改期需要教練同意。'
export const LEAVE_PENDING_TEXT = '已送出請假申請，等教練回覆。教練在開課前沒處理，就視為不同意。'
export const LEAVE_REJECTED_TEXT = '教練不同意這次請假，這堂課照常上課。教練的說明請看明細。'

/**
 * 改期模式的入口檢查（計畫任務 21 Step 3）：原預約不能自己改期時回傳說明，能改期回 null。
 * 一進改期模式就先說明並帶回明細頁，不讓學員白選時段。
 */
export function rescheduleBlockedReason(view: CustomerBookingActionView): string | null {
  switch (view.kind) {
    case 'self':
      return view.canReschedule ? null : '尚未確認的預約不能改期，請先取消再重新預約。'
    case 'leave':
      return view.leaveReason === 'group_min'
        ? '這堂課目前剛好達到開班人數，取消或改期需要教練同意。可以到預約明細送請假申請。'
        : `${PAST_DEADLINE_TEXT}可以到預約明細送請假申請。`
    case 'leave_pending':
      return '這筆預約已經送出請假申請，等教練回覆，不能再自己改期。'
    case 'leave_rejected':
      return '教練不同意這次請假，這筆預約不能自己改期。有問題請直接聯絡教練。'
    case 'unavailable':
      return UNAVAILABLE_TEXT
    case 'none':
      return '這筆預約已經無法改期。'
  }
}

/**
 * 改期模式入口的提示（公開頁與預約確認頁共用）：可以改期回 null；不行時回提示的標題、說明與回明細的連結。
 * 原預約讀不到也擋下（不當成可以改期）。
 */
export function rescheduleGuardNotice(
  bookingId: string,
  guard: CustomerBookingActionView | 'error' | 'not_found',
): { title?: string; reason: string; detailHref: string | null } | null {
  if (guard === 'error') {
    return {
      title: '暫時無法改期',
      reason: '目前無法取得改期資料，請稍後再試',
      detailHref: `/my-bookings/${bookingId}`,
    }
  }
  if (guard === 'not_found') return { reason: '找不到要改期的預約。', detailHref: null }
  const reason = rescheduleBlockedReason(guard)
  return reason ? { reason, detailHref: `/my-bookings/${bookingId}` } : null
}

export type CustomerBookingNotes = {
  /** 團班的成班說明；一對一、已不能操作、或讀不到人數時為 null */
  formation: string | null
  /** 按鈕旁的說明（為什麼只能請假、請假進度、無法操作） */
  action: string | null
}

/** 卡片與明細頁的說明文字（M1 ②～⑦、M2 ①②） */
export function customerBookingNotes(
  b: CustomerBookingRuleInput,
  view: CustomerBookingActionView,
): CustomerBookingNotes {
  const formation =
    view.kind !== 'none' &&
    view.kind !== 'unavailable' &&
    isGroupClass(b.minAttendance) &&
    b.formation &&
    b.formation !== 'error' &&
    b.startAt &&
    b.deadlineHours !== null
      ? formationLine(
          b.formation,
          { startAt: b.startAt, deadlineHours: b.deadlineHours },
          view.kind === 'leave' && view.leaveReason === 'group_min',
        )
      : null

  let action: string | null = null
  switch (view.kind) {
    case 'unavailable':
      action = UNAVAILABLE_TEXT
      break
    case 'leave':
      // 團班剛好達到開班人數的說法已寫在成班說明裡（M1 ⑤），不重複
      action = view.leaveReason === 'past_deadline' ? PAST_DEADLINE_TEXT : null
      break
    case 'leave_pending':
      action = LEAVE_PENDING_TEXT
      break
    case 'leave_rejected':
      action = LEAVE_REJECTED_TEXT
      break
  }
  return { formation, action }
}
