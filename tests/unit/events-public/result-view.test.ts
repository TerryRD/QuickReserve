// 報名結果頁（E6）各版本：要不要顯示收款帳號、末 5 碼欄位、取消鈕。
import { describe, expect, it } from 'vitest'
import {
  expiredSeatState,
  needsExpiredSeatCheck,
  resultView,
} from '@/app/[tenantSlug]/events/_lib/result-view'
import { parseSignupResult, type SignupResult } from '@/app/[tenantSlug]/events/_lib/signup-result'

const NOW = new Date('2026-12-10T00:00:00Z')
const BANK = {
  bank_name: '台灣銀行',
  bank_code: '004',
  account_number: '012345675678',
  account_name: '王小明',
}

function make(
  signup: Partial<SignupResult['signup']> = {},
  event: Partial<SignupResult['event']> = {},
  extra: Partial<Pick<SignupResult, 'bank' | 'bank_missing'>> = {},
): SignupResult {
  return {
    signup: {
      id: 's1',
      signup_code: 'B07',
      name: '張小安',
      phone: '0912345678',
      headcount: 1,
      status: 'awaiting_transfer',
      payment_method: 'transfer',
      amount: 500,
      transfer_last5: null,
      hold_expires_at: '2026-12-11T00:00:00Z',
      paid_at: null,
      cancelled_at: null,
      cancelled_by: null,
      cancel_reason: null,
      refund_state: null,
      refund_marked_at: null,
      created_at: '2026-12-09T00:00:00Z',
      waitlist_position: null,
      ...signup,
    },
    event: {
      id: 'e1',
      tenant_id: 't1',
      code: 'abc123',
      title: '新春桌球體驗營',
      description: '',
      location: '',
      start_at: '2026-12-20T02:00:00Z',
      end_at: '2026-12-20T04:00:00Z',
      time_changed_at: null,
      status: 'open',
      cancel_reason: null,
      fee: 500,
      payment_method: 'transfer',
      no_refund_days: 3,
      refund_note: '',
      ...event,
    },
    bank: extra.bank === undefined ? BANK : extra.bank,
    bank_missing: extra.bank_missing ?? false,
  }
}

