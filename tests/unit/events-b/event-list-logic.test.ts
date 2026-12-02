// @vitest-environment node
// 活動清單（示意圖 E1）的分類、統計與狀態文字。
import { describe, expect, it } from 'vitest'
import {
  buildEventCards,
  computeEventStats,
  eventCardStatus,
  eventTab,
  feeSummary,
  formatEventRange,
  parseEventListTab,
  paymentAccountWarning,
  type EventListRow,
  type SignupStatRow,
} from '@/app/(tenant)/events/_components/event-list-logic'

const NOW = new Date('2026-12-02T04:00:00Z')
const HOUR = 3600_000
const at = (h: number) => new Date(NOW.getTime() + h * HOUR).toISOString()

function ev(over: Partial<EventListRow> = {}): EventListRow {
  return {
    id: 'e1',
    code: 'abc123',
    title: '新春桌球體驗營',
    start_at: at(48),
    end_at: at(50),
    status: 'open',
    capacity: 12,
    fee: 500,
    payment_method: 'transfer',
    signup_close_at: null,
    waitlist_enabled: true,
    signups_purged_at: null,
    purge_summary: null,
    ...over,
  }
}

function su(over: Partial<SignupStatRow> = {}): SignupStatRow {
  return {
    event_id: 'e1',
    status: 'registered',
    headcount: 1,
    hold_expires_at: null,
    refund_state: null,
    ...over,
  }
}

describe('分類', () => {
  it('網址參數不認得時回「進行中」', () => {
    expect(parseEventListTab(undefined)).toBe('active')
    expect(parseEventListTab('xxx')).toBe('active')
    expect(parseEventListTab('cancelled')).toBe('cancelled')
  })
  it('已取消、草稿、已結束（結束時間等於現在也算）、進行中', () => {
    expect(eventTab(ev({ status: 'cancelled' }), NOW)).toBe('cancelled')
    expect(eventTab(ev({ status: 'draft', end_at: at(-1) }), NOW)).toBe('draft')
    expect(eventTab(ev({ end_at: NOW.toISOString() }), NOW)).toBe('ended')
    expect(eventTab(ev({ status: 'closed', end_at: at(1) }), NOW)).toBe('active')
  })
})

describe('統計（名額照人數、過期的待付款不算）', () => {
  it('佔名額：已報名、待核對、已收款、期限內的待付款；過期與剛好到期的不算', () => {
    const map = computeEventStats(
      [
        su({ headcount: 2 }),
        su({ status: 'transfer_reported', headcount: 1 }),
        su({ status: 'paid', headcount: 3 }),
        su({ status: 'awaiting_transfer', headcount: 1, hold_expires_at: at(1) }),
        su({ status: 'awaiting_transfer', headcount: 5, hold_expires_at: NOW.toISOString() }),
        su({ status: 'waitlisted', headcount: 2 }),
        su({ status: 'cancelled', refund_state: 'pending' }),
        su({ status: 'cancelled', refund_state: 'refunded' }),
      ],
      NOW,
    )
    expect(map.get('e1')).toEqual({
      seatsTaken: 7,
      waitlistCount: 1,
      toVerifyCount: 1,
      refundPendingCount: 1,
    })
  })
})

describe('卡片狀態文字', () => {
  const zero = { seatsTaken: 0, waitlistCount: 0, toVerifyCount: 0, refundPendingCount: 0 }
  it('草稿、已取消、已結束、停止報名、報名已截止、額滿、開放報名', () => {
    expect(eventCardStatus(ev({ status: 'draft' }), zero, NOW).label).toBe('草稿')
    expect(eventCardStatus(ev({ status: 'cancelled' }), zero, NOW).label).toBe('已取消')
    expect(eventCardStatus(ev({ end_at: at(-1), start_at: at(-3) }), zero, NOW).label).toBe(
      '已結束',
    )
    expect(eventCardStatus(ev({ status: 'closed' }), zero, NOW).label).toBe('停止報名')
    expect(eventCardStatus(ev({ signup_close_at: NOW.toISOString() }), zero, NOW).label).toBe(
      '報名已截止',
    )
    expect(eventCardStatus(ev(), { ...zero, seatsTaken: 12 }, NOW).label).toBe('額滿')
    expect(eventCardStatus(ev(), { ...zero, waitlistCount: 1 }, NOW).label).toBe('額滿')
    expect(eventCardStatus(ev(), { ...zero, seatsTaken: 11 }, NOW).label).toBe('開放報名')
  })
})

