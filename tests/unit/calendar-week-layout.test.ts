import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  WEEK_LAYOUT_DEFAULTS,
  WEEK_RANK,
  layoutWeek,
  type WeekLayoutItem,
} from '@/lib/calendar-week-layout'

const ORIGINAL_TZ = process.env.TZ

// 每種執行環境時區的實際位移（分鐘，getTimezoneOffset 的正負號與 UTC 位移相反）
const ZONES = [
  { tz: 'Asia/Taipei', offset: -480 },
  { tz: 'UTC', offset: 0 },
] as const

/** 11/30（週一）起的 7 天 */
const WEEK = [
  '2026-11-30',
  '2026-12-01',
  '2026-12-02',
  '2026-12-03',
  '2026-12-04',
  '2026-12-05',
  '2026-12-06',
]

/** 台灣時間的時間點，例：at('12-02', '09:30') */
const at = (md: string, hm: string) => `2026-${md}T${hm}:00+08:00`

/** 建立項目；rank 預設為自己的時段 */
function item(
  id: string,
  md: string,
  start: string,
  end: string,
  rank: number = WEEK_RANK.own,
  endMd = md,
): WeekLayoutItem {
  return { id, startAt: at(md, start), endAt: at(endMd, end), rank }
}

const dayOf = (layout: ReturnType<typeof layoutWeek>, key: string) =>
  layout.days.find((d) => d.dateKey === key)!

const blockOf = (layout: ReturnType<typeof layoutWeek>, key: string, id: string) =>
  dayOf(layout, key).blocks.find((b) => b.id === id)

