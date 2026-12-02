// 代改期畫面（示意圖 M10）的判斷與時段清單整理：純資料進、純資料出，方便單元測試
import { formatTaipeiTime, taipeiDateKey, taipeiParts } from '@/lib/taipei-time'
import {
  tenantBookingActions,
  type TenantBookingActionInput,
  type TenantBookingViewer,
} from '../../booking-display'

/**
 * 不能代改期時要顯示的原因；可以代改期時回傳 null。
 * 能不能代改以 tenantBookingActions 有沒有「代改期」為準（與清單、明細頁的按鈕一致），
 * 這裡只負責挑一句說明。真正的檢查在資料庫函式 reschedule_booking。
 */
export function rescheduleBlockedReason(
  viewer: TenantBookingViewer,
  booking: TenantBookingActionInput,
  now: Date,
): string | null {
  if (tenantBookingActions(viewer, booking, now).includes('reschedule')) return null
  if (viewer.role === 'tenant_staff' && !viewer.isOwnSlot) {
    return '只有這個時段的教練或 Owner 可以代改期'
  }
  if (booking.status === 'pending') return '這筆預約還在待確認，要先確認才能改期'
  if (booking.status === 'confirmed') return '這堂課已經開始，無法再改期。'
  if (booking.status === 'cancelled') return '這筆預約已經取消，無法改期'
  return '這堂課已經結束，無法改期'
}

export type CandidateSlot = {
  id: string
  start_at: string
  end_at: string
  member_id: string
}

/** 佔名額的預約（與資料庫 slot_taken_count 相同：未取消的＋「學員臨時取消」的已取消預約） */
export type TakenRow = {
  slot_id: string
  customer_id: string
}

export type RescheduleSlotOption = {
  id: string
  /** 例：19:00–20:00 */
  timeLabel: string
  /** 負責成員的名稱；查不到時為 null */
  memberName: string | null
  /** 多人的服務才有，例：2/4 人 */
  seatsLabel: string | null
}

export type RescheduleDay = {
  /** 台灣日期，例：2026-12-04 */
  key: string
  /** 例：12/04（五） */
  label: string
  slots: RescheduleSlotOption[]
}

const pad = (n: number) => String(n).padStart(2, '0')

/** 例：12/04（五） */
export function formatDayLabel(input: string): string {
  const p = taipeiParts(input)
  return `${pad(p.month)}/${pad(p.day)}（${p.weekday}）`
}

/**
 * 把候選時段整理成「依日期列出的清單」（terry 2026/11/30 決定 3）。
 * candidates 已由查詢排除：其他服務、已開課、已關閉或額滿狀態、原時段、晚於堂數到期日的時段。
 * 這裡再排除資料庫一定會擋下的情況：名額已滿（SLOT_FULL）、
 * 這位學員在該時段已有預約（ALREADY_BOOKED）或被記過學員臨時取消（LATE_CANCEL_NO_REBOOK）。
 * candidates 要先依開始時間排序。
 */
export function buildRescheduleDays(
  candidates: readonly CandidateSlot[],
  takenRows: readonly TakenRow[],
  opts: {
    customerId: string
    maxCapacity: number
    memberNames: ReadonlyMap<string, string>
  },
): RescheduleDay[] {
  const taken = new Map<string, number>()
  const customerSlots = new Set<string>()
  for (const r of takenRows) {
    taken.set(r.slot_id, (taken.get(r.slot_id) ?? 0) + 1)
    if (r.customer_id === opts.customerId) customerSlots.add(r.slot_id)
  }

  const days: RescheduleDay[] = []
  for (const slot of candidates) {
    const count = taken.get(slot.id) ?? 0
    if (count >= opts.maxCapacity || customerSlots.has(slot.id)) continue
    const key = taipeiDateKey(slot.start_at)
    let day = days[days.length - 1]
    if (!day || day.key !== key) {
      day = { key, label: formatDayLabel(slot.start_at), slots: [] }
      days.push(day)
    }
    day.slots.push({
      id: slot.id,
      timeLabel: `${formatTaipeiTime(slot.start_at)}–${formatTaipeiTime(slot.end_at)}`,
      memberName: opts.memberNames.get(slot.member_id) ?? null,
      seatsLabel: opts.maxCapacity > 1 ? `${count}/${opts.maxCapacity} 人` : null,
    })
  }
  return days
}
