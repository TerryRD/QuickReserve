// 學員端「取消後堂數怎麼處理」的那一句（我的預約卡片、預約明細、取消成功的提示共用；純函式）。
//
// 「不退回」有兩種意思，不能只看預約上的堂數處理（class_disposition）：
//   (1) 教練登記學員臨時取消、或第 1 階段逾期取消——本來就不退回
//   (2) 想退但退不了（堂數資料對不上）——資料庫一樣記成 forfeited，但歷程多一筆 booking.refund_failed，
//       或 booking.cancelled 那筆的 detail.refund_result 是 'none'（兩個線索擇一即可）
// 第 (2) 種一律顯示 REFUND_FAILED_TEXT，不可顯示成「不退回」。
// 歷程讀不到時不可當成「沒有退回失敗」，回 unknown 由畫面顯示讀取失敗。
import { REFUND_FAILED_TEXT as SHARED_REFUND_FAILED_TEXT } from '@/lib/booking-terms'
import { formatTaipeiDate } from '@/lib/taipei-time'
import { isLegacyCancel } from './booking-display'

/** 判斷要用到的歷程事件（activity_log 的 event 與 detail） */
export type CancelOutcomeEvent = { event: string; detail: Record<string, unknown> | null }

export type CustomerCancelOutcomeKind =
  | 'legacy'
  | 'rescheduled'
  | 'refunded'
  | 'makeup'
  | 'forfeited'
  | 'refund_failed'
  | 'unknown'
  | 'cancelled'

export type CustomerCancelOutcome = { kind: CustomerCancelOutcomeKind; text: string }

/** 退不了時學員看到的那一句（2026-12-02 定案）：與歷程、通知共用 booking-terms 的同一句 */
export const REFUND_FAILED_TEXT = SHARED_REFUND_FAILED_TEXT.customer
/** 歷程讀不到、無法確定堂數有沒有退回時 */
export const OUTCOME_UNKNOWN_TEXT = '目前無法確認堂數處理結果，請稍後再試'

const TEXT: Record<Exclude<CustomerCancelOutcomeKind, 'refund_failed' | 'unknown'>, string> = {
  legacy: '已取消',
  rescheduled: '已改期',
  refunded: '已退回 1 堂',
  makeup: '已改發補堂 1 堂',
  forfeited: '不退回',
  cancelled: '已取消',
}

function outcome(kind: CustomerCancelOutcomeKind): CustomerCancelOutcome {
  if (kind === 'refund_failed') return { kind, text: REFUND_FAILED_TEXT }
  if (kind === 'unknown') return { kind, text: OUTCOME_UNKNOWN_TEXT }
  return { kind, text: TEXT[kind] }
}

/** 歷程裡有沒有「退不了」的線索 */
export function hasRefundFailed(events: readonly CancelOutcomeEvent[]): boolean {
  return events.some(
    (e) =>
      e.event === 'booking.refund_failed' ||
      (e.event === 'booking.cancelled' && e.detail?.refund_result === 'none'),
  )
}

/**
 * 已取消預約的堂數結果。
 * events：這筆預約的歷程事件（只需要 booking.cancelled、booking.refund_failed）；讀取失敗傳 'error'。
 * 改版前的取消只寫「已取消」；改期寫「已改期」，這兩種不需要歷程。
 */
export function customerCancelOutcome(
  c: { category: string | null; disposition: string | null },
  events: readonly CancelOutcomeEvent[] | 'error',
): CustomerCancelOutcome {
  if (isLegacyCancel(c.category)) return outcome('legacy')
  if (c.category === 'rescheduled' || c.disposition === 'transferred') return outcome('rescheduled')
  if (c.disposition !== 'refunded' && c.disposition !== 'forfeited') return outcome('cancelled')
  if (events === 'error') return outcome('unknown')
  if (hasRefundFailed(events)) return outcome('refund_failed')
  if (c.disposition === 'forfeited') return outcome('forfeited')
  const makeup = events.some(
    (e) => e.event === 'booking.cancelled' && e.detail?.refund_result === 'makeup',
  )
  return outcome(makeup ? 'makeup' : 'refunded')
}

/** 改發補堂的到期日（歷程 purchase.makeup_issued 的 detail.expires_at）；沒有或不是可辨識的時間回 null */
export function makeupExpiresAt(events: readonly CancelOutcomeEvent[]): string | null {
  for (const e of events) {
    if (e.event !== 'purchase.makeup_issued') continue
    const at = e.detail?.expires_at
    if (typeof at === 'string' && !Number.isNaN(new Date(at).getTime())) return at
  }
  return null
}

/**
 * 明細頁取消紀錄「堂數」那一列的說法：只有改發補堂時跟預約上的堂數處理不同，
 * 寫「已改發補堂 1 堂」，有到期日再加「，請在 2027/01/10 前使用」（說法與通知的 makeupSentence 一致）。
 * 其他情形回 null（照預約上的堂數處理寫；退不回去、讀不到歷程另由畫面處理）。
 */
export function cancelRecordClassText(
  result: CustomerCancelOutcome,
  events: readonly CancelOutcomeEvent[] | 'error',
): string | null {
  if (result.kind !== 'makeup') return null
  const expiresAt = events === 'error' ? null : makeupExpiresAt(events)
  return expiresAt ? `${result.text}，請在 ${formatTaipeiDate(expiresAt)} 前使用` : result.text
}

/** 取消成功後的提示（M4：只剩「已取消預約，已退回 1 堂」，「不退回」那一句拿掉） */
export function cancelToastText(result: CustomerCancelOutcome | null | undefined): string {
  switch (result?.kind) {
    case 'refunded':
    case 'makeup':
      return `已取消預約，${result.text}`
    case 'refund_failed':
      return `已取消預約。${REFUND_FAILED_TEXT}`
    default:
      return '已取消預約'
  }
}
