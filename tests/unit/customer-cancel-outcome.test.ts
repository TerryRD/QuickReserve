import { describe, expect, it } from 'vitest'
import {
  REFUND_FAILED_TEXT,
  cancelRecordClassText,
  cancelToastText,
  customerCancelOutcome,
  hasRefundFailed,
  makeupExpiresAt,
} from '@/app/(customer)/my-bookings/cancel-outcome'
import { FORBIDDEN_TERMS } from '@/lib/booking-terms'

/**
 * 取消後堂數那一句：「不退回」有兩種意思（本來就不退／想退但退不了），不能只看 class_disposition。
 * 退不了的線索：歷程有 booking.refund_failed，或 booking.cancelled 的 refund_result = 'none'（擇一）。
 */
const cancelled = (refund_result: string) => ({
  event: 'booking.cancelled',
  detail: { refund_result },
})

describe('customerCancelOutcome', () => {
  it('一般退回 → 已退回 1 堂', () => {
    expect(
      customerCancelOutcome({ category: 'customer', disposition: 'refunded' }, [
        cancelled('returned'),
      ]),
    ).toEqual({ kind: 'refunded', text: '已退回 1 堂' })
  })
  it('原購買已過期改發補堂 → 已改發補堂 1 堂', () => {
    expect(
      customerCancelOutcome({ category: 'coach_cancelled', disposition: 'refunded' }, [
        cancelled('makeup'),
      ]),
    ).toEqual({ kind: 'makeup', text: '已改發補堂 1 堂' })
  })
  it('學員臨時取消（教練代登）→ 不退回', () => {
    expect(
      customerCancelOutcome({ category: 'late_cancel', disposition: 'forfeited' }, []),
    ).toEqual({
      kind: 'forfeited',
      text: '不退回',
    })
  })
  it('第 1 階段逾期取消 → 不退回', () => {
    expect(
      customerCancelOutcome({ category: 'customer', disposition: 'forfeited' }, [
        { event: 'booking.cancelled', detail: { disposition: 'forfeited' } },
      ]),
    ).toEqual({ kind: 'forfeited', text: '不退回' })
  })
  it.each([
    [
      '不退回＋booking.refund_failed',
      'forfeited',
      [{ event: 'booking.refund_failed', detail: null }],
    ],
    ['不退回＋refund_result = none', 'forfeited', [cancelled('none')]],
    ['退回＋refund_result = none（現行 SQL 的記法）', 'refunded', [cancelled('none')]],
  ])('退不了（%s）→ 要聯絡教練，不顯示「不退回」', (_label, disposition, events) => {
    const result = customerCancelOutcome({ category: 'customer', disposition }, events)
    expect(result).toEqual({ kind: 'refund_failed', text: REFUND_FAILED_TEXT })
    expect(result.text).toBe('這堂課的堂數沒有退回，請聯絡教練。')
    expect(result.text).not.toContain('不退回')
  })
  it('讀不到歷程 → unknown，不當成已退回或不退回', () => {
    for (const disposition of ['refunded', 'forfeited']) {
      const r = customerCancelOutcome({ category: 'customer', disposition }, 'error')
      expect(r.kind).toBe('unknown')
      expect(r.text).toBe('目前無法確認堂數處理結果，請稍後再試')
    }
  })
  it('改期、改版前的取消不需要歷程', () => {
    expect(
      customerCancelOutcome({ category: 'rescheduled', disposition: 'transferred' }, 'error'),
    ).toEqual({
      kind: 'rescheduled',
      text: '已改期',
    })
    expect(
      customerCancelOutcome({ category: 'legacy', disposition: 'refunded' }, 'error').text,
    ).toBe('已取消')
    expect(customerCancelOutcome({ category: null, disposition: null }, 'error').text).toBe(
      '已取消',
    )
  })
  it('hasRefundFailed 只認兩個線索', () => {
    expect(
      hasRefundFailed([cancelled('returned'), { event: 'booking.created', detail: null }]),
    ).toBe(false)
    expect(hasRefundFailed([{ event: 'booking.refund_failed', detail: {} }])).toBe(true)
  })
})

