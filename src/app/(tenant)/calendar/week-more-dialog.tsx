'use client'

import type React from 'react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { formatTaipeiDateTime, formatTaipeiTime } from '@/lib/taipei-time'
import SlotPopover from './slot-popover'
import type { SlotDisplay, WeekGridEvent } from './week-grid'

/** 「+N」清單裡的一列：時段或活動 */
export type WeekMoreEntry =
  | { kind: 'slot'; slot: SlotDisplay }
  | { kind: 'event'; event: WeekGridEvent }

// 狀態小標：與 list-view.tsx 的 STATUS_BADGE 相同（第二處使用，先各自宣告）
const STATUS_BADGE: Record<SlotDisplay['status'], { label: string; cls: string }> = {
  available: { label: '可預約', cls: 'bg-blue-100 text-blue-800' },
  pending: { label: '待確認', cls: 'bg-amber-100 text-amber-800' },
  booked: { label: '已預約', cls: 'bg-emerald-100 text-emerald-800' },
  cancelled: { label: '已取消', cls: 'bg-slate-200 text-slate-600' },
}

const ROW_CLASS =
  'flex w-full items-center gap-3 rounded-lg bg-muted/40 px-3 py-2 text-left text-sm transition hover:bg-muted'

export default function WeekMoreDialog({
  at,
  entries,
  renderEvent,
  children,
}: {
  /** 「+N」所在的時間點（標題用） */
  at: Date
  /** 那段時間重疊的全部項目（含已顯示的），已排好順序 */
  entries: WeekMoreEntry[]
  renderEvent?: (event: WeekGridEvent, trigger: React.ReactElement) => React.ReactNode
  children: React.ReactNode
}) {
  return (
    <Dialog>
      <DialogTrigger render={children as React.ReactElement} />
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {formatTaipeiDateTime(at)} 的全部項目（{entries.length}）
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-2 py-2" data-testid="week-more-list">
          {entries.map((entry) =>
            entry.kind === 'slot' ? (
              <SlotRow key={`slot:${entry.slot.id}`} slot={entry.slot} />
            ) : (
              <EventRow
                key={`event:${entry.event.id}`}
                event={entry.event}
                renderEvent={renderEvent}
              />
            ),
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function SlotRow({ slot: s }: { slot: SlotDisplay }) {
  const timeLabel = `${formatTaipeiTime(s.startAt)}-${formatTaipeiTime(s.endAt)}`
  const badge = STATUS_BADGE[s.status]
  return (
    <SlotPopover slot={s} timeLabel={timeLabel}>
      <button type="button" className={ROW_CLASS}>
        <span className="w-24 shrink-0 font-mono text-xs text-muted-foreground">{timeLabel}</span>
        <span className="min-w-0 flex-1 truncate">
          {s.conflictReason && <span title={s.conflictReason}>⚠ </span>}
          {s.serviceName ?? '時段'}・{s.memberLabel}
        </span>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}>
          {badge.label}
        </span>
      </button>
    </SlotPopover>
  )
}

function EventRow({
  event,
  renderEvent,
}: {
  event: WeekGridEvent
  renderEvent?: (event: WeekGridEvent, trigger: React.ReactElement) => React.ReactNode
}) {
  const trigger = (
    <button type="button" className={ROW_CLASS}>
      <span className="w-24 shrink-0 font-mono text-xs text-muted-foreground">
        {formatTaipeiTime(event.startAt)}-{formatTaipeiTime(event.endAt)}
      </span>
      <span className="min-w-0 flex-1 truncate">
        <b>活動</b>　{event.title}
      </span>
    </button>
  )
  return <>{renderEvent ? renderEvent(event, trigger) : trigger}</>
}
