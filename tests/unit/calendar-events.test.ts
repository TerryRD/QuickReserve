import { describe, expect, it } from 'vitest'
import {
  calendarEventStats,
  eventDateKeys,
  eventSpansDays,
  formatEventTime,
  slotBlockingEventTitle,
  toCalendarEvents,
  visibleCalendarEventRows,
} from '@/app/(tenant)/calendar/calendar-events'
import type { CalendarEventRow, SignupStatRow } from '@/lib/events/queries'

const NOW = new Date('2026-12-02T04:00:00.000Z')

const row = (o: Partial<CalendarEventRow> & { id: string }): CalendarEventRow => ({
  title: '新春桌球體驗營',
  start_at: '2026-12-02T02:00:00.000Z',
  end_at: '2026-12-02T04:00:00.000Z',
  status: 'open',
  host_member_ids: ['m-self'],
  capacity: 12,
  ...o,
})

const stat = (o: Partial<SignupStatRow>): SignupStatRow => ({
  event_id: 'e1',
  status: 'paid',
  headcount: 1,
  hold_expires_at: null,
  refund_state: null,
  ...o,
})

describe('calendarEventStats：統計列 → 每場活動的數字', () => {
  it('已佔名額照人數算；候補、待核對照筆數算', () => {
    const map = calendarEventStats(
      [
        stat({ status: 'paid', headcount: 3 }),
        stat({ status: 'registered', headcount: 2 }),
        stat({ status: 'transfer_reported', headcount: 1 }),
        stat({ status: 'transfer_reported', headcount: 2 }),
        stat({ status: 'waitlisted', headcount: 4 }),
        stat({ status: 'waitlisted', headcount: 1 }),
        stat({ status: 'cancelled', headcount: 5 }),
        stat({ status: 'expired', headcount: 5 }),
      ],
      NOW,
    )
    expect(map.get('e1')).toEqual({ seatsTaken: 8, waitlistCount: 2, toVerifyCount: 2 })
  })

  it('待付款：保留期限還沒到算佔名額；剛好到或已過期不算', () => {
    const map = calendarEventStats(
      [
        stat({
          event_id: 'e1',
          status: 'awaiting_transfer',
          headcount: 2,
          hold_expires_at: '2026-12-02T04:00:01.000Z',
        }),
        stat({
          event_id: 'e2',
          status: 'awaiting_transfer',
          headcount: 2,
          hold_expires_at: '2026-12-02T04:00:00.000Z',
        }),
        stat({
          event_id: 'e3',
          status: 'awaiting_transfer',
          headcount: 2,
          hold_expires_at: '2026-12-01T00:00:00.000Z',
        }),
      ],
      NOW,
    )
    expect(map.get('e1')!.seatsTaken).toBe(2)
    expect(map.get('e2')!.seatsTaken).toBe(0)
    expect(map.get('e3')!.seatsTaken).toBe(0)
  })

  it('分場活動各自計算', () => {
    const map = calendarEventStats(
      [stat({ event_id: 'e1', headcount: 2 }), stat({ event_id: 'e2', status: 'waitlisted' })],
      NOW,
    )
    expect(map.get('e1')).toEqual({ seatsTaken: 2, waitlistCount: 0, toVerifyCount: 0 })
    expect(map.get('e2')).toEqual({ seatsTaken: 0, waitlistCount: 1, toVerifyCount: 0 })
  })
})

describe('visibleCalendarEventRows：只留篩選到的教練所帶的活動', () => {
  const rows = [
    row({ id: 'e-self', host_member_ids: ['m-self'] }),
    row({ id: 'e-other', host_member_ids: ['m-other'] }),
    row({ id: 'e-both', host_member_ids: ['m-other', 'm-self'] }),
    row({ id: 'e-nobody', host_member_ids: [] }),
  ]

  it('只看自己：自己帶的、與別人一起帶的', () => {
    expect(visibleCalendarEventRows(rows, ['m-self']).map((r) => r.id)).toEqual([
      'e-self',
      'e-both',
    ])
  })

  it('看全部成員：有帶活動的教練的都出現', () => {
    expect(visibleCalendarEventRows(rows, ['m-self', 'm-other']).map((r) => r.id)).toEqual([
      'e-self',
      'e-other',
      'e-both',
    ])
  })

  it('只看別的教練：自己帶的不出現', () => {
    expect(visibleCalendarEventRows(rows, ['m-other']).map((r) => r.id)).toEqual([
      'e-other',
      'e-both',
    ])
  })
})

