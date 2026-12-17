import { cleanup, render } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import CalendarListView from '@/app/(tenant)/calendar/list-view'
import { EVENT_LONG, EVENT_SHORT, SLOTS, ZONES } from './fixtures'

vi.mock('@/app/(tenant)/calendar/slot-popover', () => ({
  default: ({ children, timeLabel }: { children: React.ReactNode; timeLabel: string }) => (
    <div data-testid="slot" data-time={timeLabel}>
      {children}
    </div>
  ),
}))

const ORIGINAL_TZ = process.env.TZ

describe.each(ZONES)('行事曆清單檢視（執行環境時區 $tz）', ({ tz, offset }) => {
  beforeAll(() => {
    process.env.TZ = tz
  })

  afterEach(() => cleanup())

  afterAll(() => {
    if (ORIGINAL_TZ === undefined) delete process.env.TZ
    else process.env.TZ = ORIGINAL_TZ
  })

  it('確實切到這個時區', () => {
    expect(new Date('2026-12-02T04:00:00Z').getTimezoneOffset()).toBe(offset)
  })

  it('兩筆都歸在台灣 12/2 那一天，時間以台灣時間顯示', () => {
    const { container } = render(<CalendarListView slots={SLOTS} showMemberLabel={false} />)
    const sections = container.querySelectorAll('section')
    expect(sections).toHaveLength(1)
    expect(sections[0]!.querySelector('header')!.textContent).toMatch(/^12\/2 /)
    const labels = Array.from(sections[0]!.querySelectorAll('[data-testid="slot"]')).map((el) =>
      el.getAttribute('data-time'),
    )
    expect(labels).toEqual(['12:00-13:00', '19:00-20:00'])
  })

  // ---------- 活動（E2） ----------

  it('沒有時段也沒有活動：顯示「本週尚無時段」', () => {
    const { container } = render(<CalendarListView slots={[]} showMemberLabel={false} />)
    expect(container.textContent).toContain('本週尚無時段')
  })

  it('活動與時段依開始時間混排，活動的列寫明「活動」、教練與人數', () => {
    const { container } = render(
      <CalendarListView slots={SLOTS} events={[EVENT_SHORT]} showMemberLabel={false} />,
    )
    const sections = container.querySelectorAll('section')
    expect(sections).toHaveLength(1)
    const rows = Array.from(sections[0]!.querySelectorAll('li'))
    expect(rows).toHaveLength(3)
    // 台灣 10:00 的活動排在 12:00、19:00 的時段前面
    expect(rows[0]!.dataset.testid).toBe('list-event')
    expect(rows[0]!.dataset.eventId).toBe('event-short')
    expect(rows[0]!.textContent).toContain('10:00-12:00')
    expect(rows[0]!.textContent).toContain('新春桌球體驗營')
    expect(rows[0]!.textContent).toContain('10/12')
    expect(rows[0]!.textContent).toContain('帶活動：我')
    expect(rows[0]!.textContent).toContain('活動')
    expect(rows[1]!.dataset.testid).toBeUndefined()
  })

  it('跨天的活動：出現在開始的那一天，時間欄寫出結束的日期時間', () => {
    const { container } = render(
      <CalendarListView slots={[]} events={[EVENT_LONG]} showMemberLabel={false} />,
    )
    const sections = container.querySelectorAll('section')
    expect(sections).toHaveLength(1)
    expect(sections[0]!.querySelector('header')!.textContent).toMatch(/^12\/2 /)
    expect(sections[0]!.querySelector('[data-testid="list-event-time"]')!.textContent).toBe(
      '10:00-12/03 18:00',
    )
  })

  it('這一週只有活動、沒有時段：不顯示「本週尚無時段」，活動照常列出', () => {
    const { container } = render(
      <CalendarListView slots={[]} events={[EVENT_SHORT]} showMemberLabel={false} />,
    )
    expect(container.textContent).not.toContain('本週尚無時段')
    expect(container.querySelectorAll('[data-testid="list-event"]')).toHaveLength(1)
  })

  it('沒傳活動時跟原本一樣，沒有活動的列', () => {
    const { container } = render(<CalendarListView slots={SLOTS} showMemberLabel={false} />)
    expect(container.querySelector('[data-testid="list-event"]')).toBeNull()
  })

  it('從上一週延續進來的活動：放在這一週的第一天、排在最前面，時間欄寫「（續）-結束的日期時間」', () => {
    // 台灣 11/29（上一週日）10:00～12/01 18:00；這一週從 11/30 開始
    const continued = {
      ...EVENT_LONG,
      id: 'event-continued',
      startAt: '2026-11-29T10:00:00+08:00',
      endAt: '2026-12-01T18:00:00+08:00',
    }
    const earlyMonday = {
      ...SLOTS[0]!,
      id: 'slot-monday',
      startAt: '2026-11-30T08:00:00+08:00',
      endAt: '2026-11-30T09:00:00+08:00',
    }
    const { container } = render(
      <CalendarListView
        slots={[earlyMonday]}
        events={[continued]}
        showMemberLabel={false}
        rangeStartKey="2026-11-30"
      />,
    )
    const sections = container.querySelectorAll('section')
    // 沒有上一週（11/29）的區塊
    expect(sections).toHaveLength(1)
    expect(sections[0]!.querySelector('header')!.textContent).toMatch(/^11\/30 /)
    const rows = Array.from(sections[0]!.querySelectorAll('li'))
    expect(rows[0]!.dataset.eventId).toBe('event-continued')
    expect(rows[0]!.querySelector('[data-testid="list-event-time"]')!.textContent).toBe(
      '（續）-12/01 18:00',
    )
  })

  it('延續到下一週的活動：維持放在開始的那一天，寫出結束的日期時間', () => {
    // 台灣 12/06（這一週日）10:00～12/08 18:00
    const intoNextWeek = {
      ...EVENT_LONG,
      id: 'event-next',
      startAt: '2026-12-06T10:00:00+08:00',
      endAt: '2026-12-08T18:00:00+08:00',
    }
    const { container } = render(
      <CalendarListView
        slots={[]}
        events={[intoNextWeek]}
        showMemberLabel={false}
        rangeStartKey="2026-11-30"
      />,
    )
    const sections = container.querySelectorAll('section')
    expect(sections).toHaveLength(1)
    expect(sections[0]!.querySelector('header')!.textContent).toMatch(/^12\/6 /)
    expect(sections[0]!.querySelector('[data-testid="list-event-time"]')!.textContent).toBe(
      '10:00-12/08 18:00',
    )
  })

  it('在這一週開始的活動不受顯示範圍影響', () => {
    const { container } = render(
      <CalendarListView
        slots={[]}
        events={[EVENT_LONG]}
        showMemberLabel={false}
        rangeStartKey="2026-11-30"
      />,
    )
    expect(container.querySelector('[data-testid="list-event-time"]')!.textContent).toBe(
      '10:00-12/03 18:00',
    )
  })
})

