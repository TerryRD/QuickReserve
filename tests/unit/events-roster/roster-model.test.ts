import { describe, expect, it } from 'vitest'
import {
  NOT_PROMOTED_LABEL,
  estimateHoldDeadline,
  filterSignups,
  formatNtd,
  formatPhone,
  parsePurgeSummary,
  parseRosterFilter,
  parseRosterView,
  phoneListText,
  refundWindowHint,
  rosterStats,
  signupStatusText,
  sortActiveForCards,
  sortSignups,
  toRosterSignups,
} from '@/app/(tenant)/events/[eventId]/_components/roster-model'
import { NOW, rosterSignup, signupDbRow } from './fixtures'

const PAST = new Date(NOW.getTime() - 60_000).toISOString()
const FUTURE = new Date(NOW.getTime() + 3_600_000).toISOString()

describe('rosterStats：上方統計', () => {
  const list = [
    // 佔名額：已收款 2 人、待核對 1 人、待付款（期限內）3 人、現場付款未收 1 人
    rosterSignup({ id: 'a', status: 'paid', headcount: 2, amount: 1000 }),
    rosterSignup({ id: 'b', status: 'transfer_reported', headcount: 1 }),
    rosterSignup({ id: 'c', status: 'awaiting_transfer', holdExpiresAt: FUTURE, headcount: 3 }),
    rosterSignup({ id: 'd', status: 'registered', paymentMethod: 'onsite', headcount: 1 }),
    // 不佔名額：待付款但期限已過、逾期釋出、候補、已取消
    rosterSignup({
      id: 'e',
      status: 'awaiting_transfer',
      effectiveStatus: 'expired',
      holdExpiresAt: PAST,
      headcount: 4,
    }),
    rosterSignup({ id: 'f', status: 'expired', headcount: 2 }),
    rosterSignup({ id: 'g', status: 'waitlisted', headcount: 2, amount: 1000 }),
    rosterSignup({ id: 'h', status: 'waitlisted', headcount: 1 }),
    rosterSignup({ id: 'i', status: 'cancelled', refundState: 'pending', amount: 700 }),
    rosterSignup({ id: 'j', status: 'cancelled', refundState: 'refunded' }),
    rosterSignup({ id: 'k', status: 'cancelled', refundState: null }),
  ]
  const stats = rosterStats(list, 12, NOW)

  it('已佔名額是「人數」加總，只算佔名額的（含保留期限內的待付款）', () => {
    expect(stats.seatsTaken).toBe(2 + 1 + 3 + 1)
    expect(stats.capacity).toBe(12)
    expect(stats.seatsLeft).toBe(5)
  })

  it('已收款筆數與金額只算目前是已收款的', () => {
    expect(stats.paidCount).toBe(1)
    expect(stats.paidAmount).toBe(1000)
  })

  it('待核對、待付款（保留中，不含期限已過的）、候補、待處理退款', () => {
    expect(stats.toVerifyCount).toBe(1)
    expect(stats.awaitingCount).toBe(1)
    expect(stats.waitlistCount).toBe(2)
    expect(stats.refundPendingCount).toBe(1)
  })

  it('各區筆數：正式報名含逾期釋出', () => {
    expect(stats.groupCounts).toEqual({ all: 11, active: 6, waitlist: 2, cancelled: 3 })
  })

  it('保留期限剛好等於現在：不佔名額', () => {
    const s = rosterStats(
      [
        rosterSignup({
          status: 'awaiting_transfer',
          holdExpiresAt: NOW.toISOString(),
          headcount: 2,
        }),
      ],
      10,
      NOW,
    )
    expect(s.seatsTaken).toBe(0)
  })

  it('沒有報名：全部是 0，剩餘名額＝上限', () => {
    const s = rosterStats([], 10, NOW)
    expect(s).toMatchObject({ seatsTaken: 0, seatsLeft: 10, paidAmount: 0, waitlistCount: 0 })
  })

  it('超過上限（強制轉正後）時剩餘名額最小 0', () => {
    const s = rosterStats([rosterSignup({ status: 'paid', headcount: 13 })], 12, NOW)
    expect(s.seatsLeft).toBe(0)
  })
})

