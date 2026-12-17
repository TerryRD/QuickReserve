// 教練端明細頁的請假申請區塊（示意圖 M8）：把資料庫列整理成顯示用資料、判斷「同意改期」能不能選。
// 純資料進、純資料出，方便單元測試。真正的檢查在資料庫函式 resolve_leave_request
// （20261203100300_bfv2_p2_leave_functions.sql）與它呼叫的 reschedule_booking_core，畫面判斷與資料庫不一致時以資料庫為準。
import type { LeaveRequestView } from '@/components/bookings/leave-request-panel'
import type { TimelineEntry } from '@/lib/activity-log'
import { formatTaipeiDateTime } from '@/lib/taipei-time'

/** 學員想改去的時段（leave_requests.requested_slot_id 對到的 availability_slots） */
export type RequestedSlotRow = {
  id: string
  start_at: string
  end_at: string
  member_id: string
  /** availability_slots.status：available／pending／booked／cancelled */
  status: string
  services: { max_capacity: number } | null
}

/** 明細頁讀出的請假申請（leave_requests 的一部分＋想改去的時段） */
export type LeaveRequestRow = {
  id: string
  status: string
  reason: string
  requested_slot_id: string | null
  handled_at: string | null
  handled_by: string | null
  handle_note: string | null
  handled_by_system: boolean
  created_at: string
  requested_slot: RequestedSlotRow | null
}

/**
 * 想改去的時段現在的狀況。
 * available 還能改過去；full 額滿；cancelled 已取消；started 已經開始或過了；unavailable 其他無法預約的狀態。
 */
export type RequestedSlotState = 'available' | 'full' | 'cancelled' | 'started' | 'unavailable'

const OPEN_SLOT_STATUSES: readonly string[] = ['available', 'pending']

/**
 * 判斷時段狀況前要不要先查已佔名額：只有「可預約狀態、還沒開始」的時段才需要。
 * 已取消、已額滿（booked）、已開始的時段不用查。
 */
export function needsTakenCount(slot: RequestedSlotRow, now: Date): boolean {
  return (
    OPEN_SLOT_STATUSES.includes(slot.status) && new Date(slot.start_at).getTime() > now.getTime()
  )
}

/**
 * 想改去的時段現在能不能改過去。檢查順序與資料庫 reschedule_booking_core 相同：
 * 時段狀態（SLOT_UNAVAILABLE）→ 已開始（SLOT_PAST）→ 名額（SLOT_FULL）。
 * takenCount 是資料庫 slot_taken_count 回傳的已佔名額（needsTakenCount 為 true 時一定要傳）；
 * maxCapacity 是服務的人數上限。
 * 資料庫另外會擋、這裡判斷不到的情況：學員在那個時段已有預約或被記過學員臨時取消、
 * 堂數到期日早於那個時段——送出時由資料庫回錯誤訊息，畫面照常顯示。
 */
export function requestedSlotState(
  slot: RequestedSlotRow,
  now: Date,
  taken: { takenCount: number; maxCapacity: number } | null,
): RequestedSlotState {
  if (slot.status === 'cancelled') return 'cancelled'
  if (new Date(slot.start_at).getTime() <= now.getTime()) return 'started'
  if (slot.status === 'booked') return 'full'
  if (!OPEN_SLOT_STATUSES.includes(slot.status)) return 'unavailable'
  if (!taken) throw new Error('判斷想改去的時段需要已佔名額')
  return taken.takenCount >= taken.maxCapacity ? 'full' : 'available'
}

/** 接在「想改去」時間後面的狀況說明（M8 ①「王教練的時段（還有名額）」） */
const SLOT_STATE_NOTE: Record<RequestedSlotState, string> = {
  available: '還有名額',
  full: '已額滿',
  cancelled: '已取消',
  started: '已經過了',
  unavailable: '已無法預約',
}

/** 「同意改期」停用時顯示的原因（M8 ②） */
const RESCHEDULE_BLOCKED_REASON: Record<Exclude<RequestedSlotState, 'available'>, string> = {
  full: '學員想改去的時段已經額滿，無法同意改期',
  cancelled: '學員想改去的時段已取消，無法同意改期',
  started: '學員想改去的時段已經過了，無法同意改期',
  unavailable: '學員想改去的時段已經無法預約，無法同意改期',
}

export const NO_SLOT_REASON = '學員沒有指定想改去的時段，無法直接同意改期'

/** 「同意改期」這個選項：可以選時帶說明，不能選時帶原因 */
export type RescheduleChoice = { allowed: true; hint: string } | { allowed: false; reason: string }

/**
 * 審核中的申請，「同意改期」能不能選。
 * slotState 是 requestedSlotState 的結果；學員沒附時段（或時段已被刪除）時傳 null。
 */
export function rescheduleChoice(
  slot: Pick<RequestedSlotRow, 'start_at'> | null,
  slotState: RequestedSlotState | null,
): RescheduleChoice {
  if (!slot || !slotState) return { allowed: false, reason: NO_SLOT_REASON }
  if (slotState !== 'available') {
    return { allowed: false, reason: RESCHEDULE_BLOCKED_REASON[slotState] }
  }
  return {
    allowed: true,
    hint: `改到學員選的 ${formatTaipeiDateTime(slot.start_at)}，堂數跟著過去`,
  }
}

