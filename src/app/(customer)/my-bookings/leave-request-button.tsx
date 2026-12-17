'use client'

// 「請假申請」按鈕＋對話框（示意圖 M1 ④⑤、M2 ②、M3 版本 A）。
// 對話框本身是純畫面元件；時段查詢與送出在這裡接 server action。

import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import LeaveRequestDialog, {
  type LeaveSlotOption,
} from '@/components/bookings/leave-request-dialog'
import type { CustomerLeaveReason } from '@/lib/cancel-deadline'
import { listLeaveSlotOptionsAction, submitLeaveRequestAction } from './leave-actions'
import { toLeaveSubmitResult } from './leave-action-result'
import { LEAVE_RESCHEDULE_RANGE_DAYS } from './leave-slots'

export default function LeaveRequestButton({
  bookingId,
  booking,
  leaveReason,
}: {
  bookingId: string
  booking: { serviceName: string; startAt: string; endAt: string }
  leaveReason: CustomerLeaveReason
}) {
  const [open, setOpen] = useState(false)
  const [slots, setSlots] = useState<LeaveSlotOption[] | 'loading' | 'error'>('loading')
  // 連續開關時只採用最後一次查詢的結果
  const requestSeq = useRef(0)

  async function loadSlots() {
    const seq = ++requestSeq.current
    setSlots('loading')
    try {
      const result = await listLeaveSlotOptionsAction({ bookingId })
      if (seq !== requestSeq.current) return
      // 讀取失敗一律顯示失敗，不當成沒有時段
      setSlots(result?.data?.slots ?? 'error')
    } catch {
      if (seq === requestSeq.current) setSlots('error')
    }
  }

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (next) void loadSlots()
  }

  return (
    <>
      <Button size="sm" onClick={() => handleOpenChange(true)}>
        請假申請
      </Button>
      <LeaveRequestDialog
        open={open}
        onOpenChange={handleOpenChange}
        booking={booking}
        leaveReason={leaveReason}
        slots={slots}
        slotRangeDays={LEAVE_RESCHEDULE_RANGE_DAYS}
        onSubmit={async ({ reason, requestedSlotId }) => {
          // 失敗時對話框保持開啟、內容保留，並顯示原因（例如想改去的時段剛被約走）
          const result = toLeaveSubmitResult(
            await submitLeaveRequestAction({ bookingId, reason, requestedSlotId }),
          )
          if (result.ok) toast.success('已送出請假申請，等教練回覆')
          return result
        }}
      />
    </>
  )
}
