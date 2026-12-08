import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import WeekGrid, { HOUR_PX } from '@/app/(tenant)/calendar/week-grid'
import { CROWDED_SLOTS, LONG_EVENT, MIDNIGHT_SLOT, SLOTS, ZONES } from './fixtures'

vi.mock('@/app/(tenant)/calendar/slot-popover', () => ({
  default: ({ children, timeLabel }: { children: React.ReactNode; timeLabel: string }) => (
    <div data-testid="slot" data-time={timeLabel}>
      {children}
    </div>
  ),
}))

const ORIGINAL_TZ = process.env.TZ

/** 某一天（台灣日期）的那一欄 */
function dayColumn(container: HTMLElement, dateKey: string) {
  const col = container.querySelector<HTMLElement>(
    `[data-testid="week-day"][data-date="${dateKey}"]`,
  )
  expect(col, `找不到 ${dateKey} 那一欄`).not.toBeNull()
  return col!
}

/** 某一欄裡的時段方塊 */
function slotsIn(col: HTMLElement, slotId?: string) {
  const selector = slotId
    ? `[data-testid="week-slot"][data-slot-id="${slotId}"]`
    : '[data-testid="week-slot"]'
  return Array.from(col.querySelectorAll<HTMLElement>(selector))
}

/** 顯示範圍從 startHour 起算，某個台灣時間（分鐘）對應的 top（含上方 1px 縫） */
const topOf = (minutes: number, startHour = 8) =>
  `${((minutes - startHour * 60) / 60) * HOUR_PX + 1}px`

