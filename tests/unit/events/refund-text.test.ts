import { describe, expect, it } from 'vitest'
import { defaultRefundNote, refundRuleSentence } from '@/lib/events/refund-text'
import { REFUND_NOTE_MAX } from '@/lib/events/event-terms'

describe('defaultRefundNote', () => {
  it('轉帳：規格 §5.9 第 2～5 條', () => {
    expect(defaultRefundNote('transfer')).toBe(
      [
        '2. 在那之前取消，全額退費；退費時會扣除轉帳手續費。',
        '3. 不退費期間如果臨時不能來，可以把名額讓給朋友，請先告訴教練。',
        '4. 活動因天氣或教練的因素取消或改期，全額退費，或保留名額到改期後的場次。',
        '5. 要取消或有任何問題，請用 LINE 聯絡教練。',
      ].join('\n'),
    )
  })

  it('現場付款：另一段，沒有退費條文', () => {
    const note = defaultRefundNote('onsite')
    expect(note).toBe('當天現場付款，不能來請提早告訴教練，把名額讓給候補的人。')
    expect(note).not.toContain('退費')
  })

  it('免費：空字串', () => {
    expect(defaultRefundNote('free')).toBe('')
  })

  it('預設文字不超過資料庫的字數上限，也不含「退還」', () => {
    for (const m of ['transfer', 'onsite', 'free'] as const) {
      expect([...defaultRefundNote(m)].length).toBeLessThanOrEqual(REFUND_NOTE_MAX)
      expect(defaultRefundNote(m)).not.toContain('退還')
    }
  })
})

describe('refundRuleSentence', () => {
  it('規格的例子：12/20（日）10:00 開始、3 天', () => {
    expect(refundRuleSentence('2026-12-20T02:00:00.000Z', 3)).toBe(
      '1. 活動開始前 3 天內（12/17（四）10:00 之後）取消，恕不退費。',
    )
  })

  it('0 天：報名完成後恕不退費', () => {
    expect(refundRuleSentence('2026-12-20T02:00:00.000Z', 0)).toBe('1. 報名完成後恕不退費。')
  })

  it('月初往前跨月：3/1 開始、1 天 → 2/28', () => {
    expect(refundRuleSentence('2027-03-01T02:00:00.000Z', 1)).toBe(
      '1. 活動開始前 1 天內（02/28（日）10:00 之後）取消，恕不退費。',
    )
  })

  it('也收 Date', () => {
    expect(refundRuleSentence(new Date('2026-12-20T02:00:00.000Z'), 3)).toContain('12/17（四）')
  })
})