describe('文字格式', () => {
  it('同一天只寫一次日期；跨天兩端都寫', () => {
    expect(formatEventRange('2026-12-20T02:00:00Z', '2026-12-20T04:00:00Z')).toBe(
      '2026/12/20（日）10:00–12:00',
    )
    expect(formatEventRange('2026-12-20T12:00:00Z', '2026-12-21T02:00:00Z')).toBe(
      '2026/12/20（日）20:00–2026/12/21（一）10:00',
    )
  })
  it('費用', () => {
    expect(feeSummary(500, 'transfer')).toBe('NT$ 500・報名後轉帳')
    expect(feeSummary(1200, 'onsite')).toBe('NT$ 1,200・現場付款')
    expect(feeSummary(0, 'free')).toBe('免費')
  })
})

describe('buildEventCards', () => {
  it('只列這個分類；草稿沒有公開連結與名單；連結不含報名連結的隨機字串', () => {
    const events = [
      ev({ id: 'a', start_at: at(72), end_at: at(74) }),
      ev({ id: 'b', start_at: at(24), end_at: at(26) }),
      ev({ id: 'd', status: 'draft' }),
    ]
    const cards = buildEventCards({
      events,
      stats: computeEventStats([su({ event_id: 'a', status: 'transfer_reported' })], NOW),
      tab: 'active',
      tenantSlug: 'coach-wang',
      hasPaymentAccount: true,
      now: NOW,
    })
    expect(cards.map((c) => c.id)).toEqual(['b', 'a']) // 近的在前
    expect(cards[1]).toMatchObject({
      publicPath: '/coach-wang/events/abc123',
      rosterHref: '/events/a',
      editHref: '/events/a/edit',
      toVerifyCount: 1,
      seatsTaken: 1,
    })
    const drafts = buildEventCards({
      events,
      stats: new Map(),
      tab: 'draft',
      tenantSlug: 's',
      hasPaymentAccount: true,
      now: NOW,
    })
    expect(drafts).toHaveLength(1)
    expect(drafts[0]).toMatchObject({ publicPath: null, rosterHref: null, statusLabel: '草稿' })
  })
  it('個資已刪除的活動用留下的統計', () => {
    const cards = buildEventCards({
      events: [
        ev({
          start_at: at(-3000),
          end_at: at(-2998),
          signups_purged_at: at(-10),
          purge_summary: { people_active: 9 },
        }),
      ],
      stats: new Map(),
      tab: 'ended',
      tenantSlug: 's',
      hasPaymentAccount: true,
      now: NOW,
    })
    expect(cards[0]!.seatsTaken).toBe(9)
  })
})

describe('收款帳號被清掉的警告（規格 §7）', () => {
  // 狀態 × 付款方式 × 有沒有收款帳號
  const cases: Array<
    [
      EventListRow['status'] | null,
      'transfer' | 'onsite' | 'free',
      number,
      boolean,
      'none' | 'cannot_open' | 'live_missing',
    ]
  > = [
    ['open', 'transfer', 500, false, 'live_missing'],
    ['closed', 'transfer', 500, false, 'live_missing'],
    ['open', 'transfer', 500, true, 'none'],
    ['closed', 'transfer', 500, true, 'none'],
    ['draft', 'transfer', 500, false, 'cannot_open'],
    [null, 'transfer', 500, false, 'cannot_open'],
    ['draft', 'transfer', 500, true, 'none'],
    ['cancelled', 'transfer', 500, false, 'none'],
    ['open', 'onsite', 500, false, 'none'],
    ['closed', 'onsite', 500, false, 'none'],
    ['open', 'free', 0, false, 'none'],
    ['open', 'transfer', 0, false, 'none'],
  ]
  it.each(cases)('狀態 %s、%s、費用 %d、有收款帳號 %s → %s', (status, method, fee, has, want) => {
    expect(
      paymentAccountWarning({ status, fee, paymentMethod: method, hasPaymentAccount: has }),
    ).toBe(want)
  })

  it('清單卡片：只有開放報名或停止報名的轉帳活動、沒有收款帳號時才標警告', () => {
    const events = [
      ev({ id: 'open-t', status: 'open', payment_method: 'transfer', fee: 500 }),
      ev({ id: 'closed-t', status: 'closed', payment_method: 'transfer', fee: 500 }),
      ev({ id: 'open-o', status: 'open', payment_method: 'onsite', fee: 500 }),
      ev({ id: 'open-f', status: 'open', payment_method: 'free', fee: 0 }),
      ev({ id: 'draft-t', status: 'draft', payment_method: 'transfer', fee: 500 }),
    ]
    const flags = (hasPaymentAccount: boolean) =>
      Object.fromEntries(
        (['active', 'draft'] as const).flatMap((tab) =>
          buildEventCards({
            events,
            stats: new Map(),
            tab,
            tenantSlug: 's',
            now: NOW,
            hasPaymentAccount,
          }).map((c) => [c.id, c.paymentMissing]),
        ),
      )
    expect(flags(false)).toEqual({
      'open-t': true,
      'closed-t': true,
      'open-o': false,
      'open-f': false,
      'draft-t': false,
    })
    expect(Object.values(flags(true)).every((v) => v === false)).toBe(true)
  })
})