describe('resultView', () => {
  it('轉帳待付款：帳號、保留期限、末 5 碼（第一次）、取消鈕', () => {
    const v = resultView(make(), NOW)
    expect(v).toMatchObject({
      headline: 'awaiting_transfer',
      showBank: true,
      showHoldDeadline: true,
      last5Mode: 'first',
      showCancelButton: true,
      showContactToCancel: false,
    })
  })

  it('保留期限剛好等於現在 → 逾期釋出：還有名額時仍可補填末 5 碼，沒有取消鈕', () => {
    const v = resultView(make({ hold_expires_at: NOW.toISOString() }), NOW, 'available')
    expect(v).toMatchObject({
      status: 'expired',
      headline: 'expired',
      last5Mode: 'first',
      showHoldDeadline: false,
      showCancelButton: false,
    })
  })

  it('待核對：可以改末 5 碼，不顯示帳號，不給取消鈕而是「要取消請聯絡教練」', () => {
    const v = resultView(make({ status: 'transfer_reported', transfer_last5: '12345' }), NOW)
    expect(v).toMatchObject({
      headline: 'transfer_reported',
      showBank: false,
      last5Mode: 'edit',
      showCancelButton: false,
      showContactToCancel: true,
    })
  })

  it('已收款：沒有帳號、沒有末 5 碼、沒有取消鈕，「要取消請聯絡教練」', () => {
    const v = resultView(make({ status: 'paid' }), NOW)
    expect(v).toMatchObject({
      headline: 'paid',
      showBank: false,
      last5Mode: null,
      showCancelButton: false,
      showContactToCancel: true,
    })
  })

  it('現場付款：當天要帶的金額＋可以取消；免費：可以取消', () => {
    const onsite = resultView(
      make(
        { status: 'registered', payment_method: 'onsite', hold_expires_at: null },
        { payment_method: 'onsite' },
        { bank: null },
      ),
      NOW,
    )
    expect(onsite).toMatchObject({ headline: 'onsite', showOnsiteAmount: true, showBank: false })
    expect(onsite.showCancelButton).toBe(true)
    const free = resultView(
      make(
        { status: 'registered', payment_method: 'free', hold_expires_at: null, amount: 0 },
        { payment_method: 'free', fee: 0 },
        { bank: null },
      ),
      NOW,
    )
    expect(free).toMatchObject({
      headline: 'free',
      showOnsiteAmount: false,
      showCancelButton: true,
    })
    expect(free.last5Mode).toBeNull()
  })

  it('候補：不顯示收款帳號（就算資料有帶也不顯示）、不用付款、可以取消候補', () => {
    const v = resultView(make({ status: 'waitlisted', hold_expires_at: null }), NOW)
    expect(v).toMatchObject({
      headline: 'waitlisted',
      showBank: false,
      last5Mode: null,
      showCancelButton: true,
    })
  })

  it('活動開始後還在候補 → 未遞補，沒有取消鈕', () => {
    const v = resultView(
      make(
        { status: 'waitlisted', hold_expires_at: null },
        { start_at: '2026-12-09T00:00:00Z', end_at: '2026-12-09T02:00:00Z' },
      ),
      NOW,
    )
    expect(v.headline).toBe('waitlist_not_promoted')
    expect(v.showCancelButton).toBe(false)
  })

  it('bank 是 null：不顯示帳號；該給而沒設定 →「教練尚未提供收款帳號」', () => {
    const missing = resultView(make({}, {}, { bank: null, bank_missing: true }), NOW)
    expect(missing).toMatchObject({ showBank: false, showBankMissing: true, last5Mode: 'first' })
    const none = resultView(make({}, {}, { bank: null, bank_missing: false }), NOW)
    expect(none).toMatchObject({ showBank: false, showBankMissing: false })
  })

  it('已取消：退款紀錄的報名者用語；教練取消時顯示原因；沒付過錢只顯示已取消', () => {
    const pending = resultView(
      make({
        status: 'cancelled',
        cancelled_by: 'tenant',
        cancel_reason: '臨時要出差',
        refund_state: 'pending',
      }),
      NOW,
    )
    expect(pending).toMatchObject({
      headline: 'cancelled',
      cancelledLine: '已取消，退費請等教練處理',
      coachCancelReason: '臨時要出差',
      showBank: false,
      last5Mode: null,
      showCancelButton: false,
      showContactToCancel: false,
    })
    expect(
      resultView(make({ status: 'cancelled', refund_state: 'refunded' }), NOW).cancelledLine,
    ).toBe('已取消，教練已退款')
    expect(
      resultView(make({ status: 'cancelled', refund_state: 'not_refunded' }), NOW).cancelledLine,
    ).toBe('已取消，依說明不退費')
    const self = resultView(make({ status: 'cancelled', cancelled_by: 'self' }), NOW)
    expect(self.cancelledLine).toBe('已取消')
    expect(self.coachCancelReason).toBeNull()
  })

  it('已退款、不退款帶登記日期（台灣時間）；沒有登記時間就不帶括號；待處理退款不帶日期', () => {
    // 2026-12-17T17:30Z＝台灣 12/18 01:30
    const at = '2026-12-17T17:30:00Z'
    expect(
      resultView(make({ status: 'cancelled', refund_state: 'refunded', refund_marked_at: at }), NOW)
        .cancelledLine,
    ).toBe('已取消，教練已退款（12/18）')
    expect(
      resultView(
        make({ status: 'cancelled', refund_state: 'not_refunded', refund_marked_at: at }),
        NOW,
      ).cancelledLine,
    ).toBe('已取消，依說明不退費（12/18）')
    expect(
      resultView(
        make({ status: 'cancelled', refund_state: 'refunded', refund_marked_at: null }),
        NOW,
      ).cancelledLine,
    ).toBe('已取消，教練已退款')
    expect(
      resultView(make({ status: 'cancelled', refund_state: 'pending', refund_marked_at: at }), NOW)
        .cancelledLine,
    ).toBe('已取消，退費請等教練處理')
  })

  it('收款帳號只在待付款、逾期釋出顯示；其他狀態資料庫回 null、bank_missing 是 false', () => {
    for (const status of ['transfer_reported', 'paid', 'waitlisted', 'cancelled'] as const) {
      const v = resultView(make({ status }, {}, { bank: null, bank_missing: false }), NOW)
      expect(v.showBank, status).toBe(false)
      expect(v.showBankMissing, status).toBe(false)
    }
    expect(resultView(make({ status: 'expired' }), NOW, 'available').showBank).toBe(true)
    expect(
      resultView(
        make({ status: 'expired' }, {}, { bank: null, bank_missing: true }),
        NOW,
        'available',
      ).showBankMissing,
    ).toBe(true)
  })

  it('活動已取消：沒有帳號、末 5 碼、取消鈕', () => {
    const v = resultView(
      make({ status: 'awaiting_transfer' }, { status: 'cancelled', cancel_reason: '場地整修' }),
      NOW,
    )
    expect(v).toMatchObject({
      eventCancelled: true,
      showBank: false,
      last5Mode: null,
      showCancelButton: false,
      timeChanged: false,
    })
  })

  it('活動時間已更改', () => {
    expect(resultView(make({}, { time_changed_at: '2026-12-05T00:00:00Z' }), NOW).timeChanged).toBe(
      true,
    )
  })
})

