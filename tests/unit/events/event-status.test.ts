import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  effectiveSignupStatus,
  estimateHoldDeadline,
  eventDisplayState,
  isInNoRefundWindow,
  isPurgeWarningDue,
  isWaitlistNotPromoted,
  noRefundDeadline,
  purgeDate,
  seatsLeft,
  signupCloseAt,
  signupCode,
  signupOccupiesSeat,
  type EventTimeFields,
} from '@/lib/events/event-status'
import type { SignupStatus } from '@/lib/events/event-terms'
import { refundRuleSentence } from '@/lib/events/refund-text'

const DAY = 24 * 3600 * 1000
const at = (iso: string) => new Date(iso)
const plus = (iso: string, ms: number) => new Date(new Date(iso).getTime() + ms)

const HOLD = '2026-12-10T02:00:00.000Z'

describe('isWaitlistNotPromoted：活動開始後還在候補＝未遞補（規格 §5.5）', () => {
  const START = '2026-12-20T02:00:00.000Z'
  const waitlisted = { status: 'waitlisted' as const }

  it('開始前 1 毫秒：還不算', () => {
    expect(isWaitlistNotPromoted(waitlisted, START, plus(START, -1))).toBe(false)
  })

  it('開始時間剛好等於現在：算已經開始', () => {
    expect(isWaitlistNotPromoted(waitlisted, START, at(START))).toBe(true)
  })

  it('開始後 1 毫秒：算', () => {
    expect(isWaitlistNotPromoted(waitlisted, START, plus(START, 1))).toBe(true)
  })

  it('開始時間也可以傳 Date', () => {
    expect(isWaitlistNotPromoted(waitlisted, at(START), at(START))).toBe(true)
  })

  it.each<SignupStatus>([
    'awaiting_transfer',
    'transfer_reported',
    'registered',
    'paid',
    'expired',
    'cancelled',
  ])('不是候補（%s）一律不算', (status) => {
    expect(isWaitlistNotPromoted({ status }, START, plus(START, DAY))).toBe(false)
  })
})

describe('estimateHoldDeadline：保留期限預告（規則同資料庫 event_hold_deadline）', () => {
  // 原本在 tests/unit/events-roster/roster-model.test.ts，函式搬進共用基礎後案例照舊搬過來
  const NOW = new Date('2026-12-10T04:00:00.000Z')
  const H = 3_600_000

  it('保留期限預告：活動還沒開始取較早的；已開始改成現在＋時數（同 event_hold_deadline）', () => {
    const farStart = new Date(NOW.getTime() + 100 * 3_600_000).toISOString()
    expect(estimateHoldDeadline(farStart, 24, NOW).getTime()).toBe(NOW.getTime() + 24 * 3_600_000)
    const nearStart = new Date(NOW.getTime() + 2 * 3_600_000).toISOString()
    expect(estimateHoldDeadline(nearStart, 24, NOW).toISOString()).toBe(nearStart)
    const started = new Date(NOW.getTime() - 3_600_000).toISOString()
    expect(estimateHoldDeadline(started, 6, NOW).getTime()).toBe(NOW.getTime() + 6 * 3_600_000)
  })

  it('開始時間剛好等於現在：算已開始（p_start_at <= now()）→ 現在＋保留時數', () => {
    expect(estimateHoldDeadline(NOW.toISOString(), 24, NOW).getTime()).toBe(NOW.getTime() + 24 * H)
  })

  it('開始時間在現在之後 1 毫秒：還沒開始 → 取較早的（就是開始時間）', () => {
    const start = new Date(NOW.getTime() + 1)
    expect(estimateHoldDeadline(start, 24, NOW).getTime()).toBe(start.getTime())
  })

  it('開始時間在現在之前 1 毫秒：已開始 → 現在＋保留時數', () => {
    const start = new Date(NOW.getTime() - 1)
    expect(estimateHoldDeadline(start, 2, NOW).getTime()).toBe(NOW.getTime() + 2 * H)
  })

  it('現在＋保留時數剛好等於開始時間：兩者相同', () => {
    const start = new Date(NOW.getTime() + 24 * H)
    expect(estimateHoldDeadline(start, 24, NOW).getTime()).toBe(start.getTime())
  })

  it('現在＋保留時數比開始時間早 1 毫秒：取現在＋保留時數', () => {
    const start = new Date(NOW.getTime() + 24 * H + 1)
    expect(estimateHoldDeadline(start, 24, NOW).getTime()).toBe(NOW.getTime() + 24 * H)
  })

  it('無法辨識的開始時間丟 RangeError（與這個檔其他函式一致）', () => {
    expect(() => estimateHoldDeadline('not-a-date', 24, NOW)).toThrow(RangeError)
  })
})

