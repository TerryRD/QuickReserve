// 行事曆時段視窗（slot-popover.tsx）的顯示判斷，純函式（示意圖 M11）。
// 這裡只決定畫面要不要顯示；真正的權限與時間檢查在資料庫函式（close_slot、reschedule_booking…）。
import { tenantBookingActions } from '../bookings/booking-display'
import { formationText } from '@/lib/booking-terms'
import type { SlotRosterEntry } from './slot-roster'

export type ViewerRole = 'tenant_owner' | 'tenant_staff'

/** 時段視窗判斷會用到的時段資料；page.tsx 以外的呼叫端可能沒有新欄位，所以都是選填 */
export type PopoverSlotFacts = {
  status: string
  isOwn: boolean
  startAt?: string
  maxCapacity: number
  viewerRole?: ViewerRole
  roster?: SlotRosterEntry[]
  activeCount?: number
  minAttendance?: number
  formedAt?: string | null
  hasBookingHistory?: boolean
  cancelDeadlineHours?: number
}

/** 看的人能不能操作這個時段（Owner 看整個租戶；助教只能操作自己的時段）。不知道身分時只認自己的時段。 */
export function viewerCanOperate(slot: PopoverSlotFacts): boolean {
  return slot.isOwn || slot.viewerRole === 'tenant_owner'
}

/** 「這是其他成員的時段，您只能檢視。」：別人的時段、而且看的人不能操作時才顯示 */
export function showReadOnlyNotice(slot: PopoverSlotFacts): boolean {
  return !slot.isOwn && !viewerCanOperate(slot)
}

/**
 * 撞到不可用時段的 ⚠ 說明要不要帶原因：助教看別的教練的時段不帶（資料庫只給助教別人的時間、不給原因；
 * terry 看板第 8 題）。Owner、看自己的時段、沒帶 viewerRole 的呼叫端照舊帶原因。
 */
export function conflictShowsReason(slot: PopoverSlotFacts): boolean {
  return slot.isOwn || slot.viewerRole !== 'tenant_staff'
}

function beforeStart(slot: PopoverSlotFacts, now: Date): boolean {
  if (!slot.startAt) return false
  return now.getTime() < new Date(slot.startAt).getTime()
}

/** 名單上這一列有哪些按鈕：助教看別人的時段什麼都沒有（terry 的決定 4）；代改期照 tenantBookingActions */
export function rosterRowActions(
  slot: PopoverSlotFacts,
  entry: SlotRosterEntry,
  now: Date,
): { detail: boolean; reschedule: boolean } {
  if (!viewerCanOperate(slot) || !slot.viewerRole) return { detail: false, reschedule: false }
  if (!slot.startAt || slot.cancelDeadlineHours === undefined) {
    return { detail: true, reschedule: false }
  }
  const actions = tenantBookingActions(
    { role: slot.viewerRole, isOwnSlot: slot.isOwn },
    {
      status: entry.status,
      startAt: slot.startAt,
      cancelDeadlineAt: entry.cancelDeadlineAt,
      deadlineHours: slot.cancelDeadlineHours,
      hasPendingLeave: entry.hasPendingLeave,
    },
    now,
  )
  return { detail: true, reschedule: actions.includes('reschedule') }
}

/** 關閉時段會取消的預約數：與 close_slot 相同，只取消待確認與已確認的（學員臨時取消不再動） */
export function closableBookingCount(roster: readonly SlotRosterEntry[]): number {
  return roster.filter((e) => e.status === 'pending' || e.status === 'confirmed').length
}

/**
 * 要不要顯示「關閉時段」：Owner 或自己的時段、開課前、時段還沒關閉、
 * 沒有學員已簽到（close_slot 會以 SLOT_HAS_ATTENDANCE 擋下）。
 * 可以直接刪除的時段（從來沒有過預約）只給「刪除時段」（示意圖 M11 ④ 第三張）。
 * 沒有名單或開課時間（舊的呼叫端）時不顯示，因為算不出會取消幾筆。
 */
export function canCloseSlot(slot: PopoverSlotFacts, now: Date): boolean {
  if (!slot.roster || !slot.viewerRole) return false
  if (!viewerCanOperate(slot)) return false
  if (canDeleteSlot(slot)) return false
  if (slot.status === 'cancelled') return false
  if (!beforeStart(slot, now)) return false
  return !slot.roster.some((e) => e.status === 'completed' || e.status === 'no_show')
}

/** 關閉時要不要填原因：有會被取消的預約時必填（close_slot 的 REASON_REQUIRED） */
export function closeSlotNeedsReason(roster: readonly SlotRosterEntry[]): boolean {
  return closableBookingCount(roster) > 0
}

/**
 * 要不要顯示「刪除時段」：自己的時段、可預約或已關閉、而且沒有任何預約紀錄。
 * 舊的呼叫端沒有傳 hasBookingHistory 時照改版前的規則顯示；刪不掉時伺服器會回白話訊息。
 */
export function canDeleteSlot(slot: PopoverSlotFacts): boolean {
  return (
    slot.isOwn &&
    (slot.status === 'available' || slot.status === 'cancelled') &&
    slot.hasBookingHistory !== true
  )
}

/** 成班那一列的文字：團班（可預約人數 > 1、開班人數 ≥ 2）才有；資料不齊時不顯示 */
export function formationLabel(slot: PopoverSlotFacts): string | null {
  if (slot.maxCapacity <= 1) return null
  if (slot.minAttendance === undefined || slot.minAttendance < 2) return null
  if (slot.activeCount === undefined) return null
  return formationText(slot.activeCount, slot.minAttendance, slot.formedAt ?? null)
}
