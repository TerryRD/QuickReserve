import { format } from 'date-fns'
import { formatTaipeiMonthDayTime, formatTaipeiTime, taipeiDateKey } from '@/lib/taipei-time'
import SlotPopover from './slot-popover'
import EventPopover from './event-popover'
import { SLOT_BLOCKED_BADGE, SLOT_STATUS_BADGE, slotEventBlock } from './slot-status-badge'
import { eventSpansDays, type CalendarEventDisplay } from './calendar-events'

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
  /** 擋住這個時段的活動名稱；沒被擋是 null 或沒給 */
  blockedByEventTitle?: string | null
}

/** 一天裡的一列：時段或活動 */
type Row =
  | { kind: 'slot'; slot: SlotDisplay }
  /** continued：在顯示範圍之前就開始、延續進來的活動 */
  | { kind: 'event'; event: CalendarEventDisplay; continued: boolean }

const rowStartMs = (r: Row) =>
  new Date(r.kind === 'slot' ? r.slot.startAt : r.event.startAt).getTime()

export default function CalendarListView({
  slots,
  showMemberLabel,
  events = [],
  rangeStartKey,
}: {
  slots: SlotDisplay[]
  showMemberLabel: boolean
  /** 這段期間的活動；跨天的放在開始的那一天 */
  events?: CalendarEventDisplay[]
  /**
   * 目前顯示範圍的第一天（台灣日期）。在這之前就開始、延續進來的活動放在這一天，
   * 時間欄寫「（續）-結束的日期時間」。沒給就一律放在開始的那一天。
   */
  rangeStartKey?: string
}) {
  if (slots.length === 0 && events.length === 0) {
    return (
      <div className="rounded-xl border border-dashed bg-card p-10 text-center text-sm text-muted-foreground">
        本週尚無時段
      </div>
    )
  }

  // 依台灣日期分組（活動放在開始的那一天）
  const byDay: Record<string, Row[]> = {}
  const add = (key: string, row: Row) => {
    byDay[key] = byDay[key] ?? []
    byDay[key].push(row)
  }
  for (const s of slots) add(taipeiDateKey(s.startAt), { kind: 'slot', slot: s })
  for (const e of events) {
    const startKey = taipeiDateKey(e.startAt)
    const continued = !!rangeStartKey && startKey < rangeStartKey
    add(continued ? rangeStartKey! : startKey, { kind: 'event', event: e, continued })
  }
  const sortedKeys = Object.keys(byDay).sort()

  return (
    <div className="space-y-4">
      {sortedKeys.map((key) => {
        // 依開始時間混排；同時間活動排在時段前面（其餘照原本的次序）
        const list = byDay[key]!.slice().sort(
          (a, b) =>
            rowStartMs(a) - rowStartMs(b) || (a.kind === b.kind ? 0 : a.kind === 'event' ? -1 : 1),
        )
        const date = new Date(key + 'T00:00:00')
        return (
          <section key={key} className="rounded-xl border bg-card">
            <header className="border-b bg-muted/30 px-4 py-2">
              <div className="text-sm font-semibold">
                {format(date, 'M/d')}{' '}
                <span className="text-xs font-normal text-muted-foreground">
                  {format(date, 'EEEE')}
                </span>
              </div>
            </header>
            <ul className="divide-y">
              {list.map((row) =>
                row.kind === 'slot' ? (
                  <SlotRow
                    key={`slot:${row.slot.id}`}
                    slot={row.slot}
                    showMemberLabel={showMemberLabel}
                  />
                ) : (
                  <EventRow
                    key={`event:${row.event.id}`}
                    event={row.event}
                    continued={row.continued}
                  />
                ),
              )}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

function SlotRow({ slot: s, showMemberLabel }: { slot: SlotDisplay; showMemberLabel: boolean }) {
  const timeLabel = `${formatTaipeiTime(s.startAt)}-${formatTaipeiTime(s.endAt)}`
  // 被活動擋住：沒人預約的小標改成「不開放預約」；有預約的照舊，名稱前加 ⚠（與不可用事件共用一個）
  const block = slotEventBlock(s)
  const badge = block?.kind === 'empty' ? SLOT_BLOCKED_BADGE : SLOT_STATUS_BADGE[s.status]
  const warnTitle = s.conflictReason ?? (block?.kind === 'booked' ? block.hint : null)
  return (
    <SlotPopover slot={s} timeLabel={timeLabel}>
      <li
        data-slot-id={s.id}
        title={block?.hint}
        className={`flex cursor-pointer items-center gap-3 px-4 py-2.5 transition hover:bg-muted/30 ${s.conflictReason ? 'bg-amber-50/40' : ''}`}
      >
        <div className="w-24 font-mono text-xs text-muted-foreground">{timeLabel}</div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1 truncate text-sm font-medium">
            {warnTitle && <span title={warnTitle}>⚠</span>}
            {s.serviceName ?? '時段'}
            {s.maxCapacity > 1 && (
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                {s.bookingCount}/{s.maxCapacity}
              </span>
            )}
          </div>
          {(showMemberLabel || s.customerName) && (
            <div className="mt-0.5 truncate text-xs text-muted-foreground">
              {showMemberLabel && <span>{s.memberLabel}</span>}
              {showMemberLabel && s.customerName && <span> · </span>}
              {s.customerName && <span>學員：{s.customerName}</span>}
            </div>
          )}
        </div>
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}>
          {badge.label}
        </span>
      </li>
    </SlotPopover>
  )
}

function EventRow({ event: e, continued }: { event: CalendarEventDisplay; continued: boolean }) {
  // 跨天的活動：時間欄寫出結束的日期時間
  const endLabel = eventSpansDays(e) ? formatTaipeiMonthDayTime(e.endAt) : formatTaipeiTime(e.endAt)
  return (
    <EventPopover event={e} nativeButton={false}>
      <li
        data-testid="list-event"
        data-event-id={e.id}
        className="flex cursor-pointer items-center gap-3 border-l-[3px] border-l-amber-800 bg-amber-50 px-4 py-2.5 text-amber-950 transition hover:bg-amber-100/70"
      >
        <div className="w-24 font-mono text-xs text-amber-900/80" data-testid="list-event-time">
          {/* 延續進來的活動：開始時間寫「（續）」 */}
          <span>{continued ? '（續）' : formatTaipeiTime(e.startAt)}-</span>
          <span className="whitespace-nowrap">{endLabel}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1 truncate text-sm font-medium">
            {e.title}
            <span className="rounded bg-white/70 px-1.5 py-0.5 text-[10px] text-amber-900">
              {e.seatsTaken}/{e.capacity}
            </span>
          </div>
          {e.hostLabels.length > 0 && (
            <div className="mt-0.5 truncate text-xs text-amber-900/80">
              帶活動：{e.hostLabels.join('、')}
            </div>
          )}
        </div>
        <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-medium text-amber-950">
          活動
        </span>
      </li>
    </EventPopover>
  )
}
