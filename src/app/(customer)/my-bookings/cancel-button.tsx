'use client'

import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import CancelReasonDialog from '@/components/bookings/cancel-reason-dialog'
import { cancelMyBookingAction } from '@/app/book/[slotId]/actions'
import { cancelToastText } from './cancel-outcome'

/**
 * 學員自己取消（示意圖 M4）。第 2 階段過了取消期限就不能自己取消（改送請假申請），
 * 所以只剩「會退回 1 堂」這一種說明；「不退回」的紅字版本已拿掉。
 */
export default function CancelMyBookingButton({
  bookingId,
  presetReasons,
}: {
  bookingId: string
  presetReasons: string[]
}) {
  const { executeAsync, isPending } = useAction(cancelMyBookingAction, {
    // 以資料庫實際的堂數處理為準（退不了時說明要聯絡教練，不顯示「不退回」）
    onSuccess: ({ data }) => toast.success(cancelToastText(data?.outcome)),
    onError: ({ error }) =>
      toast.error(
        error.serverError?.message ??
          (error.validationErrors ? '請確認取消原因後再送出' : '取消失敗，請稍後再試'),
      ),
  })

  return (
    <CancelReasonDialog
      trigger={
        <Button variant="outline" size="sm" disabled={isPending}>
          {isPending ? '取消中...' : '取消預約'}
        </Button>
      }
      title="確定要取消此預約嗎？"
      description="取消後這個時段會開放給其他學員預約，並退回 1 堂。"
      presetReasons={presetReasons}
      reasonLabel="取消原因"
      footnote="教練會看到您選的原因。"
      confirmLabel="取消預約"
      isPending={isPending}
      onConfirm={async (reason) => {
        const result = await executeAsync({ bookingId, reason })
        // 失敗時保持對話框開啟，讓學員看到錯誤後可以重試或返回
        // （例如開著舊畫面、其實已過取消期限：顯示「請改送請假申請」）
        return !!result?.data && !result.serverError && !result.validationErrors
      }}
    />
  )
}
