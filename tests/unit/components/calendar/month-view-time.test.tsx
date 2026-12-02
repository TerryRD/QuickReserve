import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import MonthView from '@/app/(tenant)/calendar/month-view'
import { EVENT_LONG, EVENT_SHORT, SLOTS, ZONES } from './fixtures'

// 點某一天跳到列表時用來檢查網址
const push = vi.hoisted(() => vi.fn())

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push, refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

const ORIGINAL_TZ = process.env.TZ

describe.each(ZONES)('行事曆月檢視（執行環境時區 $tz）', ({ tz, offset }) => {
  beforeAll(() => {
    process.env.TZ = tz
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  afterAll(() => {
    if (ORIGINAL_TZ === undefined) delete process.env.TZ
    else process.env.TZ = ORIGINAL_TZ
  })

  it('確實切到這個時區', () => {
    expect(new Date('2026-12-02T04:00:00Z').getTimezoneOffset()).toBe(offset)
  })

  it('兩筆時段都算在 12/02，12/03 沒有時段', () => {
    render(<MonthView monthAnchor="2026-12-01" slots={SLOTS} />)
    expect(screen.getByRole('button', { name: '2026-12-02 — 2 個時段' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '2026-12-03 — 0 個時段' })).toBeInTheDocument()
  })

  it('「今天」是台灣的今天：UTC 12/02 10:00（台灣 18:00）標在 12/02', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-02T10:00:00Z'))
    render(<MonthView monthAnchor="2026-12-01" slots={SLOTS} />)
    const todayCell = screen.getByRole('button', { name: /^2026-12-02 / })
    const nextCell = screen.getByRole('button', { name: /^2026-12-03 / })
    expect(todayCell.querySelector('.bg-accent')).not.toBeNull()
    expect(nextCell.querySelector('.bg-accent')).toBeNull()
  })

  // ---------- 活動（E2） ----------

  const eventMark = (dateKey: string) =>
    document.querySelector(`[data-testid="month-event-count"][data-date="${dateKey}"]`)

  it('有活動的那一天（台灣日期）多一個「活動」標記，有幾場寫幾場', () => {
    const second = { ...EVENT_SHORT, id: 'event-2' }
    render(<MonthView monthAnchor="2026-12-01" slots={SLOTS} events={[EVENT_SHORT, second]} />)
    expect(eventMark('2026-12-02')!.textContent).toBe('活動 2')
    expect(eventMark('2026-12-01')).toBeNull()
    expect(eventMark('2026-12-03')).toBeNull()
    expect(
      screen.getByRole('button', { name: '2026-12-02 — 2 個時段、2 場活動' }),
    ).toBeInTheDocument()
  })

  it('跨天的活動：經過的每一天都標', () => {
    render(<MonthView monthAnchor="2026-12-01" slots={[]} events={[EVENT_LONG]} />)
    expect(eventMark('2026-12-02')!.textContent).toBe('活動 1')
    expect(eventMark('2026-12-03')!.textContent).toBe('活動 1')
    expect(eventMark('2026-12-04')).toBeNull()
  })

  it('只有活動、沒有時段的日子也能點，點了跳到那一週的列表', () => {
    push.mockClear()
    render(<MonthView monthAnchor="2026-12-01" slots={[]} events={[EVENT_SHORT]} />)
    const cell = screen.getByRole('button', { name: '2026-12-02 — 0 個時段、1 場活動' })
    expect(cell).not.toBeDisabled()
    fireEvent.click(cell)
    expect(push).toHaveBeenCalledWith('/calendar?view=list&week=2026-12-02')
    // 沒有時段也沒有活動的日子照舊不能點
    expect(screen.getByRole('button', { name: '2026-12-03 — 0 個時段' })).toBeDisabled()
  })

  it('沒傳活動時跟原本一樣，沒有「活動」標記', () => {
    render(<MonthView monthAnchor="2026-12-01" slots={SLOTS} />)
    expect(document.querySelector('[data-testid="month-event-count"]')).toBeNull()
  })
})
