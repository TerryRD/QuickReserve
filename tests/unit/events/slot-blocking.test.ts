import { describe, expect, it } from 'vitest'
import {
  CONFLICTING_BOOKING_STATUSES,
  SLOT_BLOCKING_EVENT_STATUSES,
  eventBlocksSlots,
  slotBlockedByEvent,
  timeRangesOverlap,
} from '@/lib/events/slot-blocking'

// 活動：台灣 12/20 10:00–12:00
const EV_START = '2026-12-20T02:00:00Z'
const EV_END = '2026-12-20T04:00:00Z'
const NOW = new Date('2026-12-10T00:00:00Z')

const event = (over: Partial<Parameters<typeof slotBlockedByEvent>[1]> = {}) => ({
  status: 'open' as const,
  start_at: EV_START,
  end_at: EV_END,
  host_member_ids: ['m-wang'],
  ...over,
})

describe('timeRangesOverlap', () => {
  it.each([
    ['剛好接在活動前（09:00–10:00）', '2026-12-20T01:00:00Z', '2026-12-20T02:00:00Z', false],
    ['剛好接在活動後（12:00–13:00）', '2026-12-20T04:00:00Z', '2026-12-20T05:00:00Z', false],
    ['尾巴重疊 1 分鐘', '2026-12-20T01:00:00Z', '2026-12-20T02:01:00Z', true],
    ['開頭重疊 1 分鐘', '2026-12-20T03:59:00Z', '2026-12-20T05:00:00Z', true],
    ['完全在活動裡面', '2026-12-20T02:30:00Z', '2026-12-20T03:30:00Z', true],
    ['把活動整個包住', '2026-12-20T01:00:00Z', '2026-12-20T05:00:00Z', true],
    ['跟活動一模一樣', EV_START, EV_END, true],
    ['前一天同一時間', '2026-12-19T02:00:00Z', '2026-12-19T04:00:00Z', false],
  ])('%s', (_label, start, end, expected) => {
    expect(timeRangesOverlap(start, end, EV_START, EV_END)).toBe(expected)
    // 兩段對調結果要一樣
    expect(timeRangesOverlap(EV_START, EV_END, start, end)).toBe(expected)
  })

  it('字串與 Date 都可以；無法辨識的時間丟錯', () => {
    expect(
      timeRangesOverlap(new Date(EV_START), new Date(EV_END), '2026-12-20T03:00:00Z', EV_END),
    ).toBe(true)
    expect(() => timeRangesOverlap('不是時間', EV_END, EV_START, EV_END)).toThrow(RangeError)
  })
})

describe('eventBlocksSlots', () => {
  it('只有開放報名與停止報名會擋', () => {
    expect(SLOT_BLOCKING_EVENT_STATUSES).toEqual(['open', 'closed'])
    expect(eventBlocksSlots({ status: 'open', end_at: EV_END }, NOW)).toBe(true)
    expect(eventBlocksSlots({ status: 'closed', end_at: EV_END }, NOW)).toBe(true)
    expect(eventBlocksSlots({ status: 'draft', end_at: EV_END }, NOW)).toBe(false)
    expect(eventBlocksSlots({ status: 'cancelled', end_at: EV_END }, NOW)).toBe(false)
  })

  it('結束時間剛好等於現在＝已結束，不擋；差 1 毫秒還擋', () => {
    const end = new Date(EV_END)
    expect(eventBlocksSlots({ status: 'open', end_at: EV_END }, end)).toBe(false)
    expect(eventBlocksSlots({ status: 'open', end_at: EV_END }, new Date(end.getTime() - 1))).toBe(
      true,
    )
  })
})

describe('slotBlockedByEvent', () => {
  const slot = (member_id: string) => ({
    member_id,
    start_at: '2026-12-20T02:00:00Z',
    end_at: '2026-12-20T03:00:00Z',
  })

  it('帶活動的教練、時間重疊、活動會擋 → 被擋', () => {
    expect(slotBlockedByEvent(slot('m-wang'), event(), NOW)).toBe(true)
  })

  it('團隊裡其他教練的時段不受影響', () => {
    expect(slotBlockedByEvent(slot('m-chen'), event(), NOW)).toBe(false)
  })

  it('多位帶活動的教練，每一位都擋', () => {
    const e = event({ host_member_ids: ['m-wang', 'm-chen'] })
    expect(slotBlockedByEvent(slot('m-chen'), e, NOW)).toBe(true)
    expect(slotBlockedByEvent(slot('m-lin'), e, NOW)).toBe(false)
  })

  it('時間不重疊不擋', () => {
    const before = {
      member_id: 'm-wang',
      start_at: '2026-12-20T01:00:00Z',
      end_at: '2026-12-20T02:00:00Z',
    }
    expect(slotBlockedByEvent(before, event(), NOW)).toBe(false)
  })

  it('草稿、已取消、已結束的活動不擋', () => {
    expect(slotBlockedByEvent(slot('m-wang'), event({ status: 'draft' }), NOW)).toBe(false)
    expect(slotBlockedByEvent(slot('m-wang'), event({ status: 'cancelled' }), NOW)).toBe(false)
    expect(slotBlockedByEvent(slot('m-wang'), event(), new Date('2026-12-21T00:00:00Z'))).toBe(
      false,
    )
  })

  it('assumeBlocking：草稿存檔前先查會撞到誰；教練與時間的條件仍然要成立', () => {
    const draft = event({ status: 'draft' })
    expect(slotBlockedByEvent(slot('m-wang'), draft, NOW, { assumeBlocking: true })).toBe(true)
    expect(slotBlockedByEvent(slot('m-chen'), draft, NOW, { assumeBlocking: true })).toBe(false)
  })
})

describe('CONFLICTING_BOOKING_STATUSES', () => {
  it('只列待確認與已確認', () => {
    expect(CONFLICTING_BOOKING_STATUSES).toEqual(['pending', 'confirmed'])
  })
})