describe('toRosterSignups：挑欄位', () => {
  const members = new Map([['user-wang', '王教練']])

  it('報名編號、候補順位（照編號）、逾期的待付款顯示逾期釋出、教練名稱', () => {
    const list = toRosterSignups(
      [
        signupDbRow({ id: '1', signup_no: 3, status: 'waitlisted' }),
        signupDbRow({ id: '2', signup_no: 12, status: 'waitlisted' }),
        signupDbRow({
          id: '3',
          signup_no: 7,
          status: 'awaiting_transfer',
          payment_method: 'transfer',
          hold_expires_at: PAST,
        }),
        signupDbRow({
          id: '4',
          signup_no: 1,
          status: 'paid',
          status_before_paid: 'transfer_reported',
          payment_method: 'transfer',
          paid_by: 'user-wang',
          refund_marked_by: 'user-gone',
        }),
      ],
      { signupPrefix: 'B', memberNameByUserId: members, now: NOW },
    )
    expect(list.map((s) => s.code)).toEqual(['B03', 'B12', 'B07', 'B01'])
    expect(list.map((s) => s.waitlistPosition)).toEqual([1, 2, null, null])
    expect(list[2]!.status).toBe('awaiting_transfer')
    expect(list[2]!.effectiveStatus).toBe('expired')
    expect(list[3]!.paidByName).toBe('王教練')
    expect(list[3]!.refundMarkedByName).toBeNull()
    expect(list[3]!.statusBeforePaid).toBe('transfer_reported')
  })

  it('誰轉成正式報名、哪位教練取消：換成名稱；查不到（帳號已刪除、不是在職成員）或空的是 null', () => {
    const list = toRosterSignups(
      [
        signupDbRow({ id: '1', signup_no: 1, promoted_at: PAST, promoted_by: 'user-wang' }),
        signupDbRow({ id: '2', signup_no: 2, promoted_at: PAST, promoted_by: 'user-gone' }),
        signupDbRow({
          id: '3',
          signup_no: 3,
          status: 'cancelled',
          cancelled_at: PAST,
          cancelled_by: 'tenant',
          cancelled_by_user_id: 'user-wang',
        }),
        signupDbRow({
          id: '4',
          signup_no: 4,
          status: 'cancelled',
          cancelled_at: PAST,
          cancelled_by: 'tenant',
          cancelled_by_user_id: 'user-gone',
        }),
        signupDbRow({
          id: '5',
          signup_no: 5,
          status: 'cancelled',
          cancelled_at: PAST,
          cancelled_by: 'self',
        }),
      ],
      { signupPrefix: 'B', memberNameByUserId: members, now: NOW },
    )
    expect(list.map((s) => s.promotedByName)).toEqual(['王教練', null, null, null, null])
    expect(list.map((s) => s.cancelledByName)).toEqual([null, null, '王教練', null, null])
    expect(list[4]!.cancelledBy).toBe('self')
  })

  it('不帶報名連結的隨機字串、來源雜湊、教練的使用者 id', () => {
    const row = {
      ...signupDbRow({
        paid_by: 'user-wang',
        promoted_by: 'user-wang',
        cancelled_by_user_id: 'user-wang',
        refund_marked_by: 'user-gone',
      }),
      access_token: 'deadbeefdeadbeefdeadbeefdeadbeef',
      source_hash: 'secret-hash',
    }
    const [s] = toRosterSignups([row], {
      signupPrefix: 'A',
      memberNameByUserId: members,
      now: NOW,
    })
    const json = JSON.stringify(s)
    expect(json).not.toContain('deadbeef')
    expect(json).not.toContain('secret-hash')
    expect(json).not.toContain('user-wang')
    expect(json).not.toContain('user-gone')
    expect(s!.promotedByName).toBe('王教練')
    expect(s!.cancelledByName).toBe('王教練')
    expect(Object.keys(s!)).not.toContain('access_token')
    expect(Object.keys(s!)).not.toContain('tenant_id')
  })

  it('不認得的狀態丟錯（呼叫端當成讀取失敗，不默默顯示成別的）', () => {
    expect(() =>
      toRosterSignups([signupDbRow({ status: 'weird' })], {
        signupPrefix: 'A',
        memberNameByUserId: members,
        now: NOW,
      }),
    ).toThrow(RangeError)
  })

  it('回答不是物件時當成沒有回答', () => {
    const [s] = toRosterSignups([signupDbRow({ answers: [] })], {
      signupPrefix: 'A',
      memberNameByUserId: members,
      now: NOW,
    })
    expect(s!.answers).toEqual({})
  })
})