describe('toCalendarEvents：狀態文字（過了結束時間顯示「已結束」）', () => {
  // NOW = 2026-12-02T04:00:00.000Z
  const statusOf = (status: 'open' | 'closed', endAt: string) =>
    toCalendarEvents({
      rows: [row({ id: 'e1', status, end_at: endAt })],
      statRows: [],
      memberIds: ['m-self'],
      selfMemberId: 'm-self',
      memberLabels: new Map(),
      now: NOW,
    })[0]!.statusLabel

  it('結束前：照資料庫的狀態', () => {
    expect(statusOf('open', '2026-12-02T04:00:00.001Z')).toBe('開放報名')
    expect(statusOf('closed', '2026-12-02T04:00:00.001Z')).toBe('停止報名')
  })

  it('剛好等於結束時間：已結束', () => {
    expect(statusOf('open', '2026-12-02T04:00:00.000Z')).toBe('已結束')
    expect(statusOf('closed', '2026-12-02T04:00:00.000Z')).toBe('已結束')
  })

  it('結束後：已結束', () => {
    expect(statusOf('open', '2026-12-02T03:00:00.000Z')).toBe('已結束')
    expect(statusOf('closed', '2026-12-01T00:00:00.000Z')).toBe('已結束')
  })
})

describe('toCalendarEvents', () => {
  const labels = new Map([
    ['m-self', '我'],
    ['m-other', '陳教練'],
  ])

  it('組成畫面用的資料：教練名稱、是不是自己帶的、人數統計', () => {
    const events = toCalendarEvents({
      rows: [
        row({ id: 'e1', host_member_ids: ['m-other', 'm-self'], capacity: 12 }),
        row({ id: 'e2', host_member_ids: ['m-other'], status: 'closed', capacity: 5 }),
      ],
      statRows: [
        stat({ event_id: 'e1', headcount: 10 }),
        stat({ event_id: 'e1', status: 'waitlisted' }),
        stat({ event_id: 'e1', status: 'transfer_reported' }),
      ],
      memberIds: ['m-self', 'm-other'],
      selfMemberId: 'm-self',
      memberLabels: labels,
      // 活動還沒結束（結束時間 04:00Z）
      now: new Date('2026-12-02T01:00:00.000Z'),
    })
    expect(events).toEqual([
      {
        id: 'e1',
        title: '新春桌球體驗營',
        startAt: '2026-12-02T02:00:00.000Z',
        endAt: '2026-12-02T04:00:00.000Z',
        status: 'open',
        statusLabel: '開放報名',
        hostLabels: ['陳教練', '我'],
        hostMemberIds: ['m-other', 'm-self'],
        isOwnHost: true,
        seatsTaken: 11,
        capacity: 12,
        waitlistCount: 1,
        toVerifyCount: 1,
      },
      expect.objectContaining({
        id: 'e2',
        status: 'closed',
        hostLabels: ['陳教練'],
        isOwnHost: false,
        // 沒有報名的活動：數字都是 0
        seatsTaken: 0,
        waitlistCount: 0,
        toVerifyCount: 0,
      }),
    ])
  })

  it('篩選沒選到的教練所帶的活動不回傳；名稱對不到的成員不顯示', () => {
    const events = toCalendarEvents({
      rows: [
        row({ id: 'e1', host_member_ids: ['m-gone', 'm-self'] }),
        row({ id: 'e2', host_member_ids: ['m-other'] }),
      ],
      statRows: [],
      memberIds: ['m-self'],
      selfMemberId: 'm-self',
      memberLabels: labels,
      now: NOW,
    })
    expect(events.map((e) => e.id)).toEqual(['e1'])
    expect(events[0]!.hostLabels).toEqual(['我'])
  })
})

