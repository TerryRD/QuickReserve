import type React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import WeekGrid, { HOUR_PX, type WeekGridEvent } from '@/app/(tenant)/calendar/week-grid'
import EventPopover from '@/app/(tenant)/calendar/event-popover'
import type { CalendarEventDisplay } from '@/app/(tenant)/calendar/calendar-events'
import { CROWDED_SLOTS, EVENT_LONG, EVENT_MIDNIGHT, EVENT_SHORT, SLOTS, ZONES } from './fixtures'

vi.mock('@/app/(tenant)/calendar/slot-popover', () => ({
  default: ({ children, timeLabel }: { children: React.ReactNode; timeLabel: string }) => (
    <div data-testid="slot" data-time={timeLabel}>
      {children}
    </div>
  ),
}))

const ORIGINAL_TZ = process.env.TZ

function dayColumn(container: HTMLElement, dateKey: string) {
  const col = container.querySelector<HTMLElement>(
    `[data-testid="week-day"][data-date="${dateKey}"]`,
  )
  expect(col, `找不到 ${dateKey} 那一欄`).not.toBeNull()
  return col!
}

const eventsIn = (el: HTMLElement, id?: string) =>
  Array.from(
    el.querySelectorAll<HTMLElement>(
      id ? `[data-testid="week-event"][data-event-id="${id}"]` : '[data-testid="week-event"]',
    ),
  )

const topOf = (minutes: number, startHour = 8) =>
  `${((minutes - startHour * 60) / 60) * HOUR_PX + 1}px`

/** 跟行事曆頁一樣：點活動開活動對話框 */
function withPopover(events: CalendarEventDisplay[]) {
  const byId = new Map(events.map((e) => [e.id, e]))
  return (e: WeekGridEvent, trigger: React.ReactElement) => (
    <EventPopover event={byId.get(e.id)!}>{trigger}</EventPopover>
  )
}

