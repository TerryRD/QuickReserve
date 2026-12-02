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
})
