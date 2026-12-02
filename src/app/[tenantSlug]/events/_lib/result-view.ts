// 報名結果頁（示意圖 E6）：各版本「要不要顯示收款帳號、末 5 碼欄位、取消鈕…」的純函式。
// 狀態一律經 effectiveSignupStatus（待付款而期限已到 → 逾期釋出）。
// 收款帳號只照資料庫回傳的 bank 顯示：bank 是 null 就不顯示任何帳號資訊。
// 資料庫只在「轉帳的活動、待付款或逾期釋出」回傳 bank（已填末 5 碼、已收款、候補、已取消都是 null），
// 畫面也只在這兩種狀態顯示；bank_missing（教練尚未提供收款帳號）同樣只會在這兩種狀態出現。
import { effectiveSignupStatus } from '@/lib/events/event-status'
import { taipeiParts } from '@/lib/taipei-time'
import {
  REFUND_STATE_LABEL_PUBLIC,
  SIGNUP_STATUS_LABEL_PUBLIC,
  type SignupStatus,
} from '@/lib/events/event-terms'
import type { SignupResult } from './signup-result'

export type ResultHeadline =
  | 'awaiting_transfer'
  | 'transfer_reported'
  | 'paid'
  | 'onsite'
  | 'free'
  | 'waitlisted'
  /** 活動開始後還在候補（規格 §5.5） */
  | 'waitlist_not_promoted'
  | 'expired'
  | 'cancelled'

export type ResultView = {
  status: SignupStatus
  headline: ResultHeadline
  /** 活動已取消（顯示活動的取消原因） */
  eventCancelled: boolean
  /** 有人報名後改過時間（規格 §5.10） */
  timeChanged: boolean
  /** 顯示收款帳號（只有待付款或逾期釋出、而且 bank 有值才是 true） */
  showBank: boolean
  /** 該給收款帳號但教練沒設定 →「教練尚未提供收款帳號，請直接聯絡教練」 */
  showBankMissing: boolean
  /** 末 5 碼欄位：first＝第一次填；edit＝已填過，可以改；null＝不顯示 */
  last5Mode: 'first' | 'edit' | null
  /** 「取消報名／取消候補」鈕 */
  showCancelButton: boolean
  /** 「要取消請聯絡教練」 */
  showContactToCancel: boolean
  /** 已取消那一行（含退款紀錄的報名者用語） */
  cancelledLine: string | null
  /** 教練取消時填的原因（報名者看得到，規格 §5.9 (c)） */
  coachCancelReason: string | null
  /** 現場付款：當天要帶多少 */
  showOnsiteAmount: boolean
  /** 轉帳待付款：保留期限 */
  showHoldDeadline: boolean
}

/** 台灣時間的月/日，例：12/18 */
function monthDay(input: string): string {
  const p = taipeiParts(input)
  return `${String(p.month).padStart(2, '0')}/${String(p.day).padStart(2, '0')}`
}

function headlineOf(r: SignupResult, status: SignupStatus, started: boolean): ResultHeadline {
  switch (status) {
    case 'waitlisted':
      return started ? 'waitlist_not_promoted' : 'waitlisted'
    case 'registered':
      return r.signup.payment_method === 'onsite' ? 'onsite' : 'free'
    default:
      return status
  }
}

export function resultView(r: SignupResult, now: Date): ResultView {
  const status = effectiveSignupStatus(r.signup, now)
  const nowMs = now.getTime()
  const eventCancelled = r.event.status === 'cancelled'
  const started = new Date(r.event.start_at).getTime() <= nowMs
  const ended = new Date(r.event.end_at).getTime() <= nowMs
  const isTransfer = r.signup.payment_method === 'transfer'
  // 還沒付款、需要轉帳的狀態
  const needsTransfer = isTransfer && (status === 'awaiting_transfer' || status === 'expired')
  const active = !eventCancelled && status !== 'cancelled'

  let last5Mode: ResultView['last5Mode'] = null
  if (active && isTransfer) {
    if (status === 'awaiting_transfer' || status === 'expired') last5Mode = 'first'
    else if (status === 'transfer_reported') last5Mode = 'edit'
  }

  // 規格 §5.9 (a)：待付款、現場付款・未收、已報名（免費）、候補可以自己取消
  const selfCancellable =
    status === 'awaiting_transfer' || status === 'registered' || status === 'waitlisted'

  let cancelledLine: string | null = null
  if (status === 'cancelled') {
    const refund = r.signup.refund_state
    cancelledLine = refund
      ? REFUND_STATE_LABEL_PUBLIC[refund]
      : SIGNUP_STATUS_LABEL_PUBLIC.cancelled
    // 已退款、不退款：照示意圖帶登記的日期，例「已取消，教練已退款（12/18）」
    if ((refund === 'refunded' || refund === 'not_refunded') && r.signup.refund_marked_at) {
      cancelledLine += `（${monthDay(r.signup.refund_marked_at)}）`
    }
  }

  return {
    status,
    headline: headlineOf(r, status, started),
    eventCancelled,
    timeChanged: !eventCancelled && r.event.time_changed_at !== null,
    showBank: active && needsTransfer && r.bank !== null,
    showBankMissing: active && needsTransfer && r.bank === null && r.bank_missing,
    last5Mode,
    showCancelButton: active && !ended && selfCancellable,
    showContactToCancel: active && (status === 'transfer_reported' || status === 'paid') && !ended,
    cancelledLine,
    coachCancelReason:
      status === 'cancelled' && r.signup.cancelled_by === 'tenant' ? r.signup.cancel_reason : null,
    showOnsiteAmount: active && status === 'registered' && r.signup.payment_method === 'onsite',
    showHoldDeadline: active && status === 'awaiting_transfer' && r.signup.hold_expires_at !== null,
  }
}