// E1：資料庫要等填了末 5 碼才檢查名額；畫面先查，額滿或查不到時不請報名者轉帳
describe('逾期釋出：先看名額再請人轉帳', () => {
  const expired = (extra: Parameters<typeof make>[2] = {}) => make({ status: 'expired' }, {}, extra)

  it('還有名額：顯示收款帳號與末 5 碼欄位', () => {
    expect(resultView(expired(), NOW, 'available')).toMatchObject({
      headline: 'expired',
      expiredSeats: 'available',
      showBank: true,
      last5Mode: 'first',
      showCancelButton: false,
    })
  })

  it('已額滿：不顯示收款帳號、末 5 碼欄位，也不顯示「教練尚未提供收款帳號」', () => {
    expect(resultView(expired(), NOW, 'full')).toMatchObject({
      expiredSeats: 'full',
      showBank: false,
      showBankMissing: false,
      last5Mode: null,
    })
    expect(
      resultView(expired({ bank: null, bank_missing: true }), NOW, 'full').showBankMissing,
    ).toBe(false)
  })

  it('查不到名額，或沒傳名額狀態：一律當成不能轉帳（擋住）', () => {
    for (const v of [resultView(expired(), NOW, 'unknown'), resultView(expired(), NOW)]) {
      expect(v).toMatchObject({ expiredSeats: 'unknown', showBank: false, last5Mode: null })
    }
  })

  it('待付款期限內不受名額狀態影響（還在保留，照常顯示帳號）', () => {
    expect(resultView(make(), NOW, 'full')).toMatchObject({
      status: 'awaiting_transfer',
      expiredSeats: null,
      showBank: true,
      last5Mode: 'first',
    })
  })

  it('其他狀態與活動已取消：expiredSeats 是 null', () => {
    expect(resultView(make({ status: 'paid' }, {}, { bank: null }), NOW, 'full').expiredSeats).toBe(
      null,
    )
    expect(
      resultView(make({ status: 'expired' }, { status: 'cancelled' }), NOW, 'available'),
    ).toMatchObject({ expiredSeats: null, showBank: false, last5Mode: null })
  })

  it('needsExpiredSeatCheck：只有轉帳、逾期釋出（含期限已到的待付款）、活動沒取消才要查', () => {
    expect(needsExpiredSeatCheck(make({ status: 'expired' }), NOW)).toBe(true)
    expect(needsExpiredSeatCheck(make({ hold_expires_at: NOW.toISOString() }), NOW)).toBe(true)
    expect(needsExpiredSeatCheck(make(), NOW)).toBe(false)
    expect(needsExpiredSeatCheck(make({ status: 'transfer_reported' }), NOW)).toBe(false)
    expect(needsExpiredSeatCheck(make({ status: 'expired' }, { status: 'cancelled' }), NOW)).toBe(
      false,
    )
    expect(needsExpiredSeatCheck(make({ status: 'expired', payment_method: 'onsite' }), NOW)).toBe(
      false,
    )
  })

  it('expiredSeatState：已佔＋這筆人數 ≤ 上限才算還有名額（邊界：剛好等於上限）', () => {
    expect(expiredSeatState(10, 8, 2)).toBe('available')
    expect(expiredSeatState(10, 9, 2)).toBe('full')
    expect(expiredSeatState(10, 9, 1)).toBe('available')
    expect(expiredSeatState(10, 10, 1)).toBe('full')
  })
})

describe('parseSignupResult', () => {
  it('合法的 JSON → 型別明確的資料；形狀不對 → null（當成讀取失敗）', () => {
    const raw = JSON.parse(JSON.stringify({ ...make(), questions: [] }))
    raw.signup.amount = '500.00' // numeric 欄位可能以字串回來
    raw.event.fee = '500.00'
    const parsed = parseSignupResult(raw)
    expect(parsed?.signup.amount).toBe(500)
    expect(parsed?.event.fee).toBe(500)
    expect(parsed?.bank).toEqual(BANK)
    expect(parseSignupResult(null)).toBeNull()
    expect(parseSignupResult({ signup: {}, event: {} })).toBeNull()
    expect(parseSignupResult({ ...raw, signup: { ...raw.signup, status: 'weird' } })).toBeNull()
  })
})