describe('effectiveSignupStatus／signupOccupiesSeat（保留期限的臨界值）', () => {
  const awaiting = { status: 'awaiting_transfer' as const, hold_expires_at: HOLD }

  it('期限前 1 毫秒：仍是待付款、佔名額', () => {
    const now = plus(HOLD, -1)
    expect(effectiveSignupStatus(awaiting, now)).toBe('awaiting_transfer')
    expect(signupOccupiesSeat(awaiting, now)).toBe(true)
  })

  it('期限剛好等於現在：已過期、不佔名額', () => {
    const now = at(HOLD)
    expect(effectiveSignupStatus(awaiting, now)).toBe('expired')
    expect(signupOccupiesSeat(awaiting, now)).toBe(false)
  })

  it('期限後 1 毫秒：已過期、不佔名額', () => {
    const now = plus(HOLD, 1)
    expect(effectiveSignupStatus(awaiting, now)).toBe('expired')
    expect(signupOccupiesSeat(awaiting, now)).toBe(false)
  })

  it.each<[SignupStatus, boolean]>([
    ['registered', true],
    ['transfer_reported', true],
    ['paid', true],
    ['waitlisted', false],
    ['expired', false],
    ['cancelled', false],
  ])('%s 佔名額＝%s，顯示狀態不變', (status, occupies) => {
    const s = { status, hold_expires_at: HOLD }
    const now = plus(HOLD, DAY)
    expect(signupOccupiesSeat(s, now)).toBe(occupies)
    expect(effectiveSignupStatus(s, now)).toBe(status)
  })

  it('待付款但沒有期限（資料不該如此）：不佔名額、不改成逾期', () => {
    const s = { status: 'awaiting_transfer' as const, hold_expires_at: null }
    expect(signupOccupiesSeat(s, at(HOLD))).toBe(false)
    expect(effectiveSignupStatus(s, at(HOLD))).toBe('awaiting_transfer')
  })
})

describe('eventDisplayState', () => {
  const START = '2026-12-20T02:00:00.000Z'
  const END = '2026-12-20T04:00:00.000Z'
  const base: EventTimeFields = {
    status: 'open',
    start_at: START,
    end_at: END,
    signup_close_at: null,
    capacity: 10,
    waitlist_enabled: true,
  }
  const before = at('2026-12-01T00:00:00.000Z')
  const state = (
    event: EventTimeFields | null,
    opts: { seatsTaken?: number; waitlistCount?: number; now?: Date } = {},
  ) =>
    eventDisplayState({
      event,
      seatsTaken: opts.seatsTaken ?? 0,
      waitlistCount: opts.waitlistCount ?? 0,
      now: opts.now ?? before,
    })

  it('沒有這場、草稿 → not_found', () => {
    expect(state(null)).toBe('not_found')
    expect(state({ ...base, status: 'draft' })).toBe('not_found')
  })

  it('已取消 → cancelled（就算已結束也一樣）', () => {
    expect(state({ ...base, status: 'cancelled' })).toBe('cancelled')
    expect(state({ ...base, status: 'cancelled' }, { now: plus(END, DAY) })).toBe('cancelled')
  })

  it('結束時間的臨界值：差 1 毫秒還沒結束、剛好等於算已結束', () => {
    // 已過報名截止（開始時間），所以還沒結束時是 signup_closed
    expect(state(base, { now: plus(END, -1) })).toBe('signup_closed')
    expect(state(base, { now: at(END) })).toBe('ended')
    expect(state({ ...base, status: 'closed' }, { now: at(END) })).toBe('ended')
  })

  it('停止報名 → closed', () => {
    expect(state({ ...base, status: 'closed' })).toBe('closed')
  })

  it('報名截止的臨界值（沒設截止＝開始時間）：剛好等於算已截止', () => {
    expect(state(base, { now: plus(START, -1) })).toBe('open')
    expect(state(base, { now: at(START) })).toBe('signup_closed')
  })

  it('有設報名截止時用截止時間', () => {
    const close = '2026-12-18T10:00:00.000Z'
    const e = { ...base, signup_close_at: close }
    expect(state(e, { now: plus(close, -1) })).toBe('open')
    expect(state(e, { now: at(close) })).toBe('signup_closed')
  })

  it('已佔名額剛好等於上限 → 額滿；少 1 → 開放', () => {
    expect(state(base, { seatsTaken: 9 })).toBe('open')
    expect(state(base, { seatsTaken: 10 })).toBe('full_waitlist')
    expect(state({ ...base, waitlist_enabled: false }, { seatsTaken: 10 })).toBe('full')
  })

  it('還有名額但已經有人候補 → 額滿（空位留給候補的人）', () => {
    expect(state(base, { seatsTaken: 3, waitlistCount: 1 })).toBe('full_waitlist')
    expect(state({ ...base, waitlist_enabled: false }, { seatsTaken: 3, waitlistCount: 1 })).toBe(
      'full',
    )
  })

  it('候補 49 筆還能排、50 筆就是額滿', () => {
    expect(state(base, { seatsTaken: 10, waitlistCount: 49 })).toBe('full_waitlist')
    expect(state(base, { seatsTaken: 10, waitlistCount: 50 })).toBe('full')
  })
})