/** 被活動擋住的時段（擋時段畫面示意圖第 3 項） */
describe('清單檢視：活動期間的時段', () => {
  afterEach(() => cleanup())

  const row = (container: HTMLElement, id: string) =>
    container.querySelector<HTMLElement>(`li[data-slot-id="${id}"]`)!

  it('沒人預約 → 小標改成灰色「不開放預約」，沒有 ⚠', () => {
    const slot = { ...SLOTS[0]!, blockedByEventTitle: '新春桌球體驗營' }
    const { container } = render(<CalendarListView slots={[slot]} showMemberLabel={false} />)
    const li = row(container, 'slot-noon')
    expect(li.textContent).toContain('不開放預約')
    expect(li.textContent).not.toContain('可預約')
    expect(li.textContent).not.toContain('⚠')
    expect(li.title).toBe('活動期間不開放預約（新春桌球體驗營）')
  })

  it('活動前就有的預約 → 小標照舊，名稱前加 ⚠', () => {
    const slot = {
      ...SLOTS[0]!,
      status: 'booked' as const,
      bookingCount: 1,
      blockedByEventTitle: '新春桌球體驗營',
    }
    const { container } = render(<CalendarListView slots={[slot]} showMemberLabel={false} />)
    const li = row(container, 'slot-noon')
    expect(li.textContent).toContain('已預約')
    expect(li.textContent).not.toContain('不開放預約')
    const warn = li.querySelector<HTMLElement>('span[title]')!
    expect(warn.textContent).toBe('⚠')
    expect(warn.title).toBe('活動期間不再開放新的預約；已有的預約照常有效（新春桌球體驗營）')
  })

  it('同時撞到不可用事件 → 只有一個 ⚠', () => {
    const slot = {
      ...SLOTS[0]!,
      status: 'booked' as const,
      bookingCount: 1,
      conflictReason: '出國',
      blockedByEventTitle: '新春桌球體驗營',
    }
    const { container } = render(<CalendarListView slots={[slot]} showMemberLabel={false} />)
    expect(row(container, 'slot-noon').textContent!.match(/⚠/g)).toHaveLength(1)
  })
})
