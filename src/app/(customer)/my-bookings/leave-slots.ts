// 請假對話框「想改去的時段」的查詢範圍與資料整理（純函式）。
// 時段的條件照 submit_leave_request：同一位教練（租戶）、同一個服務、不是原時段、還沒開課、還有名額。
// 用既有的資料庫函式 public_bookable_slots 查（它本身就只回「還沒開課、未額滿、教練未停用」的時段）。
import type { LeaveSlotOption } from '@/components/bookings/leave-request-dialog'
import { toPublicSlots, type BookableSlotRow } from '@/lib/public-slots'

/**
 * 請假對話框列出「接下來幾天」可以改去的時段（terry 2026-11-30 決定 M3 版本 A：14 天）。
 * 全專案只在這裡定義；查詢範圍與對話框的說明文字（slotRangeDays）都用它。
 */
export const LEAVE_RESCHEDULE_RANGE_DAYS = 14

const DAY_MS = 24 * 3600 * 1000

/** 查詢範圍：現在起算 LEAVE_RESCHEDULE_RANGE_DAYS 天 */
export function leaveSlotRange(now: Date): { from: string; to: string } {
  return {
    from: now.toISOString(),
    to: new Date(now.getTime() + LEAVE_RESCHEDULE_RANGE_DAYS * DAY_MS).toISOString(),
  }
}

/**
 * public_bookable_slots 的資料列 → 對話框的時段選項（排除原時段）。
 * 資料列不完整時丟出錯誤（toPublicSlots 會檢查），由呼叫端當成讀取失敗，不當成沒有時段。
 * 一對一（名額 1）不顯示剩餘名額。
 */
export function toLeaveSlotOptions(
  rows: readonly BookableSlotRow[],
  excludeSlotId: string,
): LeaveSlotOption[] {
  return toPublicSlots(rows)
    .filter((s) => s.id !== excludeSlotId && s.current_bookings < s.max_capacity)
    .map((s) => ({
      id: s.id,
      startAt: s.start_at,
      endAt: s.end_at,
      remaining: s.max_capacity > 1 ? s.max_capacity - s.current_bookings : null,
    }))
}