describe('篩選與排序', () => {
  const list = [
    rosterSignup({ id: '1', signupNo: 1, code: 'B01', name: '王', status: 'paid' }),
    rosterSignup({ id: '2', signupNo: 2, code: 'B02', name: '李', status: 'waitlisted' }),
    rosterSignup({ id: '3', signupNo: 3, code: 'B03', name: '陳', status: 'cancelled' }),
    rosterSignup({ id: '4', signupNo: 4, code: 'B04', name: '林', status: 'expired' }),
    rosterSignup({ id: '5', signupNo: 5, code: 'B05', name: '張', status: 'transfer_reported' }),
  ]

  it('全部／正式報名（含逾期釋出）／候補／已取消', () => {
    expect(filterSignups(list, 'all').map((s) => s.id)).toEqual(['1', '2', '3', '4', '5'])
    expect(filterSignups(list, 'active').map((s) => s.id)).toEqual(['1', '4', '5'])
    expect(filterSignups(list, 'waitlist').map((s) => s.id)).toEqual(['2'])
    expect(filterSignups(list, 'cancelled').map((s) => s.id)).toEqual(['3'])
  })

  it('網址參數：不認得的值回預設', () => {
    expect(parseRosterFilter('waitlist')).toBe('waitlist')
    expect(parseRosterFilter('nope')).toBe('all')
    expect(parseRosterFilter(['active'])).toBe('all')
    expect(parseRosterFilter(undefined)).toBe('all')
    expect(parseRosterView('table')).toBe('table')
    expect(parseRosterView('x')).toBe('cards')
  })

  it('卡片的正式報名區：待核對排最上面，其餘照編號', () => {
    expect(sortActiveForCards(filterSignups(list, 'active')).map((s) => s.id)).toEqual([
      '5',
      '1',
      '4',
    ])
  })

  it('表格排序：編號、人數、狀態、報名時間，正反向', () => {
    expect(sortSignups(list, 'code', 'desc').map((s) => s.id)).toEqual(['5', '4', '3', '2', '1'])
    const byHead = sortSignups(
      [
        rosterSignup({ id: 'x', signupNo: 1, headcount: 3 }),
        rosterSignup({ id: 'y', signupNo: 2, headcount: 1 }),
      ],
      'headcount',
      'asc',
    )
    expect(byHead.map((s) => s.id)).toEqual(['y', 'x'])
    expect(sortSignups(list, 'status', 'asc').map((s) => s.id)).toEqual(['5', '1', '4', '2', '3'])
    const byTime = sortSignups(
      [
        rosterSignup({ id: 'late', signupNo: 1, createdAt: '2026-12-01T00:00:00Z' }),
        rosterSignup({ id: 'early', signupNo: 2, createdAt: '2026-11-01T00:00:00Z' }),
      ],
      'createdAt',
      'asc',
    )
    expect(byTime.map((s) => s.id)).toEqual(['early', 'late'])
  })

  it('姓名排序用中文排序規則，不改變原陣列', () => {
    const copy = [...list]
    const sorted = sortSignups(list, 'name', 'asc')
    expect(sorted).toHaveLength(5)
    expect(list).toEqual(copy)
  })
})

