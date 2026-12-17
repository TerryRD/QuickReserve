import type React from 'react'
import { format, parseISO } from 'date-fns'
import { formatTaipeiMonthDayTime, formatTaipeiTime, taipeiDayStart } from '@/lib/taipei-time'
import { addDaysKey } from '@/lib/date-key'
import {
  WEEK_RANK,
  layoutWeek,
  type WeekLayoutItem,
  type WeekMoreBlock,
} from '@/lib/calendar-week-layout'
import SlotPopover from './slot-popover'
import WeekMoreDialog, { type WeekMoreEntry } from './week-more-dialog'
import { slotEventBlock } from './slot-status-badge'

export type SlotDisplay = {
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
  /** 擋住這個時段的活動名稱（活動期間不開放預約）；沒被擋是 null 或沒給 */
  blockedByEventTitle?: string | null
}

/** 週檢視上的活動。id、時間、名稱以外的欄位沒給就不顯示 */
export type WeekGridEvent = {
  id: string
  startAt: string
  endAt: string
  title: string
  /** 帶活動的教練的顯示名稱 */
  hostLabels?: string[]
  /** 目前登入的人是帶活動的教練之一：同順位時排在別人帶的活動前面 */
  isOwnHost?: boolean
  /** 報名 N／上限 的 N（已佔名額） */
  seatsTaken?: number
  /** 報名 N／上限 的上限 */
  capacity?: number
}

const STATUS_BG: Record<SlotDisplay['status'], string> = {
  available: 'bg-blue-50 border-l-blue-500 text-blue-900',
  pending: 'bg-amber-50 border-l-amber-500 text-amber-900',
  booked: 'bg-emerald-50 border-l-emerald-500 text-emerald-900',
  cancelled: 'bg-slate-100 border-l-slate-400 opacity-60 text-slate-600',
}

const EVENT_CLASS = 'border border-amber-800 border-l-[3px] bg-amber-50 text-amber-950'

/** 活動期間不開放預約的空時段（示意圖 E9b 的斜線灰底）：顏色取代狀態色 */
const BLOCKED_CLASS = 'border-l-neutral-400 text-neutral-600'
const BLOCKED_BACKGROUND = 'repeating-linear-gradient(135deg, #f5f5f5 0 6px, #e8e8e8 6px 12px)'

/** 一小時的高度（px），跟舊版一格 min-h-12 一樣 */
export const HOUR_PX = 48
/** 左邊時間刻度欄寬（px） */
const TIME_COL_PX = 60
/** 7 天時每一欄的最小寬度（px），窄畫面改成橫向捲動 */
const DAY_COL_MIN_PX = 84
/** 方塊上下、左右各留的縫（px） */
const BLOCK_GAP_PX = 1
/** 有「+N」時右邊留給它的寬度（%） */
const MORE_WIDTH_PCT = 14
/** 最上面一列每一列的高度（px） */
const ALL_DAY_LANE_PX = 22
/** 畫出來短於這個長度（分鐘）的方塊放不下兩行字，改成名稱與時間寫在同一行 */
const COMPACT_BELOW_MINUTES = 45
const DAY_MS = 86400000

const timeRange = (startAt: string, endAt: string) =>
  `${formatTaipeiTime(startAt)}-${formatTaipeiTime(endAt)}`

type Entry = WeekMoreEntry