describe.each(ZONES)('週檢視上的活動（執行環境時區 $tz）', ({ tz, offset }) => {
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

  it('台灣 12/02 10:00-12:00 的活動畫在 12/02 那一欄，內容有教練、名稱、時間、人數', () => {
    const { container } = render(
      <WeekGrid weekStart="2026-11-30" slots={[]} events={[EVENT_SHORT]} showMemberLabel={false} />,
    )
    const [block] = eventsIn(dayColumn(container, '2026-12-02'), 'event-short')
    expect(block!.style.top).toBe(topOf(10 * 60))
    expect(block!.style.height).toBe(`${2 * HOUR_PX - 2}px`)
    expect(block!.querySelector('[data-testid="week-event-hosts"]')!.textContent).toBe('我')
    expect(block!.textContent).toContain('新春桌球體驗營')
    expect(block!.textContent).toContain('10:00-12:00')
    expect(block!.querySelector('[data-testid="week-event-seats"]')!.textContent).toBe('10/12')
    // 其他天沒有
    expect(eventsIn(dayColumn(container, '2026-12-01'))).toHaveLength(0)
    expect(eventsIn(dayColumn(container, '2026-12-03'))).toHaveLength(0)
  })

  it('高度不夠（30 分鐘）時只顯示名稱', () => {
    const short = {
      ...EVENT_SHORT,
      id: 'event-30',
      startAt: '2026-12-02T14:00:00+08:00',
      endAt: '2026-12-02T14:30:00+08:00',
    }
    const { container } = render(
      <WeekGrid weekStart="2026-11-30" slots={[]} events={[short]} showMemberLabel={false} />,
    )
    const [block] = eventsIn(dayColumn(container, '2026-12-02'), 'event-30')
    expect(block!.children).toHaveLength(1)
    expect(block!.textContent).toBe('新春桌球體驗營')
  })

  it('跨過午夜（不到 24 小時）切成兩段畫在兩天，不放最上面一列', () => {
    const { container } = render(
      <WeekGrid
        weekStart="2026-11-30"
        slots={[]}
        events={[EVENT_MIDNIGHT]}
        showMemberLabel={false}
      />,
    )
    expect(container.querySelector('[data-testid="week-all-day"]')).toBeNull()
    const [first] = eventsIn(dayColumn(container, '2026-12-02'), 'event-midnight')
    const [second] = eventsIn(dayColumn(container, '2026-12-03'), 'event-midnight')
    expect(first!.style.top).toBe(topOf(23 * 60, 0))
    expect(first!.style.height).toBe(`${HOUR_PX - 2}px`)
    expect(second!.style.top).toBe(topOf(0, 0))
    expect(second!.style.height).toBe(`${HOUR_PX - 2}px`)
    expect(first!.textContent).toContain('23:00-01:00')
    expect(second!.textContent).toContain('陳教練')
  })

  it('滿 24 小時放在最上面一列，寫教練、名稱、起訖、人數', () => {
    const { container } = render(
      <WeekGrid weekStart="2026-11-30" slots={SLOTS} events={[EVENT_LONG]} showMemberLabel />,
    )
    const row = container.querySelector<HTMLElement>('[data-testid="week-all-day"]')!
    const [block] = eventsIn(row, 'event-camp')
    expect(block!.style.gridColumn).toBe('3 / 5')
    expect(block!.textContent).toContain('陳教練')
    expect(block!.textContent).toContain('冬季兩日集訓')
    expect(block!.textContent).toContain('12/02 10:00–12/03 18:00')
    expect(block!.textContent).toContain('10/12')
    expect(container.querySelectorAll('[data-testid="week-event"]')).toHaveLength(1)
  })

  it('活動排在同時間的時段前面（左邊）', () => {
    const event = {
      ...EVENT_SHORT,
      startAt: '2026-12-02T10:00:00+08:00',
      endAt: '2026-12-02T11:00:00+08:00',
    }
    const { container } = render(
      <WeekGrid
        weekStart="2026-11-30"
        slots={[CROWDED_SLOTS[2]!]}
        events={[event]}
        showMemberLabel={false}
      />,
    )
    const col = dayColumn(container, '2026-12-02')
    const [block] = eventsIn(col, 'event-short')
    const slot = col.querySelector<HTMLElement>('[data-slot-id="slot-booked"]')!
    expect(block!.style.left).toBe('calc(0% + 1px)')
    expect(slot.style.left).toBe('calc(50% + 1px)')
  })

  it('同時間超過 2 個：活動一定留在畫面上，不會被收進「+N」', () => {
    const event = {
      ...EVENT_SHORT,
      startAt: '2026-12-02T10:00:00+08:00',
      endAt: '2026-12-02T11:00:00+08:00',
    }
    const { container } = render(
      <WeekGrid
        weekStart="2026-11-30"
        slots={CROWDED_SLOTS}
        // 活動放在最後傳進去，也不影響它的順位
        events={[event]}
        showMemberLabel
      />,
    )
    const col = dayColumn(container, '2026-12-02')
    expect(eventsIn(col, 'event-short')).toHaveLength(1)
    const more = col.querySelector<HTMLElement>('[data-testid="week-more"]')!
    expect(more.textContent).toBe('+2')

    // 「+N」清單列出全部（活動在第一列），寫教練與人數
    fireEvent.click(more)
    const list = screen.getByTestId('week-more-list')
    const rows = Array.from(list.querySelectorAll('button'))
    expect(rows).toHaveLength(4)
    expect(rows[0]!.dataset.testid).toBe('week-more-event')
    expect(rows[0]!.textContent).toContain('活動　新春桌球體驗營・我・10/12')
  })

  it('點活動方塊開活動對話框', () => {
    render(
      <WeekGrid
        weekStart="2026-11-30"
        slots={[]}
        events={[EVENT_SHORT]}
        showMemberLabel={false}
        renderEvent={withPopover([EVENT_SHORT])}
      />,
    )
    fireEvent.click(screen.getByTestId('week-event'))
    const dialog = screen.getByTestId('event-popover')
    expect(dialog.dataset.eventId).toBe('event-short')
    expect(dialog.textContent).toContain('新春桌球體驗營')
  })

  it('「+N」清單裡的活動列點了也開活動對話框', () => {
    const event = {
      ...EVENT_SHORT,
      startAt: '2026-12-02T10:00:00+08:00',
      endAt: '2026-12-02T11:00:00+08:00',
    }
    render(
      <WeekGrid
        weekStart="2026-11-30"
        slots={CROWDED_SLOTS}
        events={[event]}
        showMemberLabel
        renderEvent={withPopover([event])}
      />,
    )
    fireEvent.click(screen.getByTestId('week-more'))
    fireEvent.click(screen.getByTestId('week-more-event'))
    expect(screen.getByTestId('event-popover').dataset.eventId).toBe('event-short')
  })

  it('自己帶的活動排在別人帶的前面', () => {
    const other = { ...EVENT_SHORT, id: 'event-other', isOwnHost: false, hostLabels: ['陳教練'] }
    const own = { ...EVENT_SHORT, id: 'event-own' }
    const { container } = render(
      <WeekGrid weekStart="2026-11-30" slots={[]} events={[other, own]} showMemberLabel={false} />,
    )
    const col = dayColumn(container, '2026-12-02')
    expect(eventsIn(col, 'event-own')[0]!.style.left).toBe('calc(0% + 1px)')
    expect(eventsIn(col, 'event-other')[0]!.style.left).toBe('calc(50% + 1px)')
  })
})

