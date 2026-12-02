'use client'

// 行事曆上點活動跳出的對話框（示意圖 E9）。樣式照時段的對話框（slot-popover.tsx）。
// 沒有「刪除」：取消活動要到活動頁填原因。Owner 與助教都看得到兩顆按鈕。
import type React from 'react'
import Link from 'next/link'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { buttonVariants } from '@/components/ui/button'
import { EVENT_STATUS_LABEL } from '@/lib/events/event-terms'
import { formatEventTime, type CalendarEventDisplay } from './calendar-events'

// 開放報名用綠色；停止報名、已結束用灰色
const statusClass = (label: string) =>
  label === EVENT_STATUS_LABEL.open
    ? 'bg-emerald-100 text-emerald-900'
    : 'bg-slate-200 text-slate-700'

const ROW_CLASS = 'flex items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2'

export default function EventPopover({
  event,
  children,
  nativeButton = true,
}: {
  event: CalendarEventDisplay
  children: React.ReactNode
  /** 觸發的元素不是 <button>（例如列表的 <li>）時傳 false */
  nativeButton?: boolean
}) {
  return (
    <Dialog>
      <DialogTrigger render={children as React.ReactElement} nativeButton={nativeButton} />
      <DialogContent className="max-w-md" data-testid="event-popover" data-event-id={event.id}>
        <DialogHeader>
          <DialogTitle>
            <span className="font-display italic">{event.title}</span>
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3 py-2">
          <div className={ROW_CLASS}>
            <span className="shrink-0 text-sm text-muted-foreground">時間</span>
            <span className="text-right font-mono text-sm font-medium">
              {formatEventTime(event)}
            </span>
          </div>
          <div className={ROW_CLASS}>
            <span className="shrink-0 text-sm text-muted-foreground">帶活動的教練</span>
            <span className="text-right text-sm font-medium">
              {event.hostLabels.length > 0 ? event.hostLabels.join('、') : '—'}
            </span>
          </div>
          <div className={ROW_CLASS}>
            <span className="text-sm text-muted-foreground">狀態</span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ${statusClass(event.statusLabel)}`}
            >
              {event.statusLabel}
            </span>
          </div>
          <div className={ROW_CLASS}>
            <span className="text-sm text-muted-foreground">報名人數</span>
            <span className="text-sm font-medium">
              {event.seatsTaken} / {event.capacity}
            </span>
          </div>
          <div className={ROW_CLASS}>
            <span className="text-sm text-muted-foreground">候補・待核對</span>
            <span className="text-sm font-medium">
              候補 {event.waitlistCount} 筆・待核對 {event.toVerifyCount} 筆
            </span>
          </div>
        </div>

        <DialogFooter>
          <Link
            href={`/events/${event.id}/edit`}
            data-testid="event-popover-edit"
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            編輯活動
          </Link>
          <Link
            href={`/events/${event.id}`}
            data-testid="event-popover-roster"
            className="inline-flex items-center justify-center rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            看名單
          </Link>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
