// 行事曆上的活動：把資料庫的活動與報名統計整理成三個檢視要用的資料（純函式，不碰資料庫）。
// 「現在」一律由參數傳入。這個檔不含伺服器端專用程式，瀏覽器端元件也可以 import。
import type { CalendarEventRow, SignupStatRow } from '@/lib/events/queries'
import { computeEventStats } from '@/app/(tenant)/events/_components/event-list-logic'
import { formatTaipeiDateTime, formatTaipeiTime, taipeiDateKey } from '@/lib/taipei-time'
import { addDaysKey } from '@/lib/date-key'
import { tenantEventStatusLabel } from '@/lib/events/event-status'
import { slotBlockedByEvent } from '@/lib/events/slot-blocking'

/** 三個檢視與活動對話框用的活動資料 */
export type CalendarEventDisplay = {
  id: string
  title: string
  startAt: string
  endAt: string
  status: CalendarEventRow['status']
  /**
   * 對話框顯示的狀態文字：開放報名／停止報名／已結束（過了結束時間）。
   * 在伺服器端用同一個「現在」先算好，避免伺服器與瀏覽器算出不同的文字。
   */
  statusLabel: string
  /** 帶活動的教練的顯示名稱（跟時段的成員標籤同一個來源） */
  hostLabels: string[]
  /** 帶活動的教練（成員 id）：判斷哪些時段被這場活動擋住 */
  hostMemberIds: string[]
  /** 目前登入的人是不是帶活動的教練之一 */
  isOwnHost: boolean
  /** 已佔名額（照人數算，待付款過了保留期限不算） */
  seatsTaken: number
  capacity: number
  /** 候補幾筆 */
  waitlistCount: number
  /** 待核對幾筆 */
  toVerifyCount: number
}

/** 只留「檢視成員」篩選到的教練所帶的活動（帶活動的教練與篩選到的成員有交集） */
export function visibleCalendarEventRows(
  rows: readonly CalendarEventRow[],
  memberIds: readonly string[],
): CalendarEventRow[] {
  const selected = new Set(memberIds)
  return rows.filter((r) => r.host_member_ids.some((id) => selected.has(id)))
}

/**
 * 每場活動的人數統計：已佔名額、候補筆數、待核對筆數。
 * 算法與活動清單同一份（computeEventStats）：名額照人數、只算有佔名額的（待付款過了保留期限不算）；
 * 候補與待核對照畫面顯示的狀態算筆數。沒有報名的活動不在結果裡（當成 0）。
 */
export function calendarEventStats(rows: readonly SignupStatRow[], now: Date) {
  const map = new Map<
    string,
    Pick<CalendarEventDisplay, 'seatsTaken' | 'waitlistCount' | 'toVerifyCount'>
  >()
  for (const [eventId, s] of computeEventStats(rows, now)) {
    map.set(eventId, {
      seatsTaken: s.seatsTaken,
      waitlistCount: s.waitlistCount,
      toVerifyCount: s.toVerifyCount,
    })
  }
  return map
}

/** 活動資料＋報名統計 → 行事曆的活動。只回「檢視成員」篩選到的教練所帶的活動 */
export function toCalendarEvents(input: {
  rows: readonly CalendarEventRow[]
  statRows: readonly SignupStatRow[]
  /** 「檢視成員」篩選到的成員 */
  memberIds: readonly string[]
  /** 目前登入的成員 */
  selfMemberId: string
  /** 成員 id → 顯示名稱（行事曆現有的成員名稱） */
  memberLabels: ReadonlyMap<string, string>
  now: Date
}): CalendarEventDisplay[] {
  const stats = calendarEventStats(input.statRows, input.now)
  return visibleCalendarEventRows(input.rows, input.memberIds).map((r) => {
    const s = stats.get(r.id)
    return {
      id: r.id,
      title: r.title,
      startAt: r.start_at,
      endAt: r.end_at,
      status: r.status,
      statusLabel: tenantEventStatusLabel({ status: r.status, end_at: r.end_at }, input.now),
      // 名稱對不到的（例如已經離開的成員）不顯示
      hostLabels: r.host_member_ids
        .map((id) => input.memberLabels.get(id))
        .filter((label): label is string => !!label),
      hostMemberIds: r.host_member_ids,
      isOwnHost: r.host_member_ids.includes(input.selfMemberId),
      seatsTaken: s?.seatsTaken ?? 0,
      capacity: r.capacity,
      waitlistCount: s?.waitlistCount ?? 0,
      toVerifyCount: s?.toVerifyCount ?? 0,
    }
  })
}

/**
 * 擋住這個時段的活動名稱（第一場）；沒被擋回 null。
 * 規則與資料庫同一條（slotBlockedByEvent）：時段的教練是帶活動的教練之一、時間重疊（頭尾相接不算）、
 * 活動是開放報名或停止報名而且還沒結束。
 */
export function slotBlockingEventTitle(
  slot: { memberId: string; startAt: string; endAt: string },
  events: readonly Pick<
    CalendarEventDisplay,
    'title' | 'status' | 'startAt' | 'endAt' | 'hostMemberIds'
  >[],
  now: Date,
): string | null {
  const blocking = events.find((e) =>
    slotBlockedByEvent(
      { member_id: slot.memberId, start_at: slot.startAt, end_at: slot.endAt },
      { status: e.status, start_at: e.startAt, end_at: e.endAt, host_member_ids: e.hostMemberIds },
      now,
    ),
  )
  return blocking?.title ?? null
}

/** 結束那一刻所在的台灣日期（結束剛好在 00:00 算前一天） */
function lastDateKey(event: { startAt: string; endAt: string }): string {
  const startMs = new Date(event.startAt).getTime()
  const endMs = Math.max(startMs, new Date(event.endAt).getTime() - 1)
  return taipeiDateKey(new Date(endMs))
}

/** 活動是不是跨過台灣的日期（結束剛好在隔天 00:00 不算） */
export function eventSpansDays(event: { startAt: string; endAt: string }): boolean {
  return taipeiDateKey(event.startAt) !== lastDateKey(event)
}

/** 活動經過的每一個台灣日期（含開始與結束那天） */
export function eventDateKeys(event: { startAt: string; endAt: string }): string[] {
  const keys = [taipeiDateKey(event.startAt)]
  const last = lastDateKey(event)
  while (keys[keys.length - 1]! < last) keys.push(addDaysKey(keys[keys.length - 1]!, 1))
  return keys
}

/** 對話框的時間：同一天「12/20（日）10:00-12:00」；跨天兩端都寫日期 */
export function formatEventTime(event: { startAt: string; endAt: string }): string {
  return eventSpansDays(event)
    ? `${formatTaipeiDateTime(event.startAt)}-${formatTaipeiDateTime(event.endAt)}`
    : `${formatTaipeiDateTime(event.startAt)}-${formatTaipeiTime(event.endAt)}`
}