describe.each(ZONES)('行事曆週檢視（執行環境時區 $tz）', ({ tz, offset }) => {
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

  it('欄位標題是 11/30（週一）起的 7 天', () => {
    const { container } = render(
      <WeekGrid weekStart="2026-11-30" slots={SLOTS} showMemberLabel={false} />,
    )
    const grid = container.querySelector('.grid')!
    const headers = Array.from(grid.children)
      .slice(1, 8)
      .map((c) => c.textContent)
    expect(headers).toEqual([
      'Mon11/30',
      'Tue12/01',
      'Wed12/02',
      'Thu12/03',
      'Fri12/04',
      'Sat12/05',
      'Sun12/06',
    ])
  })

  it('台灣 12:00 與 19:00 的時段畫在 12/02 那一欄，位置與高度對應實際時間', () => {
    const { container } = render(
      <WeekGrid weekStart="2026-11-30" slots={SLOTS} showMemberLabel={false} />,
    )
    const col = dayColumn(container, '2026-12-02')
    const [noon] = slotsIn(col, 'slot-noon')
    const [night] = slotsIn(col, 'slot-night')
    // 範圍 08:00～22:00：12:00 在第 4 小時、19:00 在第 11 小時；一小時高、上下各留 1px
    expect(noon!.style.top).toBe(topOf(12 * 60))
    expect(noon!.style.height).toBe(`${HOUR_PX - 2}px`)
    expect(night!.style.top).toBe(topOf(19 * 60))
    // 起訖都寫
    expect(noon!.textContent).toContain('12:00-13:00')
    expect(night!.textContent).toContain('19:00-20:00')
    expect(
      Array.from(container.querySelectorAll('[data-testid="slot"]')).map((el) =>
        el.getAttribute('data-time'),
      ),
    ).toEqual(['12:00-13:00', '19:00-20:00'])
    // 隔天（12/03）欄不能出現這兩筆
    expect(slotsIn(dayColumn(container, '2026-12-03'))).toHaveLength(0)
    expect(container.querySelectorAll('[data-testid="week-slot"]')).toHaveLength(2)
    // 沒有更早或更晚的時段：刻度是 08:00～21:00 共 14 格
    expect(col.style.height).toBe(`${14 * HOUR_PX}px`)
  })

  it('跨過午夜的時段在兩天各畫一段，範圍自動擴到 00:00～24:00', () => {
    const { container } = render(
      <WeekGrid weekStart="2026-11-30" slots={[MIDNIGHT_SLOT]} showMemberLabel={false} />,
    )
    const [first] = slotsIn(dayColumn(container, '2026-12-02'), 'slot-midnight')
    const [second] = slotsIn(dayColumn(container, '2026-12-03'), 'slot-midnight')
    expect(first!.style.top).toBe(topOf(23 * 60 + 30, 0))
    expect(first!.style.height).toBe(`${HOUR_PX / 2 - 2}px`)
    expect(second!.style.top).toBe(topOf(0, 0))
    expect(second!.style.height).toBe(`${HOUR_PX / 2 - 2}px`)
    // 兩段寫的都是整個時段的起訖
    expect(first!.textContent).toContain('23:30-00:30')
    expect(second!.textContent).toContain('23:30-00:30')
    expect(dayColumn(container, '2026-12-02').style.height).toBe(`${24 * HOUR_PX}px`)
  })

  it('20 分鐘的時段畫 30 分鐘高，名稱與時間寫在同一行；一小時的分兩行', () => {
    const short = {
      ...SLOTS[0]!,
      id: 'slot-short',
      startAt: '2026-12-02T14:00:00+08:00',
      endAt: '2026-12-02T14:20:00+08:00',
    }
    const { container } = render(
      <WeekGrid weekStart="2026-11-30" slots={[...SLOTS, short]} showMemberLabel={false} />,
    )
    const col = dayColumn(container, '2026-12-02')
    const [block] = slotsIn(col, 'slot-short')
    expect(block!.style.top).toBe(topOf(14 * 60))
    expect(block!.style.height).toBe(`${HOUR_PX / 2 - 2}px`)
    expect(block!.children).toHaveLength(1)
    expect(block!.textContent).toContain('14:00-14:20')
    const [noon] = slotsIn(col, 'slot-noon')
    expect(noon!.children).toHaveLength(2)
  })

  it('同時間兩個左右並排，各佔半欄', () => {
    const { container } = render(
      <WeekGrid weekStart="2026-11-30" slots={CROWDED_SLOTS.slice(1)} showMemberLabel={false} />,
    )
    const col = dayColumn(container, '2026-12-02')
    const [booked] = slotsIn(col, 'slot-booked')
    const [own] = slotsIn(col, 'slot-own')
    // 有預約的排前面（左邊）
    expect(booked!.style.left).toBe('calc(0% + 1px)')
    expect(own!.style.left).toBe('calc(50% + 1px)')
    expect(own!.style.width).toBe('calc(50% - 2px)')
    expect(booked!.style.top).toBe(own!.style.top)
    expect(container.querySelector('[data-testid="week-more"]')).toBeNull()
  })

  it('同時間三個：留兩個，其餘收成「+1」，點開列出全部', () => {
    const { container } = render(
      <WeekGrid weekStart="2026-11-30" slots={CROWDED_SLOTS} showMemberLabel />,
    )
    const col = dayColumn(container, '2026-12-02')
    expect(slotsIn(col).map((el) => el.dataset.slotId)).toEqual(['slot-booked', 'slot-own'])
    const more = col.querySelector<HTMLElement>('[data-testid="week-more"]')!
    expect(more.textContent).toBe('+1')
    expect(more.getAttribute('aria-label')).toBe('還有 1 個項目')
    expect(more.style.top).toBe(topOf(10 * 60))

    fireEvent.click(more)
    expect(screen.getByText('12/02（三）10:00 的全部項目（3）')).toBeTruthy()
    const list = screen.getByTestId('week-more-list')
    expect(list.textContent).toContain('一對一課程・陳教練')
    expect(list.textContent).toContain('已預約')
    expect(list.textContent).toContain('可預約')
  })

  it('沒有跨天的項目時，最上面那一列不顯示', () => {
    const { container } = render(
      <WeekGrid weekStart="2026-11-30" slots={SLOTS} showMemberLabel={false} />,
    )
    expect(container.querySelector('[data-testid="week-all-day"]')).toBeNull()
    expect(container.textContent).not.toContain('跨天')
  })

  it('有 ≥ 24 小時的活動時，最上面那一列出現並橫跨那幾天', () => {
    const { container } = render(
      <WeekGrid
        weekStart="2026-11-30"
        slots={SLOTS}
        events={[LONG_EVENT]}
        showMemberLabel={false}
      />,
    )
    const row = container.querySelector<HTMLElement>('[data-testid="week-all-day"]')!
    expect(row).not.toBeNull()
    const event = row.querySelector<HTMLElement>('[data-testid="week-event"]')!
    expect(event.textContent).toContain('冬季兩日集訓')
    // 12/02（第 3 欄）到 12/03（第 4 欄）
    expect(event.style.gridColumn).toBe('3 / 5')
    // 時間格裡不會再畫一次
    expect(container.querySelectorAll('[data-testid="week-event"]')).toHaveLength(1)
  })

  it('活動有給 renderEvent 時交給它畫', () => {
    const shortEvent = {
      id: 'event-short',
      title: '新春桌球體驗營',
      startAt: '2026-12-02T10:00:00+08:00',
      endAt: '2026-12-02T12:00:00+08:00',
    }
    render(
      <WeekGrid
        weekStart="2026-11-30"
        slots={[]}
        events={[shortEvent]}
        showMemberLabel={false}
        renderEvent={(e, trigger) => (
          <div data-testid="event-wrapper" data-id={e.id}>
            {trigger}
          </div>
        )}
      />,
    )
    const wrapper = screen.getByTestId('event-wrapper')
    expect(wrapper.dataset.id).toBe('event-short')
    const block = screen.getByTestId('week-event')
    expect(block.textContent).toContain('10:00-12:00')
    expect(block.style.top).toBe(topOf(10 * 60))
    expect(block.style.height).toBe(`${2 * HOUR_PX - 2}px`)
  })

  it('daysCount={1} 時只有一天', () => {
    const { container } = render(
      <WeekGrid weekStart="2026-12-02" slots={SLOTS} showMemberLabel={false} daysCount={1} />,
    )
    const days = container.querySelectorAll<HTMLElement>('[data-testid="week-day"]')
    expect(Array.from(days).map((d) => d.dataset.date)).toEqual(['2026-12-02'])
    expect(slotsIn(days[0]!)).toHaveLength(2)
    const grid = container.querySelector('.grid')!
    expect(grid.children[1]!.textContent).toBe('Wed12/02')
  })
})