/** 被活動擋住的時段（示意圖 E9b） */
describe('週檢視：活動期間的時段', () => {
  afterEach(() => cleanup())

  const slotButton = (container: HTMLElement, id: string) =>
    container.querySelector<HTMLElement>(`[data-testid="week-slot"][data-slot-id="${id}"]`)!

  it('沒人預約 → 斜線灰底、寫「不開放預約」，滑上去看得到活動名稱', () => {
    const slot = { ...SLOTS[0]!, blockedByEventTitle: '新春桌球體驗營' }
    const { container } = render(
      <WeekGrid weekStart="2026-11-30" slots={[slot]} showMemberLabel={false} />,
    )
    const btn = slotButton(container, 'slot-noon')
    expect(btn.dataset.blocked).toBe('true')
    expect(btn.title).toBe('活動期間不開放預約（新春桌球體驗營）')
    expect(btn.style.background).toContain('repeating-linear-gradient')
    expect(btn.className).toContain('border-l-neutral-400')
    expect(btn.className).not.toContain('bg-blue-50')
    expect(btn.textContent).toContain('不開放預約')
    expect(btn.textContent).not.toContain('12:00-13:00')
    expect(btn.textContent).not.toContain('⚠')
  })

  it('活動前就有的預約 → 顏色照狀態、加 ⚠，時間照寫', () => {
    const slot = {
      ...SLOTS[0]!,
      status: 'booked' as const,
      bookingCount: 1,
      blockedByEventTitle: '新春桌球體驗營',
    }
    const { container } = render(
      <WeekGrid weekStart="2026-11-30" slots={[slot]} showMemberLabel={false} />,
    )
    const btn = slotButton(container, 'slot-noon')
    expect(btn.dataset.blocked).toBeUndefined()
    expect(btn.title).toBe('活動期間不再開放新的預約；已有的預約照常有效（新春桌球體驗營）')
    expect(btn.className).toContain('bg-emerald-50')
    expect(btn.className).toContain('ring-amber-400')
    expect(btn.textContent).toContain('⚠')
    expect(btn.textContent).toContain('12:00-13:00')
    expect(btn.textContent).not.toContain('不開放預約')
  })

  it('「+N」清單：沒人預約的小標改成「不開放預約」；有預約的小標照舊、名稱前加 ⚠', () => {
    const event = {
      ...EVENT_SHORT,
      startAt: '2026-12-02T10:00:00+08:00',
      endAt: '2026-12-02T11:00:00+08:00',
    }
    const slots = CROWDED_SLOTS.map((s) =>
      s.isOwn ? { ...s, blockedByEventTitle: '新春桌球體驗營' } : s,
    )
    render(<WeekGrid weekStart="2026-11-30" slots={slots} events={[event]} showMemberLabel />)
    fireEvent.click(screen.getByTestId('week-more'))
    const rowOf = (id: string) =>
      document.querySelector<HTMLElement>(`[data-testid="week-more-slot"][data-slot-id="${id}"]`)!
    const empty = rowOf('slot-own')
    expect(empty.textContent).toContain('不開放預約')
    expect(empty.textContent).not.toContain('可預約')
    expect(empty.textContent).not.toContain('⚠')
    expect(empty.title).toBe('活動期間不開放預約（新春桌球體驗營）')
    const booked = rowOf('slot-booked')
    expect(booked.textContent).toContain('已預約')
    expect(booked.textContent!.match(/⚠/g)).toHaveLength(1)
    expect(booked.querySelector<HTMLElement>('span[title]')!.title).toBe(
      '活動期間不再開放新的預約；已有的預約照常有效（新春桌球體驗營）',
    )
    // 別的教練的時段不受影響
    expect(rowOf('slot-other').textContent).toContain('可預約')
  })

  it('沒被擋 → 跟原本一樣', () => {
    const { container } = render(
      <WeekGrid weekStart="2026-11-30" slots={[SLOTS[0]!]} showMemberLabel={false} />,
    )
    const btn = slotButton(container, 'slot-noon')
    expect(btn.dataset.blocked).toBeUndefined()
    expect(btn.title).toBe('')
    expect(btn.className).toContain('bg-blue-50')
    expect(btn.className).not.toContain('ring-amber-400')
    expect(btn.textContent).toContain('12:00-13:00')
  })
})
