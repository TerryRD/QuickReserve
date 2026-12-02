// 預約管理清單與教練端明細頁共用的小標記（示意圖 M7 ②③、M8 ① 標題列）
import { formationText } from '@/lib/booking-terms'

/** 這筆預約有審核中的請假申請 */
export function LeaveRequestBadge() {
  return (
    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-800">
      請假申請
    </span>
  )
}

/** 團班成班資訊：「已成班」（綠字）或「尚未成班（1/2）」（灰字） */
export function FormationLabel({
  active,
  min,
  formedAt,
}: {
  active: number
  min: number
  formedAt: string | null
}) {
  return (
    <span
      className={
        formedAt
          ? 'whitespace-nowrap font-semibold text-emerald-700'
          : 'whitespace-nowrap text-slate-500'
      }
    >
      {formationText(active, min, formedAt)}
    </span>
  )
}
