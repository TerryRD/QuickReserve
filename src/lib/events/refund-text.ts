// src/lib/events/refund-text.ts
// 取消與退費說明（規格 §5.9）。
// - 第 1 條是固定句型（refundRuleSentence），由系統依活動開始時間算出日期，報名者不用自己算。
// - 第 2～5 條是教練可以自由編輯的文字（存在 events.refund_note），建立活動時帶入 defaultRefundNote。
// - 現場付款：沒有退費條文，只帶另一段預設文字，畫面不顯示第 1 條。
// - 免費：不顯示這一欄。
// 日期時間一律用台灣時間，不受執行環境時區影響。這個檔瀏覽器端元件也可以 import。
import { formatTaipeiDateTime } from '@/lib/taipei-time'
import type { PaymentMethod } from './event-terms'
import { noRefundDeadline } from './event-status'

const TRANSFER_NOTE = [
  '2. 在那之前取消，全額退費；退費時會扣除轉帳手續費。',
  '3. 不退費期間如果臨時不能來，可以把名額讓給朋友，請先告訴教練。',
  '4. 活動因天氣或教練的因素取消或改期，全額退費，或保留名額到改期後的場次。',
  '5. 要取消或有任何問題，請用 LINE 聯絡教練。',
].join('\n')

const ONSITE_NOTE = '當天現場付款，不能來請提早告訴教練，把名額讓給候補的人。'

/** 建立活動時「取消與退費說明」補充文字的預設內容 */
export function defaultRefundNote(paymentMethod: PaymentMethod): string {
  switch (paymentMethod) {
    case 'transfer':
      return TRANSFER_NOTE
    case 'onsite':
      return ONSITE_NOTE
    case 'free':
      return ''
  }
}

/**
 * 第 1 條固定句型。例：
 *   「1. 活動開始前 3 天內（12/17（四）10:00 之後）取消，恕不退費。」
 *   days 為 0：「1. 報名完成後恕不退費。」
 */
export function refundRuleSentence(startAt: string | Date, days: number): string {
  const deadline = noRefundDeadline(startAt, days)
  if (deadline === null) return '1. 報名完成後恕不退費。'
  return `1. 活動開始前 ${days} 天內（${formatTaipeiDateTime(deadline)} 之後）取消，恕不退費。`
}
