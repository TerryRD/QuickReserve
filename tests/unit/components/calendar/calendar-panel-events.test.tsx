import type React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import CalendarPanel from '@/app/(tenant)/calendar/calendar-panel'
import { EVENT_LONG, EVENT_SHORT, SLOTS } from './fixtures'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock('@/app/(tenant)/calendar/slot-popover', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

afterEach(() => cleanup())

function renderPanel(props: Partial<React.ComponentProps<typeof CalendarPanel>> = {}) {
  return render(
    <CalendarPanel
      initialView="week"
      weekStart="2026-11-30"
      monthAnchor="2026-12-01"
      slots={SLOTS}
      showMemberLabel={false}
      {...props}
    />,
  )
}

describe('行事曆：活動的接線', () => {
  it('沒有傳活動（開關沒開）：畫面上沒有任何活動、沒有提示', () => {
    const { container } = renderPanel()
    expect(container.querySelector('[data-testid="week-event"]')).toBeNull()
    expect(screen.queryByTestId('calendar-events-load-error')).toBeNull()
    expect(container.querySelectorAll('[data-testid="week-slot"]')).toHaveLength(2)
  })

  it('活動讀取失敗：上方有提示，時段照常顯示', () => {
    const { container } = renderPanel({ eventsLoadFailed: true })
    const alert = screen.getByTestId('calendar-events-load-error')
    expect(alert.getAttribute('role')).toBe('alert')
    expect(alert.textContent).toBe('目前無法取得活動資料，行事曆上可能少了活動')
    expect(container.querySelectorAll('[data-testid="week-slot"]')).toHaveLength(2)
  })

  it('點週檢視的活動：對話框寫名稱、時間、帶活動的教練、狀態、人數、候補與待核對，兩顆按鈕，沒有刪除', () => {
    renderPanel({ events: [EVENT_SHORT] })
    fireEvent.click(screen.getByTestId('week-event'))
    const dialog = screen.getByTestId('event-popover')
    const text = dialog.textContent!
    expect(text).toContain('新春桌球體驗營')
    expect(text).toContain('12/02（三）10:00-12:00')
    expect(text).toContain('帶活動的教練我')
    expect(text).toContain('狀態開放報名')
    expect(text).toContain('報名人數10 / 12')
    expect(text).toContain('候補 2 筆・待核對 1 筆')
    expect(within(dialog).getByTestId('event-popover-roster').getAttribute('href')).toBe(
      '/events/event-short',
    )
    expect(within(dialog).getByTestId('event-popover-roster').textContent).toBe('看名單')
    expect(within(dialog).getByTestId('event-popover-edit').getAttribute('href')).toBe(
      '/events/event-short/edit',
    )
    expect(within(dialog).getByTestId('event-popover-edit').textContent).toBe('編輯活動')
    expect(text).not.toContain('刪除')
  })

  it('跨天的活動：對話框的時間寫出兩端的日期；停止報名照寫', () => {
    renderPanel({ events: [EVENT_LONG] })
    fireEvent.click(screen.getByTestId('week-event'))
    const text = screen.getByTestId('event-popover').textContent!
    expect(text).toContain('12/02（三）10:00-12/03（四）18:00')
    expect(text).toContain('帶活動的教練陳教練')
    expect(text).toContain('狀態停止報名')
  })

  it('列表檢視：點活動的列開同一個對話框', () => {
    renderPanel({ initialView: 'list', events: [EVENT_SHORT] })
    fireEvent.click(screen.getByTestId('list-event'))
    expect(screen.getByTestId('event-popover').dataset.eventId).toBe('event-short')
  })

  it('已結束的活動：對話框的狀態寫「已結束」（用伺服器端算好的文字）', () => {
    renderPanel({ events: [{ ...EVENT_SHORT, statusLabel: '已結束' }] })
    fireEvent.click(screen.getByTestId('week-event'))
    expect(screen.getByTestId('event-popover').textContent).toContain('狀態已結束')
  })

  it('列表檢視：上一週延續進來的活動放在這一週（週一）', () => {
    const continued = {
      ...EVENT_LONG,
      startAt: '2026-11-29T10:00:00+08:00',
      endAt: '2026-12-01T18:00:00+08:00',
    }
    const { container } = renderPanel({ initialView: 'list', slots: [], events: [continued] })
    const header = container.querySelector('section header')!
    expect(header.textContent).toMatch(/^11\/30 /)
    expect(screen.getByTestId('list-event-time').textContent).toBe('（續）-12/01 18:00')
  })

  it('月檢視：有活動的那天有「活動」標記', () => {
    renderPanel({ initialView: 'month', events: [EVENT_SHORT] })
    expect(screen.getByTestId('month-event-count').dataset.date).toBe('2026-12-02')
  })
})
