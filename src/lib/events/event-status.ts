// src/lib/events/event-status.ts
// 不存進資料庫、由時間與人數算出來的顯示（規格 §3、§5.4、§5.9、§7、§12.1）。
// 全部是純函式，不碰資料庫；「現在」一律由參數傳入。
// 臨界值：「剛好等於」一律算已經到（期限等於現在＝已過期；截止等於現在＝已截止），與資料庫一致。
// 這個檔不含伺服器端專用程式，瀏覽器端元件也可以 import。
import type { EventStatus, SignupStatus } from './event-terms'
import {
  EVENT_DISPLAY_STATE_LABEL_TENANT,
  EVENT_STATUS_LABEL,
  PURGE_AFTER_DAYS,
  PURGE_WARNING_DAYS,
  WAITLIST_LIMIT,
} from './event-terms'

const DAY_MS = 24 * 3600 * 1000

type TimeInput = string | Date

function toMs(input: TimeInput): number {
  const ms = (typeof input === 'string' ? new Date(input) : input).getTime()
  if (Number.isNaN(ms)) throw new RangeError('無法辨識的時間')
  return ms
}

export type SignupTimeFields = {
  status: SignupStatus
  hold_expires_at: string | null
}

/** 待付款而且保留期限已到（等於現在也算到） */
function holdExpired(signup: SignupTimeFields, now: Date): boolean {
  return (
    signup.status === 'awaiting_transfer' &&
    signup.hold_expires_at != null &&
    toMs(signup.hold_expires_at) <= now.getTime()
  )
}

/** 畫面要顯示的報名狀態：待付款而且期限已到 → 逾期釋出（規格 §3.3 第一層），其餘照資料庫 */
export function effectiveSignupStatus(signup: SignupTimeFields, now: Date): SignupStatus {
  return holdExpired(signup, now) ? 'expired' : signup.status
}

/** 這一筆現在有沒有佔名額；與資料庫 event_signup_occupies、event_seats_taken 同一條規則 */
export function signupOccupiesSeat(signup: SignupTimeFields, now: Date): boolean {
  if (
    signup.status === 'registered' ||
    signup.status === 'transfer_reported' ||
    signup.status === 'paid'
  ) {
    return true
  }
  return (
    signup.status === 'awaiting_transfer' &&
    signup.hold_expires_at != null &&
    toMs(signup.hold_expires_at) > now.getTime()
  )
}

/**
 * 這一筆是不是「未遞補」：活動開始後還在候補（規格 §5.5）。
 * 開始時間剛好等於現在算已經開始。文字用 event-terms.ts 的 NOT_PROMOTED_LABEL。
 */
export function isWaitlistNotPromoted(
  signup: { status: SignupStatus },
  eventStartAt: TimeInput,
  now: Date,
): boolean {
  return signup.status === 'waitlisted' && toMs(eventStartAt) <= now.getTime()
}

/**
 * 預估轉帳報名的名額保留期限（轉成正式報名、恢復報名前，讓確認對話框能預告）。
 * 資料庫是最終依據（event_hold_deadline），這裡只是讓畫面能預告，規則與它一致：
 * - 活動已開始（開始時間剛好等於現在也算，同 p_start_at <= now()）→ 現在＋保留時數
 * - 活動還沒開始 → 現在＋保留時數 與 開始時間 取較早的
 */
export function estimateHoldDeadline(startAt: TimeInput, holdHours: number, now: Date): Date {
  const start = toMs(startAt)
  const byHours = now.getTime() + holdHours * 3_600_000
  return new Date(start <= now.getTime() ? byHours : Math.min(byHours, start))
}

export type EventTimeFields = {
  status: EventStatus
  start_at: string
  end_at: string
  signup_close_at: string | null
  capacity: number
  waitlist_enabled: boolean
}

export type EventDisplayState =
  | 'not_found'
  | 'cancelled'
  | 'ended'
  | 'closed'
  | 'signup_closed'
  | 'full_waitlist'
  | 'full'
  | 'open'

/**
 * 活動頁（報名者看的）要顯示哪一種狀態（規格 §3.1、§5.4、§5.5、§7）。依序判斷：
 * 1. 沒有這場或是草稿 → not_found
 * 2. 已取消 → cancelled
 * 3. 已過結束時間 → ended
 * 4. 教練停止報名 → closed
 * 5. 已過報名截止（沒設就是開始時間）→ signup_closed
 * 6. 額滿（已佔名額 ≥ 上限，或已經有人候補）：有開候補而且候補未滿 50 筆 → full_waitlist，否則 full
 * 7. 其餘 → open
 * seatsTaken 請用資料庫 event_seats_taken 的結果；waitlistCount 是目前候補的筆數。
 */
