// src/lib/cancel-deadline.ts
/** True when `now` is at or before (start − deadlineHours) — i.e. a customer cancel still earns a refund. */
export function isWithinCancelDeadline(now: Date, startAt: string, deadlineHours: number): boolean {
  const cutoff = new Date(startAt).getTime() - deadlineHours * 3600_000
  return now.getTime() <= cutoff
}

/** 學員現在取消會不會退回。待確認一律退回；已確認看預約上的取消期限（沒有值時用開課時間與時數推算）。 */
export function willCustomerCancelRefund(
  now: Date,
  b: { status: string; cancelDeadlineAt: string | null; startAt: string; deadlineHours: number },
): boolean {
  if (b.status === 'pending') return true
  if (b.cancelDeadlineAt) return now.getTime() <= new Date(b.cancelDeadlineAt).getTime()
  return isWithinCancelDeadline(now, b.startAt, b.deadlineHours)
}

/** 學員端判斷「能不能自己取消／改期、要不要改送請假申請」所需的預約資料 */
export type CustomerChangeInput = {
  /** bookings.status */
  status: string
  /** bookings.cancel_deadline_at；舊資料可能沒有，沒有時用開課時間減 deadlineHours 推算 */
  cancelDeadlineAt: string | null
  /** availability_slots.start_at */
  startAt: string
  /** services.cancel_deadline_hours（只在 cancelDeadlineAt 沒有值時用到） */
  deadlineHours: number
  /** services.min_attendance；≥ 2 才是團班（與資料庫函式的判斷相同） */
  minAttendance: number
  /** availability_slots.formed_at；團班第一次達開班人數時記下，之後不撤銷 */
  formedAt: string | null
  /** 這個時段的有效預約數（待確認＋已確認，含這位學員自己），即 slot_formation_info 的 active_count */
  activeCount: number
}

export type CustomerLeaveReason = 'past_deadline' | 'group_min'

export type CustomerChangeOptions = {
  canCancel: boolean
  canReschedule: boolean
  /** 不能自己取消或改期、但可以改送請假申請（是否真的能送，另看 canSubmitLeave） */
  mustUseLeave: boolean
  leaveReason: CustomerLeaveReason | null
}

const NO_CHANGE: CustomerChangeOptions = {
  canCancel: false,
  canReschedule: false,
  mustUseLeave: false,
  leaveReason: null,
}

/**
 * 學員現在對這筆預約可以做什麼（畫面判斷用）。
 * 規則照 20261203100200 的 cancel_booking、reschedule_booking 與 20261203100300 的 submit_leave_request：
 * - 只有待確認、已確認可以動；開課時間一到（等於也算）什麼都不能做。
 * - 待確認：可以取消（不受取消期限限制），不能改期，也不能送請假申請（請假只限已確認）。
 * - 已確認：超過取消期限（剛好等於期限仍算期限內）→ 改送請假申請；
 *   團班已成班、而且自己走了會低於開班人數 → 改送請假申請。
 *   兩個原因同時成立時回 past_deadline——資料庫的取消與改期都是先檢查取消期限、再檢查團班門檻。
 * 這只決定畫面要顯示什麼；真正的把關在資料庫函式，畫面判斷與資料庫不一致時以資料庫為準。
 */
export function customerChangeOptions(now: Date, b: CustomerChangeInput): CustomerChangeOptions {
  if (b.status !== 'pending' && b.status !== 'confirmed') return NO_CHANGE
  if (now.getTime() >= new Date(b.startAt).getTime()) return NO_CHANGE
  if (b.status === 'pending') return { ...NO_CHANGE, canCancel: true }

  const deadline = b.cancelDeadlineAt
    ? new Date(b.cancelDeadlineAt).getTime()
    : new Date(b.startAt).getTime() - b.deadlineHours * 3600_000
  const pastDeadline = now.getTime() > deadline
  const groupLocked =
    b.minAttendance >= 2 && b.formedAt !== null && b.activeCount - 1 < b.minAttendance

  if (pastDeadline) return { ...NO_CHANGE, mustUseLeave: true, leaveReason: 'past_deadline' }
  if (groupLocked) return { ...NO_CHANGE, mustUseLeave: true, leaveReason: 'group_min' }
  return { ...NO_CHANGE, canCancel: true, canReschedule: true }
}
