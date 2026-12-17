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
import { SLOT_BLOCKED_BADGE, SLOT_STATUS_BADGE, slotEventBlock } from './slot-status-badge'
import type { SlotDisplay, WeekGridEvent } from './week-grid'

/** 「+N」清單裡的一列：時段或活動 */
export type WeekMoreEntry =
  | { kind: 'slot'; slot: SlotDisplay }
  | { kind: 'event'; event: WeekGridEvent }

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
  // 被活動擋住：沒人預約的小標改成「不開放預約」；有預約的照舊，名稱前加 ⚠（與不可用事件共用一個）
  const block = slotEventBlock(s)
  const badge = block?.kind === 'empty' ? SLOT_BLOCKED_BADGE : SLOT_STATUS_BADGE[s.status]
  const warnTitle = s.conflictReason ?? (block?.kind === 'booked' ? block.hint : null)
  return (
    <SlotPopover slot={s} timeLabel={timeLabel}>
      <button
        type="button"
        className={ROW_CLASS}
        data-testid="week-more-slot"
        data-slot-id={s.id}
        title={block?.hint}
      >
        <span className="w-24 shrink-0 font-mono text-xs text-muted-foreground">{timeLabel}</span>
        <span className="min-w-0 flex-1 truncate">
          {warnTitle && <span title={warnTitle}>⚠ </span>}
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
  // 示意圖 E9b：「活動　名稱・帶活動的教練・N/上限」，沒給的欄位不寫
  const extras = [
    event.hostLabels?.length ? event.hostLabels.join('、') : null,
    event.seatsTaken !== undefined && event.capacity !== undefined
      ? `${event.seatsTaken}/${event.capacity}`
      : null,
  ].filter((x): x is string => !!x)
  const trigger = (
    <button
      type="button"
      className={ROW_CLASS}
      data-testid="week-more-event"
      data-event-id={event.id}
    >
      <span className="w-24 shrink-0 font-mono text-xs text-muted-foreground">
        {formatTaipeiTime(event.startAt)}-{formatTaipeiTime(event.endAt)}
      </span>
      <span className="min-w-0 flex-1 truncate">
        <b>活動</b>　{[event.title, ...extras].join('・')}
      </span>
    </button>
  )
  return <>{renderEvent ? renderEvent(event, trigger) : trigger}</>
}