describe('slotBlockingEventTitle：擋住時段的活動（與資料庫同一條規則）', () => {
  // 活動：台灣 12/02 10:00～12:00（02:00Z～04:00Z），帶活動的是 m-self
  const event = {
    title: '新春桌球體驗營',
    status: 'open' as const,
    startAt: '2026-12-02T02:00:00.000Z',
    endAt: '2026-12-02T04:00:00.000Z',
    hostMemberIds: ['m-self'],
  }
  const before = new Date('2026-12-01T00:00:00.000Z')
  const slot = (memberId: string, startAt: string, endAt: string) => ({ memberId, startAt, endAt })

  it('帶活動的教練、時間重疊的時段 → 回活動名稱；停止報名也擋', () => {
    const s = slot('m-self', '2026-12-02T03:00:00.000Z', '2026-12-02T05:00:00.000Z')
    expect(slotBlockingEventTitle(s, [event], before)).toBe('新春桌球體驗營')
    expect(slotBlockingEventTitle(s, [{ ...event, status: 'closed' }], before)).toBe(
      '新春桌球體驗營',
    )
  })

  it('同時間別的教練的時段不受影響', () => {
    const s = slot('m-other', '2026-12-02T03:00:00.000Z', '2026-12-02T04:00:00.000Z')
    expect(slotBlockingEventTitle(s, [event], before)).toBeNull()
  })

  it('頭尾相接不算重疊；重疊 1 分鐘就擋', () => {
    expect(
      slotBlockingEventTitle(
        slot('m-self', '2026-12-02T01:00:00.000Z', '2026-12-02T02:00:00.000Z'),
        [event],
        before,
      ),
    ).toBeNull()
    expect(
      slotBlockingEventTitle(
        slot('m-self', '2026-12-02T04:00:00.000Z', '2026-12-02T05:00:00.000Z'),
        [event],
        before,
      ),
    ).toBeNull()
    expect(
      slotBlockingEventTitle(
        slot('m-self', '2026-12-02T01:00:00.000Z', '2026-12-02T02:01:00.000Z'),
        [event],
        before,
      ),
    ).toBe('新春桌球體驗營')
  })

  it('已結束的活動不擋（結束時間剛好等於現在也算已結束）', () => {
    const s = slot('m-self', '2026-12-02T03:00:00.000Z', '2026-12-02T04:00:00.000Z')
    expect(slotBlockingEventTitle(s, [event], new Date('2026-12-02T04:00:00.000Z'))).toBeNull()
    expect(slotBlockingEventTitle(s, [event], new Date('2026-12-02T03:59:59.999Z'))).toBe(
      '新春桌球體驗營',
    )
  })

  it('有好幾場都擋住時回第一場；沒有活動回 null', () => {
    const s = slot('m-self', '2026-12-02T03:00:00.000Z', '2026-12-02T04:00:00.000Z')
    expect(
      slotBlockingEventTitle(
        s,
        [
          { ...event, title: '第一場' },
          { ...event, title: '第二場' },
        ],
        before,
      ),
    ).toBe('第一場')
    expect(slotBlockingEventTitle(s, [], before)).toBeNull()
  })
})

describe('日期：跨天判斷、經過的日期、對話框的時間', () => {
  const sameDay = { startAt: '2026-12-02T02:00:00.000Z', endAt: '2026-12-02T04:00:00.000Z' }
  const midnight = { startAt: '2026-12-02T15:00:00.000Z', endAt: '2026-12-02T17:00:00.000Z' }
  const toMidnight = { startAt: '2026-12-02T14:00:00.000Z', endAt: '2026-12-02T16:00:00.000Z' }
  const threeDays = { startAt: '2026-12-02T10:00:00+08:00', endAt: '2026-12-04T09:00:00+08:00' }

  it('同一天（台灣時間）', () => {
    expect(eventSpansDays(sameDay)).toBe(false)
    expect(eventDateKeys(sameDay)).toEqual(['2026-12-02'])
    expect(formatEventTime(sameDay)).toBe('12/02（三）10:00-12:00')
  })

  it('跨過午夜：兩天都算，兩端都寫日期', () => {
    expect(eventSpansDays(midnight)).toBe(true)
    expect(eventDateKeys(midnight)).toEqual(['2026-12-02', '2026-12-03'])
    expect(formatEventTime(midnight)).toBe('12/02（三）23:00-12/03（四）01:00')
  })

  it('結束剛好在隔天 00:00：不算跨天', () => {
    expect(eventSpansDays(toMidnight)).toBe(false)
    expect(eventDateKeys(toMidnight)).toEqual(['2026-12-02'])
    expect(formatEventTime(toMidnight)).toBe('12/02（三）22:00-00:00')
  })

  it('三天的活動：經過的每一天', () => {
    expect(eventDateKeys(threeDays)).toEqual(['2026-12-02', '2026-12-03', '2026-12-04'])
  })
})
