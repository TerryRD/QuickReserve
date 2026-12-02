// 行事曆裡時段狀態的小標（文字與顏色）：列表檢視、週檢視「+N」清單共用這一份。
// 時段的對話框（slot-popover.tsx）的顏色深一階，是另一份，不在這裡。

export type SlotStatus = 'available' | 'pending' | 'booked' | 'cancelled'

export const SLOT_STATUS_BADGE: Record<SlotStatus, { label: string; cls: string }> = {
  available: { label: '可預約', cls: 'bg-blue-100 text-blue-800' },
  pending: { label: '待確認', cls: 'bg-amber-100 text-amber-800' },
  booked: { label: '已預約', cls: 'bg-emerald-100 text-emerald-800' },
  cancelled: { label: '已取消', cls: 'bg-slate-200 text-slate-600' },
}