describe('seatsLeft', () => {
  it('最小 0', () => {
    expect(seatsLeft(10, 3)).toBe(7)
    expect(seatsLeft(10, 10)).toBe(0)
    expect(seatsLeft(10, 12)).toBe(0)
  })
})

describe('signupCode', () => {
  it.each([
    ['B', 1, 'B01'],
    ['B', 7, 'B07'],
    ['B', 9, 'B09'],
    ['B', 10, 'B10'],
    ['B', 12, 'B12'],
    ['B', 123, 'B123'],
    ['AA', 5, 'AA05'],
  ])('%s + %i → %s', (prefix, no, expected) => {
    expect(signupCode(prefix, no)).toBe(expected)
  })
})

describe('signupCloseAt', () => {
  it('沒設就是開始時間；有設用截止時間', () => {
    expect(
      signupCloseAt({ start_at: '2026-12-20T02:00:00Z', signup_close_at: null }).toISOString(),
    ).toBe('2026-12-20T02:00:00.000Z')
    expect(
      signupCloseAt({
        start_at: '2026-12-20T02:00:00Z',
        signup_close_at: '2026-12-19T02:00:00Z',
      }).toISOString(),
    ).toBe('2026-12-19T02:00:00.000Z')
  })
})

describe('noRefundDeadline／isInNoRefundWindow', () => {
  const START = '2026-12-20T02:00:00.000Z' // 台灣 12/20（日）10:00

  it('開始前 3 天', () => {
    expect(noRefundDeadline(START, 3)?.toISOString()).toBe('2026-12-17T02:00:00.000Z')
  })

  it('0 天回 null', () => {
    expect(noRefundDeadline(START, 0)).toBeNull()
  })

  it('期限的臨界值：差 1 毫秒在期限外、剛好等於在期限內', () => {
    const e = { start_at: START, no_refund_days: 3 }
    expect(isInNoRefundWindow(e, plus('2026-12-17T02:00:00.000Z', -1))).toBe(false)
    expect(isInNoRefundWindow(e, at('2026-12-17T02:00:00.000Z'))).toBe(true)
    expect(isInNoRefundWindow(e, plus('2026-12-17T02:00:00.000Z', 1))).toBe(true)
  })

  it('0 天（報名後不退費）一律在期限內', () => {
    expect(
      isInNoRefundWindow({ start_at: START, no_refund_days: 0 }, at('2026-01-01T00:00:00Z')),
    ).toBe(true)
  })
})