export function eventDisplayState(input: {
  event: EventTimeFields | null
  seatsTaken: number
  waitlistCount: number
  now: Date
}): EventDisplayState {
  const { event, seatsTaken, waitlistCount, now } = input
  if (!event || event.status === 'draft') return 'not_found'
  if (event.status === 'cancelled') return 'cancelled'
  const nowMs = now.getTime()
  if (toMs(event.end_at) <= nowMs) return 'ended'
  if (event.status === 'closed') return 'closed'
  if (signupCloseAt(event).getTime() <= nowMs) return 'signup_closed'
  const full = seatsTaken >= event.capacity || waitlistCount > 0
  if (full) {
    return event.waitlist_enabled && waitlistCount < WAITLIST_LIMIT ? 'full_waitlist' : 'full'
  }
  return 'open'
}

/** 剩餘名額（最小 0，規格 §5.4） */
export function seatsLeft(capacity: number, seatsTaken: number): number {
  return Math.max(0, capacity - seatsTaken)
}

/** 報名編號：英文字＋至少兩位數（B07、B12、B123），與資料庫 event_signup_code 一致 */
export function signupCode(prefix: string, no: number): string {
  return `${prefix}${no < 10 ? `0${no}` : String(no)}`
}

/** 報名截止時間：沒設就是活動開始時間 */
export function signupCloseAt(event: { start_at: string; signup_close_at: string | null }): Date {
  return new Date(toMs(event.signup_close_at ?? event.start_at))
}

/**
 * 不退費期限的起點：活動開始前 days 天（規格 §5.9 第 1 條）。
 * days 為 0（報名完成後就不退費）回 null。
 */
export function noRefundDeadline(startAt: TimeInput, days: number): Date | null {
  if (days <= 0) return null
  return new Date(toMs(startAt) - days * DAY_MS)
}

/**
 * 現在是不是在「依說明不退費」的期間內（教練取消一筆付過錢的報名時的參考提示，規格 §5.9 (b)）。
 * days 為 0 表示報名完成後就不退費，一律算在期間內。剛好等於期限也算在期間內。
 * 免費活動沒有退費問題，呼叫端自己判斷要不要顯示。
 */
export function isInNoRefundWindow(
  event: { start_at: string; no_refund_days: number },
  now: Date,
): boolean {
  const deadline = noRefundDeadline(event.start_at, event.no_refund_days)
  if (deadline === null) return true
  return now.getTime() >= deadline.getTime()
}

export type PurgeFields = {
  status: EventStatus
  end_at: string
  cancelled_at: string | null
  signups_purged_at: string | null
}

/** 報名個資自動刪除的時間：活動結束時間＋90 天；已取消的從取消時間算（規格 §12.1、event_daily_cleanup） */
export function purgeDate(event: PurgeFields): Date {
  const base =
    event.status === 'cancelled' && event.cancelled_at ? event.cancelled_at : event.end_at
  return new Date(toMs(base) + PURGE_AFTER_DAYS * DAY_MS)
}

/**
 * 名單頁要不要顯示「報名資料會在〈日期〉自動刪除」的提醒：刪除前 14 天起（剛好 14 天也算）。
 * 已經刪除、或是草稿（不會被刪）回 false。
 */
export function isPurgeWarningDue(event: PurgeFields, now: Date): boolean {
  if (event.signups_purged_at || event.status === 'draft') return false
  return now.getTime() >= purgeDate(event).getTime() - PURGE_WARNING_DAYS * DAY_MS
}

/**
 * 教練端頁面標題旁的活動狀態文字：照資料庫的狀態顯示，但開放報名或停止報名的活動過了結束時間，
 * 一律顯示「已結束」（活動清單的卡片也是這樣顯示，兩頁要一致）。
 * 結束時間剛好等於現在＝已結束。草稿、已取消不受結束時間影響。
 */
export function tenantEventStatusLabel(
  event: { status: EventStatus; end_at: TimeInput },
  now: Date,
): string {
  const running = event.status === 'open' || event.status === 'closed'
  if (running && toMs(event.end_at) <= now.getTime()) return EVENT_DISPLAY_STATE_LABEL_TENANT.ended
  return EVENT_STATUS_LABEL[event.status]
}