const LEAVE_STATUSES: readonly LeaveRequestView['status'][] = [
  'pending',
  'approved_reschedule',
  'approved_refund',
  'rejected',
  'withdrawn',
  'void',
]

function isLeaveStatus(value: string): value is LeaveRequestView['status'] {
  return (LEAVE_STATUSES as readonly string[]).includes(value)
}

const VOID_CAUSES: readonly NonNullable<LeaveRequestView['voidCause']>[] = [
  'booking_cancelled',
  'booking_rescheduled',
  'checked_in',
]

/**
 * 已失效申請的具體原因：從這筆預約的歷程找 leave_request.voided，取 detail.cause。
 * 歷程的一筆紀錄沒有帶申請 id，所以用時間對回：資料庫 void_pending_leave 在同一個交易裡
 * 把申請的 handled_at 與歷程的 created_at 都寫成 now()，兩者會相同；同一筆預約同時只有一筆審核中，
 * 不會有兩筆在同一時間失效。對不回來或原因不認得時回 null（元件用共用的說法）。
 */
export function voidCauseFromTimeline(
  request: Pick<LeaveRequestRow, 'status' | 'handled_at'>,
  timeline: readonly Pick<TimelineEntry, 'event' | 'createdAt' | 'detail'>[],
): LeaveRequestView['voidCause'] {
  if (request.status !== 'void' || !request.handled_at) return null
  const handledMs = new Date(request.handled_at).getTime()
  const entry = timeline.find(
    (e) => e.event === 'leave_request.voided' && new Date(e.createdAt).getTime() === handledMs,
  )
  const cause = entry?.detail.cause
  return typeof cause === 'string' && (VOID_CAUSES as readonly string[]).includes(cause)
    ? (cause as NonNullable<LeaveRequestView['voidCause']>)
    : null
}

export type LeaveViewContext = {
  /** 成員的帳號 id（tenant_members.user_id）→ 顯示名稱 */
  memberNameByUserId: ReadonlyMap<string, string>
  /** 成員 id（tenant_members.id）→ 顯示名稱，用來寫「誰的時段」 */
  memberNameById: ReadonlyMap<string, string>
  /** 審核中申請想改去的時段狀況；沒有附時段或不是審核中時不用傳 */
  pendingSlotState?: RequestedSlotState | null
  /** 這筆預約的歷程（只有讀得到時才傳，用來找失效原因） */
  timeline?: readonly Pick<TimelineEntry, 'event' | 'createdAt' | 'detail'>[] | null
  /** 這筆預約改期後的新預約 id（bookings.rescheduled_from_booking_id 指回這筆的那筆） */
  rescheduledToBookingId?: string | null
}

/** 想改去的時段後面的說明：審核中寫「誰的時段（還有名額／已額滿…）」，其他只寫「誰的時段」 */
function slotNote(slot: RequestedSlotRow, pending: boolean, ctx: LeaveViewContext): string | null {
  const owner = ctx.memberNameById.get(slot.member_id)
  const who = owner ? `${owner}的時段` : null
  if (!pending || !ctx.pendingSlotState) return who
  const state = SLOT_STATE_NOTE[ctx.pendingSlotState]
  return who ? `${who}（${state}）` : state
}

/**
 * 資料庫列 → 顯示元件 LeaveRequestPanel 用的資料。
 * - 處理人：學員撤回、系統處理的不傳；查不到成員名稱也不傳（元件改顯示「處理時間」）
 * - 新預約連結：只有同意改期、而且找得到改期後的新預約時才傳
 * - 不認得的狀態回 null（呼叫端略過，不露出狀態代碼）
 */
export function toLeaveRequestView(
  row: LeaveRequestRow,
  ctx: LeaveViewContext,
): LeaveRequestView | null {
  if (!isLeaveStatus(row.status)) return null
  const pending = row.status === 'pending'
  const slot = row.requested_slot
  const handledByLabel =
    row.handled_by && !row.handled_by_system && row.status !== 'withdrawn'
      ? (ctx.memberNameByUserId.get(row.handled_by) ?? null)
      : null
  return {
    id: row.id,
    status: row.status,
    reason: row.reason,
    requestedSlot: slot
      ? {
          id: slot.id,
          startAt: slot.start_at,
          endAt: slot.end_at,
          note: slotNote(slot, pending, ctx),
        }
      : null,
    handledAt: row.handled_at,
    handleNote: row.handle_note,
    handledBySystem: row.handled_by_system,
    createdAt: row.created_at,
    voidCause: ctx.timeline ? voidCauseFromTimeline(row, ctx.timeline) : null,
    newBookingHref:
      row.status === 'approved_reschedule' && ctx.rescheduledToBookingId
        ? `/bookings/${ctx.rescheduledToBookingId}`
        : null,
    handledByLabel,
  }
}
