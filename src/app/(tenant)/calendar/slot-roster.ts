// 行事曆（page.tsx）與儀表板共用的「時段人數」算法，以及時段視窗要列出的學員名單。
// 純資料進、純資料出；資料庫查詢在 load-calendar-slots.ts（行事曆）／dashboard-content.tsx。

/** 一筆預約裡算人數會用到的欄位（bookings.status、bookings.cancel_category） */
export type SeatBooking = {
  status: string
  cancel_category: string | null
}

/**
 * 這筆預約佔不佔名額。
 * 與資料庫 slot_taken_count（20261126110000_group_slot_visibility_functions.sql）相同：
 *   b.status <> 'cancelled' or b.cancel_category = 'late_cancel'
 * 也就是「沒有取消的（含已出席、未出席）＋學員臨時取消」。
 * 資料庫的算法改了，這裡要跟著改。
 */
export function occupiesSeat(b: SeatBooking): boolean {
  return b.status !== 'cancelled' || b.cancel_category === 'late_cancel'
}

/**
 * 這筆預約算不算「有效人數」（成班判定用）。
 * 與資料庫 slot_active_count（20261203100200_bfv2_p2_booking_functions.sql）相同：
 *   b.status in ('pending', 'confirmed')
 * 學員臨時取消佔名額但不算有效人數。資料庫的算法改了，這裡要跟著改。
 */
export function isActiveBooking(b: SeatBooking): boolean {
  return b.status === 'pending' || b.status === 'confirmed'
}

/** 時段視窗名單上的一位學員 */
export type SlotRosterEntry = {
  bookingId: string
  customerName: string | null
  /** bookings.status */
  status: string
  /** 學員臨時取消（已取消但仍佔 1 個名額） */
  lateCancelled: boolean
  /** 有沒有審核中的請假申請（同一個教練團隊的成員都讀得到；能不能處理另外判斷） */
  hasPendingLeave: boolean
  /** bookings.cancel_deadline_at（代改期按鈕的判斷用） */
  cancelDeadlineAt: string | null
}

/** page.tsx 查到的一筆預約（所有狀態都要，包含已取消的，才知道時段有沒有過預約紀錄） */
export type SlotBookingRow = SeatBooking & {
  id: string
  slot_id: string
  cancel_deadline_at: string | null
  customerName: string | null
}

export type SlotBookingSummary = {
  /** 已佔名額（＝ slot_taken_count） */
  takenCount: number
  /** 有效人數（＝ slot_active_count） */
  activeCount: number
  /** 這個時段有沒有任何預約紀錄（含已取消的）；有的話資料庫的外鍵會擋下刪除時段 */
  hasBookingHistory: boolean
  /** 時段視窗要列的學員：佔名額的那些（未取消的＋學員臨時取消）；其他已取消的不列 */
  roster: SlotRosterEntry[]
  /** 最後一位未取消預約的學員（清單檢視顯示「學員：」用，沿用改版前的意思） */
  lastCustomerName: string | null
  lastBookingId: string | null
}

export function emptySlotBookingSummary(): SlotBookingSummary {
  return {
    takenCount: 0,
    activeCount: 0,
    hasBookingHistory: false,
    roster: [],
    lastCustomerName: null,
    lastBookingId: null,
  }
}

/**
 * 把查回來的預約依時段整理。同一個時段的 rows 順序就是名單的順序（load-calendar-slots.ts 依建立時間排序）。
 * pendingLeaveBookingIds：有審核中請假申請的預約 id。
 */
export function summarizeSlotBookings(
  rows: readonly SlotBookingRow[],
  pendingLeaveBookingIds: ReadonlySet<string>,
): Map<string, SlotBookingSummary> {
  const bySlot = new Map<string, SlotBookingSummary>()
  for (const b of rows) {
    let summary = bySlot.get(b.slot_id)
    if (!summary) {
      summary = emptySlotBookingSummary()
      bySlot.set(b.slot_id, summary)
    }
    summary.hasBookingHistory = true
    if (isActiveBooking(b)) summary.activeCount++
    if (b.status !== 'cancelled') {
      summary.lastCustomerName = b.customerName
      summary.lastBookingId = b.id
    }
    if (!occupiesSeat(b)) continue
    summary.takenCount++
    summary.roster.push({
      bookingId: b.id,
      customerName: b.customerName,
      status: b.status,
      lateCancelled: b.status === 'cancelled',
      hasPendingLeave: pendingLeaveBookingIds.has(b.id),
      cancelDeadlineAt: b.cancel_deadline_at,
    })
  }
  return bySlot
}