describe('purgeDate／isPurgeWarningDue', () => {
  const ended = {
    status: 'open' as const,
    end_at: '2026-12-31T14:00:00.000Z',
    cancelled_at: null,
    signups_purged_at: null,
  }

  it('結束時間＋90 天（跨年）', () => {
    expect(purgeDate(ended).toISOString()).toBe('2027-03-31T14:00:00.000Z')
  })

  it('已取消的從取消時間算', () => {
    const cancelled = {
      ...ended,
      status: 'cancelled' as const,
      cancelled_at: '2026-11-30T00:00:00.000Z',
    }
    expect(purgeDate(cancelled).toISOString()).toBe('2027-02-28T00:00:00.000Z')
  })

  it('月底：1/31 結束 → 5/1', () => {
    expect(purgeDate({ ...ended, end_at: '2027-01-31T00:00:00.000Z' }).toISOString()).toBe(
      '2027-05-01T00:00:00.000Z',
    )
  })

  it('刪除前 14 天起提醒：差 1 毫秒不提醒、剛好 14 天提醒', () => {
    const warnFrom = purgeDate(ended).getTime() - 14 * DAY
    expect(isPurgeWarningDue(ended, new Date(warnFrom - 1))).toBe(false)
    expect(isPurgeWarningDue(ended, new Date(warnFrom))).toBe(true)
  })

  it('已經刪除、草稿不提醒', () => {
    const late = plus(ended.end_at, 100 * DAY)
    expect(isPurgeWarningDue({ ...ended, signups_purged_at: '2027-04-01T00:00:00Z' }, late)).toBe(
      false,
    )
    expect(isPurgeWarningDue({ ...ended, status: 'draft' }, late)).toBe(false)
  })
})

describe.each(['Asia/Taipei', 'UTC', 'America/Los_Angeles'])(
  'refundRuleSentence（執行環境時區 %s）',
  (tz) => {
    const ORIGINAL_TZ = process.env.TZ
    beforeAll(() => {
      process.env.TZ = tz
    })
    afterAll(() => {
      if (ORIGINAL_TZ === undefined) delete process.env.TZ
      else process.env.TZ = ORIGINAL_TZ
    })

    it('確實切到這個時區', () => {
      const offset = new Date('2026-12-02T04:00:00Z').getTimezoneOffset()
      expect(offset).toBe(tz === 'Asia/Taipei' ? -480 : tz === 'UTC' ? 0 : 480)
    })

    it('日期時間一律用台灣時間', () => {
      // 台灣 12/20（日）10:00 開始，3 天前＝12/17（四）10:00
      expect(refundRuleSentence('2026-12-20T02:00:00.000Z', 3)).toBe(
        '1. 活動開始前 3 天內（12/17（四）10:00 之後）取消，恕不退費。',
      )
      // 台灣 1/2（六）07:30 開始（UTC 還在 1/1），3 天前跨年＝12/30（三）07:30
      expect(refundRuleSentence('2027-01-01T23:30:00.000Z', 3)).toBe(
        '1. 活動開始前 3 天內（12/30（三）07:30 之後）取消，恕不退費。',
      )
    })
  },
)

describe('tenantEventStatusLabel（教練端標題旁的活動狀態）', () => {
  const END = '2026-12-20T04:00:00Z'
  const end = new Date(END)
  const before = new Date(end.getTime() - 1)

  it('開放報名、停止報名：結束前照資料庫的狀態顯示', async () => {
    const { tenantEventStatusLabel } = await import('@/lib/events/event-status')
    expect(tenantEventStatusLabel({ status: 'open', end_at: END }, before)).toBe('開放報名')
    expect(tenantEventStatusLabel({ status: 'closed', end_at: END }, before)).toBe('停止報名')
  })

  it('過了結束時間顯示「已結束」；剛好等於結束時間也算', async () => {
    const { tenantEventStatusLabel } = await import('@/lib/events/event-status')
    expect(tenantEventStatusLabel({ status: 'open', end_at: END }, end)).toBe('已結束')
    expect(tenantEventStatusLabel({ status: 'closed', end_at: END }, end)).toBe('已結束')
    expect(
      tenantEventStatusLabel({ status: 'open', end_at: END }, new Date(end.getTime() + 86_400_000)),
    ).toBe('已結束')
  })

  it('草稿與已取消不受結束時間影響', async () => {
    const { tenantEventStatusLabel } = await import('@/lib/events/event-status')
    expect(tenantEventStatusLabel({ status: 'draft', end_at: END }, end)).toBe('草稿')
    expect(tenantEventStatusLabel({ status: 'cancelled', end_at: END }, end)).toBe('已取消')
  })
})
