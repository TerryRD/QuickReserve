'use client'

import Link from 'next/link'
import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import { Button, buttonVariants } from '@/components/ui/button'
import CancelReasonDialog from '@/components/bookings/cancel-reason-dialog'
import LateCancelDialog from '@/components/bookings/late-cancel-dialog'
import { cn } from '@/lib/utils'
import {
  cancelBookingByTenantAction,
  confirmBookingAction,
  lateCancelBookingAction,
} from './actions'
import type { TenantBookingAction } from './booking-display'

export function ConfirmButton({ bookingId }: { bookingId: string }) {
  const { execute, isPending } = useAction(confirmBookingAction, {
    onSuccess: () => toast.success('已確認'),
    onError: ({ error }) => toast.error(error.serverError?.message ?? '確認失敗'),
  })
  return (
    <Button size="sm" disabled={isPending} onClick={() => execute({ bookingId })}>
      {isPending ? '...' : '確認'}
    </Button>
  )
}

// 待確認的預約叫「拒絕」，已確認的叫「取消」（示意圖 M2）
const CANCEL_COPY = {
  pending: {
    button: '拒絕',
    title: '確定要拒絕此預約嗎？',
    description: '拒絕後會退回學員 1 堂，這個時段會重新開放。學員會收到通知，並看到你填的原因。',
    reasonLabel: '拒絕原因',
    confirmLabel: '拒絕預約',
    success: '已拒絕預約',
    failure: '拒絕失敗，請稍後再試',
  },
  confirmed: {
    button: '取消',
    title: '確定要取消此預約嗎？',
    description: '取消後會退回學員 1 堂，這個時段會重新開放。學員會收到通知，並看到你填的原因。',
    reasonLabel: '取消原因',
    confirmLabel: '取消預約',
    success: '已取消預約',
    failure: '取消失敗，請稍後再試',
  },
} as const

export function CancelButton({
  bookingId,
  bookingStatus,
}: {
  bookingId: string
  bookingStatus: 'pending' | 'confirmed'
}) {
  const copy = CANCEL_COPY[bookingStatus]
  const { executeAsync, isPending } = useAction(cancelBookingByTenantAction, {
    onSuccess: () => toast.success(copy.success),
    onError: ({ error }) =>
      toast.error(
        error.serverError?.message ??
          (error.validationErrors ? `請確認${copy.reasonLabel}後再送出` : copy.failure),
      ),
  })

  return (
    <CancelReasonDialog
      trigger={
        <Button size="sm" variant="outline" disabled={isPending}>
          {isPending ? '...' : copy.button}
        </Button>
      }
      title={copy.title}
      description={copy.description}
      reasonLabel={copy.reasonLabel}
      confirmLabel={copy.confirmLabel}
      isPending={isPending}
      onConfirm={async (reason) => {
        const result = await executeAsync({ bookingId, reason })
        // 失敗時保持對話框開啟、保留已填的原因，讓使用者看到錯誤後可以重試或返回
        return !!result?.data && !result.serverError && !result.validationErrors
      }}
    />
  )
}

/** 學員臨時取消（示意圖 M9）：只在明細頁出現，是否顯示由 tenantBookingActions 決定 */
export function LateCancelButton({ bookingId }: { bookingId: string }) {
  const { executeAsync, isPending } = useAction(lateCancelBookingAction, {
    onSuccess: () => toast.success('已登記學員臨時取消'),
    onError: ({ error }) =>
      toast.error(
        error.serverError?.message ??
          (error.validationErrors ? '請確認原因後再送出' : '登記失敗，請稍後再試'),
      ),
  })

  return (
    <LateCancelDialog
      trigger={
        <Button
          size="sm"
          variant="outline"
          disabled={isPending}
          className="border-amber-500 text-amber-800 hover:bg-amber-50 hover:text-amber-900"
        >
          {isPending ? '...' : '學員臨時取消'}
        </Button>
      }
      isPending={isPending}
      onConfirm={async (reason) => {
        const result = await executeAsync({ bookingId, reason })
        // 失敗時保持對話框開啟、保留已填的原因
        return !!result?.data && !result.serverError && !result.validationErrors
      }}
    />
  )
}

const linkButton = (variant: 'default' | 'outline') => cn(buttonVariants({ variant, size: 'sm' }))

/**
 * 教練端預約的操作按鈕，依 actions 的順序顯示（順序由 listCardActions／detailPageActions 決定）。
 * 「處理請假」連到明細頁（請假的處理區塊在那裡）；「代改期」連到代改期畫面。
 */
export function TenantBookingActionButtons({
  bookingId,
  actions,
}: {
  bookingId: string
  actions: readonly TenantBookingAction[]
}) {
  return (
    <>
      {actions.map((action) => {
        switch (action) {
          case 'handle_leave':
            return (
              <Link key={action} href={`/bookings/${bookingId}`} className={linkButton('default')}>
                處理請假
              </Link>
            )
          case 'confirm':
            return <ConfirmButton key={action} bookingId={bookingId} />
          case 'reject':
            return <CancelButton key={action} bookingId={bookingId} bookingStatus="pending" />
          case 'cancel':
            return <CancelButton key={action} bookingId={bookingId} bookingStatus="confirmed" />
          case 'reschedule':
            return (
              <Link
                key={action}
                href={`/bookings/${bookingId}/reschedule`}
                className={linkButton('outline')}
              >
                代改期
              </Link>
            )
          case 'late_cancel':
            return <LateCancelButton key={action} bookingId={bookingId} />
        }
      })}
    </>
  )
}