describe('顯示用', () => {
  it('狀態文字經 effectiveSignupStatus 與 signupStatusLabelTenant', () => {
    const start = '2026-12-20T02:00:00.000Z'
    expect(
      signupStatusText(
        rosterSignup({ status: 'awaiting_transfer', effectiveStatus: 'expired' }),
        start,
        NOW,
      ),
    ).toBe('逾期釋出')
    expect(
      signupStatusText(rosterSignup({ status: 'registered', paymentMethod: 'onsite' }), start, NOW),
    ).toBe('現場付款・未收')
    expect(signupStatusText(rosterSignup({ status: 'waitlisted' }), start, NOW)).toBe('候補')
  })

  it('活動開始後（剛好開始也算）還在候補的顯示「未遞補」', () => {
    expect(signupStatusText(rosterSignup({ status: 'waitlisted' }), NOW.toISOString(), NOW)).toBe(
      NOT_PROMOTED_LABEL,
    )
  })

  it('電話、金額格式', () => {
    expect(formatPhone('0912345678')).toBe('0912-345-678')
    expect(formatPhone('123')).toBe('123')
    expect(formatNtd(1000)).toBe('NT$ 1,000')
  })

  it('複製電話：一行一支、去掉重複', () => {
    expect(
      phoneListText([
        rosterSignup({ phone: '0911111111' }),
        rosterSignup({ phone: '0922222222' }),
        rosterSignup({ phone: '0911111111' }),
      ]),
    ).toBe('0911111111\n0922222222')
    expect(phoneListText([])).toBe('')
  })

  it('保留期限預告：活動還沒開始取較早的；已開始改成現在＋時數（同 event_hold_deadline）', () => {
    const farStart = new Date(NOW.getTime() + 100 * 3_600_000).toISOString()
    expect(estimateHoldDeadline(farStart, 24, NOW).getTime()).toBe(NOW.getTime() + 24 * 3_600_000)
    const nearStart = new Date(NOW.getTime() + 2 * 3_600_000).toISOString()
    expect(estimateHoldDeadline(nearStart, 24, NOW).toISOString()).toBe(nearStart)
    const started = new Date(NOW.getTime() - 3_600_000).toISOString()
    expect(estimateHoldDeadline(started, 6, NOW).getTime()).toBe(NOW.getTime() + 6 * 3_600_000)
  })
})

describe('refundWindowHint：取消時的不退費參考', () => {
  // 活動 12/20 10:00（台灣），3 天內不退費 → 12/17 10:00 起
  const event = { start_at: '2026-12-20T02:00:00.000Z', no_refund_days: 3 }

  it('付過錢（已收款、待核對）而且在期限外', () => {
    const hint = refundWindowHint(rosterSignup({ status: 'paid' }), event, NOW)
    expect(hint).toContain('不退費期限外')
    expect(hint).toContain('12/17（四）10:00 之前')
  })

  it('剛好到期限＝在期限內', () => {
    const at = new Date('2026-12-17T02:00:00.000Z')
    const hint = refundWindowHint(rosterSignup({ status: 'transfer_reported' }), event, at)
    expect(hint).toContain('不退費期限內')
    expect(hint).toContain('活動開始前 3 天內')
  })

  it('不退費天數是 0：報名完成後恕不退費', () => {
    expect(
      refundWindowHint(rosterSignup({ status: 'paid' }), { ...event, no_refund_days: 0 }, NOW),
    ).toContain('報名完成後恕不退費')
  })

  it('沒付過錢、現場付款、免費：不提示', () => {
    expect(refundWindowHint(rosterSignup({ status: 'awaiting_transfer' }), event, NOW)).toBeNull()
    expect(refundWindowHint(rosterSignup({ status: 'waitlisted' }), event, NOW)).toBeNull()
    expect(
      refundWindowHint(rosterSignup({ status: 'paid', paymentMethod: 'onsite' }), event, NOW),
    ).toBeNull()
    expect(
      refundWindowHint(rosterSignup({ status: 'registered', paymentMethod: 'free' }), event, NOW),
    ).toBeNull()
  })
})

describe('parsePurgeSummary：刪除後留下的統計', () => {
  const ok = {
    signups_active: 9,
    people_active: 12,
    paid_count: 9,
    paid_amount: 6000,
    waitlisted: 2,
    expired: 0,
    cancelled: 2,
    refunded: 1,
    not_refunded: 0,
    refund_pending: 0,
  }

  it('資料庫寫的格式', () => {
    expect(parsePurgeSummary(ok)).toEqual({
      signupsActive: 9,
      peopleActive: 12,
      paidCount: 9,
      paidAmount: 6000,
      waitlisted: 2,
      cancelled: 2,
      refunded: 1,
      refundPending: 0,
    })
  })

  it('金額是字串（numeric 轉 JSON）也可以', () => {
    expect(parsePurgeSummary({ ...ok, paid_amount: '6000.00' })?.paidAmount).toBe(6000)
  })

  it('缺欄位或不是物件：回 null（呼叫端顯示讀取失敗，不顯示成 0）', () => {
    const { paid_count: _omit, ...missing } = ok
    expect(parsePurgeSummary(missing)).toBeNull()
    expect(parsePurgeSummary(null)).toBeNull()
    expect(parsePurgeSummary([])).toBeNull()
  })
})
