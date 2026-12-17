import Link from 'next/link'
import { Calendar } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import CancelMyBookingButton from './cancel-button'
import LeaveRequestButton from './leave-request-button'
import WithdrawLeaveButton from './withdraw-leave-button'
import type { CustomerBookingActionView } from './customer-booking-rules'

/**
 * 我的預約卡片與預約明細頁的按鈕（同一段程式，確保兩處行為相同；示意圖 M1、M2）。
 * 顯示哪些按鈕完全由 view（customerBookingActions 的結果）決定，這裡不自己判斷。
 * - self：改期（已確認才有）＋取消預約
 * - leave：請假申請
 * - leave_pending：撤回（明細頁的撤回放在請假申請區塊裡，傳 showWithdraw={false}）
 * - 其他：沒有按鈕（說明文字由使用的頁面顯示）
 */
export default function BookingChangeActions({
  view,
  bookingId,
  tenantSlug,
  serviceId,
  booking,
  cancelReasons,
  showWithdraw = true,
}: {
  view: CustomerBookingActionView
  bookingId: string
  tenantSlug: string | null
  serviceId: string | null
  /** 請假對話框上方的摘要 */
  booking: { serviceName: string; startAt: string; endAt: string } | null
  cancelReasons: string[] | null
  showWithdraw?: boolean
}) {
  switch (view.kind) {
    case 'self':
      return (
        <>
          {view.canReschedule && tenantSlug && serviceId && (
            <Link
              href={`/${tenantSlug}?service=${serviceId}&reschedule=${bookingId}`}
              className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))}
            >
              <Calendar className="size-3" /> 改期
            </Link>
          )}
          {cancelReasons ? (
            <CancelMyBookingButton bookingId={bookingId} presetReasons={cancelReasons} />
          ) : (
            // 讀不到取消原因清單時不讓學員取消，也不以寫死的清單頂替（B6.9）
            <span className="font-cjk text-xs text-muted-foreground">目前無法取消，請稍後再試</span>
          )}
        </>
      )
    case 'leave':
      return booking ? (
        <LeaveRequestButton
          bookingId={bookingId}
          booking={booking}
          leaveReason={view.leaveReason}
        />
      ) : null
    case 'leave_pending':
      return showWithdraw ? <WithdrawLeaveButton requestId={view.requestId} /> : null
    default:
      return null
  }
}
