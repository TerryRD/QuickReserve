// 行事曆裡時段狀態的小標（文字與顏色）：列表檢視、週檢視「+N」清單共用這一份。
// 時段的對話框（slot-popover.tsx）的顏色深一階，是另一份，不在這裡。
// 「被活動擋住」的判斷（slotEventBlock）週檢視、列表、「+N」、時段視窗四處共用這一份。

export type SlotStatus = 'available' | 'pending' | 'booked' | 'cancelled'

export const SLOT_STATUS_BADGE: Record<SlotStatus, { label: string; cls: string }> = {
  available: { label: '可預約', cls: 'bg-blue-100 text-blue-800' },
  pending: { label: '待確認', cls: 'bg-amber-100 text-amber-800' },
  booked: { label: '已預約', cls: 'bg-emerald-100 text-emerald-800' },
  cancelled: { label: '已取消', cls: 'bg-slate-200 text-slate-600' },
}

/** 活動期間不開放預約、而且沒人預約的時段：列表與「+N」的小標取代狀態小標（示意圖 E9b） */
export const SLOT_BLOCKED_BADGE = { label: '不開放預約', cls: 'bg-slate-200 text-slate-600' }

/**
 * 時段被活動擋住時要怎麼標（規格 §13.1）：
 * - empty：沒人預約 → 標成「不開放預約」
 * - booked：活動前就有的預約 → 照常有效，只加 ⚠ 提醒不再開放新的預約
 * 沒被擋（沒有活動名稱）回 null。hint 是滑過時看到的一句話（週檢視、列表、「+N」共用）。
 */
export function slotEventBlock(slot: {
  blockedByEventTitle?: string | null
  bookingCount: number
}): { kind: 'empty' | 'booked'; eventTitle: string; hint: string } | null {
  const eventTitle = slot.blockedByEventTitle
  if (!eventTitle) return null
  return slot.bookingCount > 0
    ? {
        kind: 'booked',
        eventTitle,
        hint: `活動期間不再開放新的預約；已有的預約照常有效（${eventTitle}）`,
      }
    : { kind: 'empty', eventTitle, hint: `活動期間不開放預約（${eventTitle}）` }
}