describe('取消成功的提示（M4）', () => {
  it('退回 → 已取消預約，已退回 1 堂', () => {
    expect(cancelToastText({ kind: 'refunded', text: '已退回 1 堂' })).toBe(
      '已取消預約，已退回 1 堂',
    )
  })
  it('退不了 → 寫清楚要聯絡教練', () => {
    expect(cancelToastText({ kind: 'refund_failed', text: REFUND_FAILED_TEXT })).toBe(
      '已取消預約。這堂課的堂數沒有退回，請聯絡教練。',
    )
  })
  it('不確定、或沒有結果 → 只寫已取消預約（「不退回」那一句拿掉）', () => {
    expect(cancelToastText({ kind: 'unknown', text: '' })).toBe('已取消預約')
    expect(cancelToastText({ kind: 'forfeited', text: '不退回' })).toBe('已取消預約')
    expect(cancelToastText(undefined)).toBe('已取消預約')
  })
  it('不含禁用詞與「退還」', () => {
    const texts = [
      REFUND_FAILED_TEXT,
      cancelToastText({ kind: 'makeup', text: '已改發補堂 1 堂' }),
    ].join()
    for (const term of [...FORBIDDEN_TERMS, '退還']) expect(texts).not.toContain(term)
  })
})

describe('cancelRecordClassText（明細頁取消紀錄「堂數」那一列）', () => {
  const makeupIssued = {
    event: 'purchase.makeup_issued',
    detail: { expires_at: '2027-01-10T04:00:00Z' },
  }
  const makeupCancel = cancelled('makeup')

  it('改發補堂、有到期日 → 已改發補堂 1 堂，請在 〈日期〉 前使用（台灣日期）', () => {
    const events = [makeupCancel, makeupIssued]
    const r = customerCancelOutcome(
      { category: 'coach_cancelled', disposition: 'refunded' },
      events,
    )
    expect(cancelRecordClassText(r, events)).toBe('已改發補堂 1 堂，請在 2027/01/10 前使用')
  })

  it('改發補堂、查不到到期日或歷程讀不到 → 只寫已改發補堂 1 堂', () => {
    const r = customerCancelOutcome({ category: 'leave', disposition: 'refunded' }, [makeupCancel])
    expect(cancelRecordClassText(r, [makeupCancel])).toBe('已改發補堂 1 堂')
    expect(
      cancelRecordClassText(r, [
        makeupCancel,
        { event: 'purchase.makeup_issued', detail: { expires_at: 'x' } },
      ]),
    ).toBe('已改發補堂 1 堂')
    expect(cancelRecordClassText(r, 'error')).toBe('已改發補堂 1 堂')
  })

  it('不是補堂（一般退回、不退回、退不回去、讀不到）→ null，照原本的寫法', () => {
    const refunded = customerCancelOutcome({ category: 'customer', disposition: 'refunded' }, [])
    const forfeited = customerCancelOutcome(
      { category: 'late_cancel', disposition: 'forfeited' },
      [],
    )
    const failed = customerCancelOutcome({ category: 'customer', disposition: 'forfeited' }, [
      { event: 'booking.refund_failed', detail: null },
    ])
    const unknown = customerCancelOutcome(
      { category: 'customer', disposition: 'refunded' },
      'error',
    )
    for (const r of [refunded, forfeited, failed, unknown])
      expect(cancelRecordClassText(r, [])).toBeNull()
    expect(failed.text).toBe(REFUND_FAILED_TEXT)
  })

  it('makeupExpiresAt：只看 purchase.makeup_issued 的到期日', () => {
    expect(makeupExpiresAt([makeupIssued])).toBe('2027-01-10T04:00:00Z')
    expect(makeupExpiresAt([makeupCancel])).toBeNull()
    expect(makeupExpiresAt([{ event: 'purchase.makeup_issued', detail: null }])).toBeNull()
  })

  it('不含禁用詞、「退還」、「已退回」', () => {
    const r = customerCancelOutcome({ category: 'customer', disposition: 'refunded' }, [
      makeupCancel,
    ])
    const text = cancelRecordClassText(r, [makeupCancel, makeupIssued]) ?? ''
    for (const term of [...FORBIDDEN_TERMS, '退還', '已退回']) expect(text).not.toContain(term)
  })
})
