'use client'

import type React from 'react'
import { useState, useTransition, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import WeekGrid, { type WeekGridEvent } from './week-grid'
import CalendarListView from './list-view'
import MonthView from './month-view'
import ViewTabs from './view-tabs'
import type { SlotRosterEntry } from './slot-roster'
import type { ViewerRole } from './slot-popover-rules'
import EventPopover from './event-popover'
import type { CalendarEventDisplay } from './calendar-events'

type View = 'week' | 'list' | 'month'

type SlotDisplay = {
  id: string
  startAt: string
  endAt: string
  status: 'available' | 'pending' | 'booked' | 'cancelled'
  serviceName: string | null
  memberLabel: string
  memberId: string
  isOwn: boolean
  customerName: string | null
  bookingId: string | null
  conflictReason: string | null
  bookingCount: number
  maxCapacity: number
  /** 擋住這個時段的活動名稱（週檢視讀）；沒被擋是 null */
  blockedByEventTitle?: string | null
  // 以下只有時段視窗（slot-popover.tsx）讀，三個檢視原樣往下傳；都是選填（時段視窗沒收到時有合理的預設行為）
  viewerRole?: ViewerRole
  roster?: SlotRosterEntry[]
  activeCount?: number
  minAttendance?: number
  formedAt?: string | null
  hasBookingHistory?: boolean
  cancelDeadlineHours?: number
}

export default function CalendarPanel({
  initialView,
  weekStart,
  monthAnchor,
  slots,
  showMemberLabel,
  events = [],
  eventsLoadFailed = false,
}: {
  initialView: View
  /** 該週週一的台灣日期，例：2026-11-30 */
  weekStart: string
  /** 月檢視要顯示的月份第一天（台灣日期 yyyy-MM-01）。 */
  monthAnchor: string
  slots: SlotDisplay[]
  showMemberLabel: boolean
  /** 這段期間的活動（活動功能沒開時是空的） */
  events?: CalendarEventDisplay[]
  /** 活動或統計讀取失敗：時段照常顯示，上方加一條提示 */
  eventsLoadFailed?: boolean
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [view, setView] = useState<View>(initialView)
  const [, startTransition] = useTransition()

  // FR-119: on small viewports the week grid is unreadable — auto-switch to list
  // (which scans well on phones) once on mount when week is the initial view.
  useEffect(() => {
    if (typeof window === 'undefined') return
    if (window.matchMedia('(max-width: 640px)').matches && view === 'week') {
      setView('list')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function syncUrl(nextView: View) {
    const usp = new URLSearchParams(searchParams.toString())
    if (nextView === 'week') usp.delete('view')
    else usp.set('view', nextView)
    const qs = usp.toString()
    startTransition(() => {
      router.replace(`/calendar${qs ? `?${qs}` : ''}`, { scroll: false })
    })
  }

  function onViewChange(next: View) {
    setView(next)
    syncUrl(next)
  }

  // 週檢視（含「+N」清單）點活動時開活動對話框
  const eventsById = new Map(events.map((e) => [e.id, e]))
  const renderEvent = (e: WeekGridEvent, trigger: React.ReactElement) => {
    const full = eventsById.get(e.id)
    return full ? <EventPopover event={full}>{trigger}</EventPopover> : trigger
  }

  return (
    <div className="space-y-4">
      {eventsLoadFailed && (
        <div
          role="alert"
          data-testid="calendar-events-load-error"
          className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
        >
          目前無法取得活動資料，行事曆上可能少了活動
        </div>
      )}

      <ViewTabs current={view} onChange={onViewChange} />

      {view === 'week' && (
        <WeekGrid
          weekStart={weekStart}
          slots={slots}
          showMemberLabel={showMemberLabel}
          daysCount={7}
          events={events}
          renderEvent={renderEvent}
        />
      )}
      {view === 'list' && (
        <CalendarListView
          slots={slots}
          showMemberLabel={showMemberLabel}
          events={events}
          // 抓的是一週的資料時，顯示範圍從這一週第一天開始（月檢視抓的是整個月曆格，不收攏）
          rangeStartKey={initialView === 'month' ? undefined : weekStart}
        />
      )}
      {view === 'month' && <MonthView monthAnchor={monthAnchor} slots={slots} events={events} />}
    </div>
  )
}
