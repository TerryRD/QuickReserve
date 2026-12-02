// 活動頁（E5）與公開頁活動卡（E4）：規格 §7 每一列「狀態 → 顯示哪些區塊」。
import { describe, expect, it } from 'vitest'
import { eventDisplayState, type EventTimeFields } from '@/lib/events/event-status'
import {
  eventCardStatusText,
  eventPageView,
  seatsLeftHint,
} from '@/app/[tenantSlug]/events/_lib/event-page-view'

const NOW = new Date('2026-12-10T00:00:00Z')

function ev(over: Partial<EventTimeFields> = {}): EventTimeFields {
  return {
    status: 'open',
    start_at: '2026-12-20T02:00:00Z',
    end_at: '2026-12-20T04:00:00Z',
    signup_close_at: null,
    capacity: 10,
    waitlist_enabled: true,
    ...over,
  }
}

describe('eventPageView：規格 §7 逐列', () => {
  it('連結的活動不存在、是草稿 →「找不到這場活動」，沒有資訊、表單、查詢', () => {
    for (const event of [null, ev({ status: 'draft' })]) {
      const state = eventDisplayState({ event, seatsTaken: 0, waitlistCount: 0, now: NOW })
      const v = eventPageView({ state })
      expect(v.notice?.title).toBe('找不到這場活動')
      expect(v).toMatchObject({ showEventInfo: false, showForm: false, showLookup: false })
    }
  })

  it('活動已取消 → 資訊照樣顯示＋「這場活動已取消」＋原因；沒有表單；仍可查詢', () => {
    const state = eventDisplayState({
      event: ev({ status: 'cancelled' }),
      seatsTaken: 0,
      waitlistCount: 0,
      now: NOW,
    })
    const v = eventPageView({ state, cancelReason: '場地臨時整修' })
    expect(v.notice).toEqual({ tone: 'warn', title: '這場活動已取消', body: '原因：場地臨時整修' })
    expect(v).toMatchObject({ showEventInfo: true, showForm: false, showLookup: true })
  })

  it('停止報名／報名截止／已結束 → 「報名已截止」；沒有表單，但有「查詢我的報名」', () => {
    const cases = [
      ev({ status: 'closed' }),
      ev({ signup_close_at: NOW.toISOString() }), // 截止剛好等於現在＝已截止
      ev({ start_at: NOW.toISOString(), end_at: '2026-12-10T02:00:00Z' }),
      ev({ start_at: '2026-12-09T00:00:00Z', end_at: NOW.toISOString() }), // 結束剛好等於現在＝已結束
    ]
    for (const event of cases) {
      const state = eventDisplayState({ event, seatsTaken: 0, waitlistCount: 0, now: NOW })
      const v = eventPageView({ state })
      expect(v.notice?.title, state).toBe('報名已截止')
      expect(v).toMatchObject({ showEventInfo: true, showForm: false, showLookup: true })
    }
  })

  it('額滿、有開候補 →「額滿，可排候補」；表單照樣可填，按鈕是「排候補」', () => {
    const state = eventDisplayState({ event: ev(), seatsTaken: 10, waitlistCount: 0, now: NOW })
    const v = eventPageView({ state, capacity: 10, seatsTaken: 10 })
    expect(v).toMatchObject({
      showForm: true,
      submitMode: 'waitlist',
      seatsText: '額滿，可排候補',
      showLookup: true,
    })
  })

  it('已有人候補時，還有空位也算額滿（排候補）', () => {
    const state = eventDisplayState({ event: ev(), seatsTaken: 3, waitlistCount: 1, now: NOW })
    expect(eventPageView({ state }).submitMode).toBe('waitlist')
  })

  it('額滿、沒開候補（或候補已滿 50 筆）→「額滿」；沒有表單，有「查詢我的報名」', () => {
    for (const [event, waitlistCount] of [
      [ev({ waitlist_enabled: false }), 0],
      [ev(), 50],
    ] as const) {
      const state = eventDisplayState({ event, seatsTaken: 10, waitlistCount, now: NOW })
      const v = eventPageView({ state })
      expect(v.seatsText).toBe('額滿')
      expect(v).toMatchObject({ showForm: false, showLookup: true })
    }
  })

  it('開放報名 → 表單＋「剩 N 個（共 M 個）」；名額 9／10 還能報', () => {
    const state = eventDisplayState({ event: ev(), seatsTaken: 9, waitlistCount: 0, now: NOW })
    const v = eventPageView({ state, capacity: 10, seatsTaken: 9 })
    expect(v).toMatchObject({
      showForm: true,
      submitMode: 'signup',
      seatsText: '剩 1 個（共 10 個）',
      notice: null,
    })
  })

  it('報名資料已滿 90 天被刪除 →「這場活動已結束，報名資料已刪除」，不給查詢', () => {
    const state = eventDisplayState({
      event: ev({ start_at: '2026-08-01T00:00:00Z', end_at: '2026-08-01T02:00:00Z' }),
      seatsTaken: 0,
      waitlistCount: 0,
      now: NOW,
    })
    const v = eventPageView({ state, signupsPurgedAt: '2026-11-01T00:00:00Z' })
    expect(v.notice?.title).toBe('這場活動已結束，報名資料已刪除')
    expect(v).toMatchObject({ showForm: false, showLookup: false })
  })

  it('讀取失敗 →「目前無法取得資料，請稍後再試」，不可顯示成額滿或找不到', () => {
    const v = eventPageView({ state: 'read_failed' })
    expect(v.notice).toEqual({ tone: 'error', title: '目前無法取得資料，請稍後再試' })
    expect(v.seatsText).toBeNull()
    expect(v).toMatchObject({ showForm: false, showEventInfo: false })
  })
})

describe('剛剛額滿時的「目前只剩 N 個名額」', () => {
  it('剩 1、報 2 → 提示；剩 0 或剩的夠 → 不提示；名額讀不到 → 不提示', () => {
    expect(seatsLeftHint(10, 9, 2)).toBe('目前只剩 1 個名額')
    expect(seatsLeftHint(10, 10, 2)).toBeNull()
    expect(seatsLeftHint(10, 8, 2)).toBeNull()
    expect(seatsLeftHint(10, null, 2)).toBeNull()
  })
})

describe('公開頁活動卡的狀態文字（E4）', () => {
  it('開放、額滿可候補、額滿、停止報名', () => {
    expect(eventCardStatusText('open', 12, 7)).toBe('剩 5 個名額')
    expect(eventCardStatusText('full_waitlist', 10, 10)).toBe('額滿，可排候補')
    expect(eventCardStatusText('full', 10, 10)).toBe('額滿')
    expect(eventCardStatusText('closed', 10, 0)).toBe('報名已截止')
    expect(eventCardStatusText('signup_closed', 10, 0)).toBe('報名已截止')
  })
})
