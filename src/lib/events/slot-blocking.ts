// src/lib/events/slot-blocking.ts
// 「活動擋住同時間的時段」的規則定義（規格 §13.1）。只定義規則，不碰資料庫。
// 兩個地方共用同一份：
//   1. 建立或改活動時，列出撞到的既有預約（教練端活動表單，只提醒不擋）
//   2. 之後真的擋住學員預約的那一包（資料庫函式會用 SQL 寫同一條規則；改這裡要一起改那邊）
// 這個檔不含伺服器端專用程式，瀏覽器端元件也可以 import。
import type { EventStatus } from './event-terms'

type TimeInput = string | Date

function toMs(input: TimeInput): number {
  const ms = (typeof input === 'string' ? new Date(input) : input).getTime()
  if (Number.isNaN(ms)) throw new RangeError('無法辨識的時間')
  return ms
}

/**
 * 兩段時間有沒有重疊。
 * 只是頭尾相接不算重疊：時段 09:00–10:00 與活動 10:00–12:00 不重疊；重疊 1 分鐘就算。
 * 對應的 SQL 條件：slot.start_at < event.end_at and slot.end_at > event.start_at
 */
export function timeRangesOverlap(
  aStart: TimeInput,
  aEnd: TimeInput,
  bStart: TimeInput,
  bEnd: TimeInput,
): boolean {
  return toMs(aStart) < toMs(bEnd) && toMs(aEnd) > toMs(bStart)
}

/** 會擋時段的活動狀態：開放報名、停止報名。草稿與已取消的不擋。 */
export const SLOT_BLOCKING_EVENT_STATUSES = [
  'open',
  'closed',
] as const satisfies readonly EventStatus[]

/**
 * 這場活動現在會不會擋時段：狀態是開放報名或停止報名，而且還沒結束。
 * 結束時間剛好等於現在＝已經結束，不擋（與其他「剛好等於算已經到」的規則一致）。
 */
export function eventBlocksSlots(
  event: { status: EventStatus; end_at: TimeInput },
  now: Date,
): boolean {
  return (
    (SLOT_BLOCKING_EVENT_STATUSES as readonly EventStatus[]).includes(event.status) &&
    toMs(event.end_at) > now.getTime()
  )
}

/**
 * 這個時段會不會被這場活動擋住（或者說：這個時段上的預約算不算「撞到」這場活動）。
 * 三個條件都成立才算：
 *   1. 時段的教練是這場活動帶活動的教練之一（團隊裡其他教練的時段不受影響）
 *   2. 時段的時間與活動的時間重疊（timeRangesOverlap）
 *   3. 活動現在會擋時段（eventBlocksSlots）——查「如果開放報名會撞到誰」時，
 *      把 assumeBlocking 設成 true 就可以略過這一條（草稿存檔前先提醒）
 */
export function slotBlockedByEvent(
  slot: { member_id: string; start_at: TimeInput; end_at: TimeInput },
  event: {
    status: EventStatus
    start_at: TimeInput
    end_at: TimeInput
    host_member_ids: readonly string[]
  },
  now: Date,
  options: { assumeBlocking?: boolean } = {},
): boolean {
  if (!event.host_member_ids.includes(slot.member_id)) return false
  if (!timeRangesOverlap(slot.start_at, slot.end_at, event.start_at, event.end_at)) return false
  return options.assumeBlocking === true || eventBlocksSlots(event, now)
}

/**
 * 撞到活動時要列出來的預約狀態：待確認、已確認。已取消的不列。
 * （已經有人預約的時段不會被系統取消，只列給教練自己決定——規格 §13.1、N4。）
 */
export const CONFLICTING_BOOKING_STATUSES = ['pending', 'confirmed'] as const