export default function WeekGrid({
  weekStart,
  slots,
  showMemberLabel,
  daysCount = 7,
  events = [],
  renderEvent,
}: {
  /** 第一天的台灣日期，例：2026-11-30 */
  weekStart: string
  slots: SlotDisplay[]
  showMemberLabel: boolean
  daysCount?: number
  events?: WeekGridEvent[]
  /** 點活動時要顯示什麼（例如活動對話框）；沒給就只畫方塊 */
  renderEvent?: (event: WeekGridEvent, trigger: React.ReactElement) => React.ReactNode
}) {
  const days = Array.from({ length: daysCount }, (_, i) => addDaysKey(weekStart, i))

  // 項目一律加上種類前綴，避免時段與活動的 id 撞在一起
  const entries = new Map<string, Entry>()
  const layoutItems: WeekLayoutItem[] = []
  // 自己帶的活動排在別人帶的前面（同順位、同開始時間時的次序；其餘照傳進來的順序）
  const orderedEvents = [
    ...events.filter((e) => e.isOwnHost),
    ...events.filter((e) => !e.isOwnHost),
  ]
  for (const e of orderedEvents) {
    const layoutId = `event:${e.id}`
    entries.set(layoutId, { kind: 'event', event: e })
    layoutItems.push({ id: layoutId, startAt: e.startAt, endAt: e.endAt, rank: WEEK_RANK.event })
  }
  // 別人的時段先依成員名稱排好，當作同順位、同開始時間時的次序
  // （用字碼比較而非 localeCompare：伺服器與瀏覽器的中文排序規則可能不同，會造成畫面不一致）
  const ownSlots = slots.filter((s) => s.isOwn)
  const otherSlots = slots
    .filter((s) => !s.isOwn)
    .sort((a, b) => (a.memberLabel < b.memberLabel ? -1 : a.memberLabel > b.memberLabel ? 1 : 0))
  for (const s of [...ownSlots, ...otherSlots]) {
    const layoutId = `slot:${s.id}`
    entries.set(layoutId, { kind: 'slot', slot: s })
    const rank = !s.isOwn
      ? WEEK_RANK.other
      : s.status === 'pending' || s.status === 'booked'
        ? WEEK_RANK.ownBooked
        : WEEK_RANK.own
    layoutItems.push({ id: layoutId, startAt: s.startAt, endAt: s.endAt, rank })
  }

  const layout = layoutWeek(layoutItems, { days })
  const hours = Array.from(
    { length: layout.endHour - layout.startHour },
    (_, i) => layout.startHour + i,
  )
  const bodyHeight = hours.length * HOUR_PX
  const toPx = (min: number) => ((min - layout.startHour * 60) / 60) * HOUR_PX
  const laneCount = layout.allDay.reduce((n, a) => Math.max(n, a.lane + 1), 0)

  const gridTemplateColumns =
    daysCount === 1
      ? `${TIME_COL_PX}px 1fr`
      : `${TIME_COL_PX}px repeat(${daysCount}, minmax(${DAY_COL_MIN_PX}px, 1fr))`

  const renderItem = (entry: Entry, key: string, style: React.CSSProperties, compact = false) =>
    entry.kind === 'slot' ? (
      <SlotBlock
        key={key}
        slot={entry.slot}
        style={style}
        showMemberLabel={showMemberLabel}
        compact={compact}
      />
    ) : (
      <EventBlock
        key={key}
        event={entry.event}
        style={style}
        renderEvent={renderEvent}
        compact={compact}
      />
    )

  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <div className="grid gap-px bg-border text-xs" style={{ gridTemplateColumns }}>
        <div className="bg-card p-2" />
        {days.map((d) => (
          <div key={d} className="bg-card p-2 text-center font-medium">
            {format(parseISO(d), 'EEE')}
            <br />
            <span className="text-muted-foreground">{format(parseISO(d), 'MM/dd')}</span>
          </div>
        ))}

        {laneCount > 0 && (
          <>
            <div className="bg-card p-1 text-right font-mono text-[10px] text-muted-foreground">
              跨天
            </div>
            <div
              data-testid="week-all-day"
              className="grid gap-px bg-card py-0.5"
              style={{
                gridColumn: '2 / -1',
                gridTemplateColumns: `repeat(${daysCount}, minmax(0, 1fr))`,
                gridAutoRows: `${ALL_DAY_LANE_PX}px`,
              }}
            >
              {layout.allDay.map((a) => {
                const entry = entries.get(a.id)!
                return renderItem(entry, a.id, {
                  position: 'relative',
                  gridColumn: `${a.startIndex + 1} / ${a.endIndex + 2}`,
                  gridRow: `${a.lane + 1}`,
                  margin: `0 ${BLOCK_GAP_PX}px`,
                })
              })}
            </div>
          </>
        )}

        <div className="relative bg-card" style={{ height: bodyHeight }}>
          {hours.map((h, i) => (
            <span
              key={h}
              className="absolute right-2 font-mono text-[10px] text-muted-foreground"
              style={{ top: i * HOUR_PX + 2 }}
            >
              {String(h).padStart(2, '0')}:00
            </span>
          ))}
        </div>
        {layout.days.map((day, dayIndex) => (
          <div
            key={day.dateKey}
            data-testid="week-day"
            data-date={day.dateKey}
            className="relative bg-card"
            style={{ height: bodyHeight }}
          >
            {hours.slice(1).map((h, i) => (
              <div
                key={h}
                aria-hidden
                className="absolute inset-x-0 border-t border-border/60"
                style={{ top: (i + 1) * HOUR_PX }}
              />
            ))}
            {day.blocks.map((b) => {
              const width = (b.hasMore ? 100 - MORE_WIDTH_PCT : 100) / b.columns
              return renderItem(
                entries.get(b.id)!,
                `${b.id}@${dayIndex}`,
                {
                  position: 'absolute',
                  top: toPx(b.startMin) + BLOCK_GAP_PX,
                  height: ((b.endMin - b.startMin) / 60) * HOUR_PX - BLOCK_GAP_PX * 2,
                  left: `calc(${width * b.column}% + ${BLOCK_GAP_PX}px)`,
                  width: `calc(${width}% - ${BLOCK_GAP_PX * 2}px)`,
                },
                b.endMin - b.startMin < COMPACT_BELOW_MINUTES,
              )
            })}
            {day.more.map((m) => (
              <MoreBlock
                key={`more-${m.startMin}`}
                more={m}
                dateKey={day.dateKey}
                entries={entries}
                top={toPx(m.startMin) + BLOCK_GAP_PX}
                height={((m.endMin - m.startMin) / 60) * HOUR_PX - BLOCK_GAP_PX * 2}
                renderEvent={renderEvent}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

function SlotBlock({
  slot: s,
  style,
  showMemberLabel,
  compact,
}: {
  slot: SlotDisplay
  style: React.CSSProperties
  showMemberLabel: boolean
  compact: boolean
}) {
  const label = timeRange(s.startAt, s.endAt)
  // 被活動擋住（示意圖 E9b）：沒人預約的改成斜線灰底、寫「不開放預約」；
  // 活動前就有的預約照常有效，顏色照狀態，加 ⚠ 提醒不再開放新的預約
  const block = slotEventBlock(s)
  const blockedEmpty = block?.kind === 'empty'
  const warn = !!s.conflictReason || block?.kind === 'booked'
  const blockedTitle = block?.hint
  const secondLine = blockedEmpty ? '不開放預約' : label
  return (
    <SlotPopover slot={s} timeLabel={label}>
      <button
        type="button"
        data-testid="week-slot"
        data-slot-id={s.id}
        data-blocked={blockedEmpty ? 'true' : undefined}
        title={blockedTitle}
        style={blockedEmpty ? { ...style, background: BLOCKED_BACKGROUND } : style}
        className={`group flex flex-col justify-start overflow-hidden rounded-sm border-l-2 px-1 py-0.5 text-left text-[10px] leading-tight transition hover:z-10 hover:shadow-sm ${blockedEmpty ? BLOCKED_CLASS : STATUS_BG[s.status]} ${!s.isOwn ? 'border-dashed opacity-90' : ''} ${warn ? 'ring-1 ring-amber-400' : ''}`}
      >
        <div className="flex items-center gap-1">
          {warn && <span title={s.conflictReason ?? blockedTitle}>⚠</span>}
          {showMemberLabel && (
            <span className="shrink-0 rounded bg-white/60 px-1 font-semibold">{s.memberLabel}</span>
          )}
          <span className="truncate">{s.serviceName ?? '時段'}</span>
          {compact && <span className="shrink-0 opacity-70">{secondLine}</span>}
        </div>
        {!compact && <div className="truncate opacity-70">{secondLine}</div>}
        {!compact && s.maxCapacity > 1 && (
          <div className="text-[9px] opacity-70">
            {s.bookingCount}/{s.maxCapacity}
          </div>
        )}
      </button>
    </SlotPopover>
  )
}

function EventBlock({
  event,
  style,
  renderEvent,
  compact,
}: {
  event: WeekGridEvent
  style: React.CSSProperties
  renderEvent?: (event: WeekGridEvent, trigger: React.ReactElement) => React.ReactNode
  compact: boolean
}) {
  // 放在最上面一列的（≥ 24 小時）寫日期＋時間，其他只寫時間
  const multiDay = new Date(event.endAt).getTime() - new Date(event.startAt).getTime() >= DAY_MS
  const label = multiDay
    ? `${formatTaipeiMonthDayTime(event.startAt)}–${formatTaipeiMonthDayTime(event.endAt)}`
    : timeRange(event.startAt, event.endAt)
  const hosts = event.hostLabels?.length ? event.hostLabels.join('、') : null
  const seats =
    event.seatsTaken !== undefined && event.capacity !== undefined
      ? `${event.seatsTaken}/${event.capacity}`
      : null
  // 高度不夠（不到 45 分鐘高）時只顯示名稱
  const hostChip = hosts && !compact && (
    <span className="mr-1 rounded bg-white/60 px-1 font-semibold" data-testid="week-event-hosts">
      {hosts}
    </span>
  )
  const trigger = (
    <button
      type="button"
      data-testid="week-event"
      data-event-id={event.id}
      style={style}
      className={`flex flex-col justify-start overflow-hidden rounded-sm px-1 py-0.5 text-left text-[10px] leading-tight transition hover:z-10 hover:shadow-sm ${EVENT_CLASS}`}
    >
      <div className="truncate">
        {hostChip}
        <span className="font-semibold">{event.title}</span>
        {/* 最上面一列只有一行高：日期時間、人數接在名稱後面 */}
        {multiDay && <span className="opacity-80">　{label}</span>}
        {multiDay && seats && <span className="opacity-80">　{seats}</span>}
      </div>
      {!multiDay && !compact && <div className="truncate opacity-80">{label}</div>}
      {!multiDay && !compact && seats && (
        <div className="text-[9px] opacity-70" data-testid="week-event-seats">
          {seats}
        </div>
      )}
    </button>
  )
  return <>{renderEvent ? renderEvent(event, trigger) : trigger}</>
}

function MoreBlock({
  more,
  dateKey,
  entries,
  top,
  height,
  renderEvent,
}: {
  more: WeekMoreBlock
  dateKey: string
  entries: Map<string, Entry>
  top: number
  height: number
  renderEvent?: (event: WeekGridEvent, trigger: React.ReactElement) => React.ReactNode
}) {
  const n = more.hiddenIds.length
  return (
    <WeekMoreDialog
      at={new Date(taipeiDayStart(dateKey).getTime() + more.startMin * 60000)}
      entries={more.itemIds.map((id) => entries.get(id)!)}
      renderEvent={renderEvent}
    >
      <button
        type="button"
        data-testid="week-more"
        aria-label={`還有 ${n} 個項目`}
        className="absolute overflow-hidden rounded-sm border border-neutral-400 bg-neutral-100 text-center text-[10px] font-bold text-neutral-700 transition hover:bg-neutral-200"
        style={{
          top,
          height,
          left: `calc(${100 - MORE_WIDTH_PCT}% + ${BLOCK_GAP_PX}px)`,
          width: `calc(${MORE_WIDTH_PCT}% - ${BLOCK_GAP_PX * 2}px)`,
        }}
      >
        +{n}
      </button>
    </WeekMoreDialog>
  )
}