describe.each(ZONES)('週檢視排法（執行環境時區 $tz）', ({ tz, offset }) => {
  beforeAll(() => {
    process.env.TZ = tz
  })

  afterAll(() => {
    if (ORIGINAL_TZ === undefined) delete process.env.TZ
    else process.env.TZ = ORIGINAL_TZ
  })

  it('確實切到這個時區', () => {
    expect(new Date('2026-12-02T04:00:00Z').getTimezoneOffset()).toBe(offset)
  })

  it('不重疊的項目各佔整欄，放在台灣日期那一天', () => {
    const layout = layoutWeek(
      [item('a', '12-02', '09:00', '10:00'), item('b', '12-02', '12:00', '13:00')],
      { days: WEEK },
    )
    expect(dayOf(layout, '2026-12-02').blocks).toEqual([
      { id: 'a', startMin: 540, endMin: 600, column: 0, columns: 1, hasMore: false },
      { id: 'b', startMin: 720, endMin: 780, column: 0, columns: 1, hasMore: false },
    ])
    expect(dayOf(layout, '2026-12-02').more).toEqual([])
    // 其他天沒有東西
    expect(layout.days.filter((d) => d.blocks.length > 0).map((d) => d.dateKey)).toEqual([
      '2026-12-02',
    ])
    expect(layout.allDay).toEqual([])
  })

  it('台灣 12/02 00:30 的項目（UTC 還在 12/01）算 12/02', () => {
    const layout = layoutWeek([item('a', '12-02', '00:30', '01:30')], { days: WEEK })
    expect(blockOf(layout, '2026-12-02', 'a')).toMatchObject({ startMin: 30, endMin: 90 })
    expect(dayOf(layout, '2026-12-01').blocks).toEqual([])
  })

  it('兩個重疊的左右並排', () => {
    const layout = layoutWeek(
      [item('a', '12-02', '10:00', '11:00'), item('b', '12-02', '10:30', '11:30')],
      { days: WEEK },
    )
    expect(blockOf(layout, '2026-12-02', 'a')).toMatchObject({
      column: 0,
      columns: 2,
      hasMore: false,
    })
    expect(blockOf(layout, '2026-12-02', 'b')).toMatchObject({
      column: 1,
      columns: 2,
      hasMore: false,
    })
  })

  it('結束＝另一個的開始不算重疊，各佔整欄', () => {
    const layout = layoutWeek(
      [item('a', '12-02', '09:00', '10:00'), item('b', '12-02', '10:00', '11:00')],
      { days: WEEK },
    )
    expect(blockOf(layout, '2026-12-02', 'a')).toMatchObject({ column: 0, columns: 1 })
    expect(blockOf(layout, '2026-12-02', 'b')).toMatchObject({ column: 0, columns: 1 })
  })

  it('同時間三個：留兩個並排，其餘收成 +1，位置在被收起來的項目開始的時間', () => {
    const layout = layoutWeek(
      [
        item('a', '12-02', '10:00', '11:00'),
        item('b', '12-02', '10:00', '11:00'),
        item('c', '12-02', '10:30', '11:30'),
      ],
      { days: WEEK },
    )
    const day = dayOf(layout, '2026-12-02')
    expect(day.blocks.map((b) => [b.id, b.column, b.columns, b.hasMore])).toEqual([
      ['a', 0, 2, true],
      ['b', 1, 2, true],
    ])
    expect(day.more).toEqual([
      { startMin: 630, endMin: 690, hiddenIds: ['c'], itemIds: ['a', 'b', 'c'] },
    ])
  })

  it('同時間五個：收成 +3；收起來的彼此重疊合成一個，範圍＝最早開始～最晚結束', () => {
    const layout = layoutWeek(
      [
        item('a', '12-02', '10:00', '11:00'),
        item('b', '12-02', '10:00', '11:00'),
        item('c', '12-02', '10:00', '10:30'),
        item('d', '12-02', '10:15', '11:00'),
        item('e', '12-02', '10:45', '12:00'),
      ],
      { days: WEEK },
    )
    const day = dayOf(layout, '2026-12-02')
    expect(day.blocks.map((b) => b.id)).toEqual(['a', 'b'])
    expect(day.more).toHaveLength(1)
    expect(day.more[0]).toEqual({
      startMin: 600,
      endMin: 720,
      hiddenIds: ['c', 'd', 'e'],
      itemIds: ['a', 'b', 'c', 'd', 'e'],
    })
  })

  it('收起來的彼此不重疊時分成兩個 +N，itemIds 只列那段時間重疊的', () => {
    // a 佔 10～12；b 10～11、c 11～12 佔第二欄；d 10～11、e 11～12 被收起來
    const layout = layoutWeek(
      [
        item('a', '12-02', '10:00', '12:00'),
        item('b', '12-02', '10:00', '11:00'),
        item('c', '12-02', '11:00', '12:00'),
        item('d', '12-02', '10:00', '11:00'),
        item('e', '12-02', '11:00', '12:00'),
      ],
      { days: WEEK },
    )
    const day = dayOf(layout, '2026-12-02')
    expect(day.blocks.map((b) => [b.id, b.column])).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 1],
    ])
    expect(day.more).toEqual([
      { startMin: 600, endMin: 660, hiddenIds: ['d'], itemIds: ['a', 'b', 'd'] },
      { startMin: 660, endMin: 720, hiddenIds: ['e'], itemIds: ['a', 'c', 'e'] },
    ])
  })

  it('挑選順序：活動 → 自己有預約 → 自己 → 別人', () => {
    const items = [
      item('other', '12-02', '10:00', '11:00', WEEK_RANK.other),
      item('own', '12-02', '10:00', '11:00', WEEK_RANK.own),
      item('booked', '12-02', '10:00', '11:00', WEEK_RANK.ownBooked),
      item('event', '12-02', '10:00', '11:00', WEEK_RANK.event),
    ]
    const layout = layoutWeek(items, { days: WEEK })
    const day = dayOf(layout, '2026-12-02')
    expect(day.blocks.map((b) => [b.id, b.column])).toEqual([
      ['event', 0],
      ['booked', 1],
    ])
    expect(day.more[0]!.hiddenIds).toEqual(['own', 'other'])
    expect(day.more[0]!.itemIds).toEqual(['event', 'booked', 'own', 'other'])

    // 只有自己與別人時：自己優先，兩個別人的依輸入順序
    const layout2 = layoutWeek(
      items.slice(0, 2).concat(item('x', '12-02', '10:00', '11:00', WEEK_RANK.other)),
      { days: WEEK },
    )
    expect(dayOf(layout2, '2026-12-02').blocks.map((b) => b.id)).toEqual(['own', 'other'])
  })

  it('同順位依開始時間，再依輸入順序', () => {
    const layout = layoutWeek(
      [
        item('late', '12-02', '10:30', '11:30'),
        item('first', '12-02', '10:00', '11:00'),
        item('second', '12-02', '10:00', '11:00'),
      ],
      { days: WEEK },
    )
    const day = dayOf(layout, '2026-12-02')
    expect(day.blocks.map((b) => b.id)).toEqual(['first', 'second'])
    expect(day.more[0]!.hiddenIds).toEqual(['late'])

    // 輸入順序對調：開始時間相同的兩個換位置，其餘不變
    const swapped = layoutWeek(
      [
        item('second', '12-02', '10:00', '11:00'),
        item('first', '12-02', '10:00', '11:00'),
        item('late', '12-02', '10:30', '11:30'),
      ],
      { days: WEEK },
    )
    const day2 = dayOf(swapped, '2026-12-02')
    expect(day2.blocks.map((b) => b.id)).toEqual(['second', 'first'])
    expect(day2.more).toEqual(day.more.map((m) => ({ ...m, itemIds: ['second', 'first', 'late'] })))
  })

  it('非整點：09:30 開始 → startMin 570', () => {
    const layout = layoutWeek([item('a', '12-02', '09:30', '11:00')], { days: WEEK })
    expect(blockOf(layout, '2026-12-02', 'a')).toMatchObject({ startMin: 570, endMin: 660 })
  })

  it('短於 30 分鐘的至少畫 30 分鐘高，重疊判斷也用畫出來的範圍', () => {
    const layout = layoutWeek(
      [item('a', '12-02', '10:00', '10:10'), item('b', '12-02', '10:20', '11:00')],
      { days: WEEK },
    )
    expect(blockOf(layout, '2026-12-02', 'a')).toMatchObject({
      startMin: 600,
      endMin: 630,
      column: 0,
      columns: 2,
    })
    expect(blockOf(layout, '2026-12-02', 'b')).toMatchObject({ column: 1, columns: 2 })
  })

  it('沒有更早或更晚的項目時顯示 08:00～22:00', () => {
    const layout = layoutWeek([item('a', '12-02', '09:00', '10:00')], { days: WEEK })
    expect([layout.startHour, layout.endHour]).toEqual([8, 22])
    expect([WEEK_LAYOUT_DEFAULTS.startHour, WEEK_LAYOUT_DEFAULTS.endHour]).toEqual([8, 22])
  })

  it('比 08:00 早開始或比 22:00 晚結束時，往外擴到那個整點', () => {
    const layout = layoutWeek(
      [item('early', '12-01', '06:30', '07:30'), item('late', '12-04', '22:00', '22:20')],
      { days: WEEK },
    )
    // 22:00～22:20 畫成 30 分鐘高 → 22:30 → 擴到 23:00
    expect([layout.startHour, layout.endHour]).toEqual([6, 23])
  })

  it('長度 ≥ 24 小時的放最上面一列；跨出這一週的部分夾住索引', () => {
    const layout = layoutWeek(
      [
        item('two-days', '12-02', '10:00', '18:00', WEEK_RANK.event, '12-03'),
        item('from-last-week', '11-28', '09:00', '12:00', WEEK_RANK.event, '12-01'),
        item('to-next-week', '12-05', '09:00', '12:00', WEEK_RANK.event, '12-09'),
        item('outside', '11-20', '09:00', '12:00', WEEK_RANK.event, '11-25'),
      ],
      { days: WEEK },
    )
    const byId = Object.fromEntries(layout.allDay.map((a) => [a.id, a]))
    expect(byId['two-days']).toMatchObject({ startIndex: 2, endIndex: 3 })
    expect(byId['from-last-week']).toMatchObject({ startIndex: 0, endIndex: 1 })
    expect(byId['to-next-week']).toMatchObject({ startIndex: 5, endIndex: 6 })
    expect(byId['outside']).toBeUndefined()
    // 互不重疊，都在第一列
    expect(layout.allDay.map((a) => a.lane)).toEqual([0, 0, 0])
    // 不會出現在時間格裡，也不影響顯示的時間範圍
    expect(layout.days.every((d) => d.blocks.length === 0)).toBe(true)
    expect([layout.startHour, layout.endHour]).toEqual([8, 22])
  })

  it('最上面一列：剛好 24 小時、結束在 00:00 算到前一天；日期重疊的分到不同列', () => {
    const layout = layoutWeek(
      [
        item('a', '12-02', '00:00', '00:00', WEEK_RANK.event, '12-04'),
        item('b', '12-03', '10:00', '10:00', WEEK_RANK.event, '12-04'),
        item('c', '12-04', '00:00', '00:00', WEEK_RANK.event, '12-05'),
      ],
      { days: WEEK },
    )
    const byId = Object.fromEntries(layout.allDay.map((a) => [a.id, a]))
    expect(byId['a']).toMatchObject({ startIndex: 2, endIndex: 3, lane: 0 })
    expect(byId['b']).toMatchObject({ startIndex: 3, endIndex: 4, lane: 1 })
    expect(byId['c']).toMatchObject({ startIndex: 4, endIndex: 4, lane: 0 })
  })

  it('短於 24 小時但跨過午夜的切成兩段，兩天各畫一段', () => {
    const layout = layoutWeek([item('a', '12-02', '23:30', '00:30', WEEK_RANK.own, '12-03')], {
      days: WEEK,
    })
    expect(blockOf(layout, '2026-12-02', 'a')).toMatchObject({ startMin: 1410, endMin: 1440 })
    expect(blockOf(layout, '2026-12-03', 'a')).toMatchObject({ startMin: 0, endMin: 30 })
    expect(layout.allDay).toEqual([])
    expect([layout.startHour, layout.endHour]).toEqual([0, 24])
  })

  it('跨過午夜的項目只有一段在範圍內時，另一段丟掉', () => {
    const layout = layoutWeek([item('a', '11-29', '23:00', '01:00', WEEK_RANK.own, '11-30')], {
      days: WEEK,
    })
    expect(blockOf(layout, '2026-11-30', 'a')).toMatchObject({ startMin: 0, endMin: 60 })
    expect(layout.days.flatMap((d) => d.blocks)).toHaveLength(1)
  })

  it('結束在隔天 00:00 算當天，不算跨天', () => {
    const layout = layoutWeek([item('a', '12-02', '23:00', '00:00', WEEK_RANK.own, '12-03')], {
      days: WEEK,
    })
    expect(blockOf(layout, '2026-12-02', 'a')).toMatchObject({ startMin: 1380, endMin: 1440 })
    expect(dayOf(layout, '2026-12-03').blocks).toEqual([])
    expect(layout.endHour).toBe(24)
  })

  it('完全不在範圍內的項目忽略', () => {
    const layout = layoutWeek([item('a', '12-08', '10:00', '11:00')], { days: WEEK })
    expect(layout.days.flatMap((d) => d.blocks)).toEqual([])
    expect(layout.allDay).toEqual([])
  })

  it('maxColumns: 3 時三個並排，第四個才收起來', () => {
    const items = ['a', 'b', 'c', 'd'].map((id) => item(id, '12-02', '10:00', '11:00'))
    const layout = layoutWeek(items, { days: WEEK, maxColumns: 3 })
    const day = dayOf(layout, '2026-12-02')
    expect(day.blocks.map((b) => [b.id, b.column, b.columns, b.hasMore])).toEqual([
      ['a', 0, 3, true],
      ['b', 1, 3, true],
      ['c', 2, 3, true],
    ])
    expect(day.more[0]!.hiddenIds).toEqual(['d'])

    const three = layoutWeek(items.slice(0, 3), { days: WEEK, maxColumns: 3 })
    expect(dayOf(three, '2026-12-02').more).toEqual([])
    expect(dayOf(three, '2026-12-02').blocks.every((b) => b.columns === 3 && !b.hasMore)).toBe(true)
  })

  it('days 只有 1 天：其他天的項目忽略，跨天項目的索引都是 0', () => {
    const layout = layoutWeek(
      [
        item('today', '12-02', '10:00', '11:00'),
        item('tomorrow', '12-03', '10:00', '11:00'),
        item('long', '12-01', '10:00', '10:00', WEEK_RANK.event, '12-04'),
      ],
      { days: ['2026-12-02'] },
    )
    expect(layout.days).toHaveLength(1)
    expect(layout.days[0]!.blocks.map((b) => b.id)).toEqual(['today'])
    expect(layout.allDay).toEqual([{ id: 'long', startIndex: 0, endIndex: 0, lane: 0 }])
  })
})
