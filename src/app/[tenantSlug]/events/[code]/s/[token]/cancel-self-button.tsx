'use client'

// 結果頁的「取消報名／取消候補」（規格 §5.9 (a)）：先跳出確認，按了才送出。
// 待付款的人先問「已經轉帳了嗎？」（文字見 cancelSelfDialogText）。
import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { cancelSelfAction } from '../../actions'
import { GENERIC_FAILED_MESSAGE, cancelSelfDialogText } from '../../../_lib/copy'
import { serverErrorMessage } from '../../../_lib/server-error'

export default function CancelSelfButton({
  tenantSlug,
  code,
  token,
  waitlisted,
  awaitingTransfer,
}: {
  tenantSlug: string
  code: string
  token: string
  waitlisted: boolean
  /** 轉帳待付款（可能已經轉帳、還沒填末 5 碼） */
  awaitingTransfer: boolean
}) {
  const label = waitlisted ? '取消候補' : '取消報名'
  const dialog = cancelSelfDialogText(
    awaitingTransfer ? 'awaiting_transfer' : waitlisted ? 'waitlisted' : 'other',
  )
  const { executeAsync, isPending } = useAction(cancelSelfAction, {
    onSuccess: () => toast.success(waitlisted ? '已取消候補' : '已取消報名'),
    onError: ({ error }) =>
      toast.error(serverErrorMessage(error.serverError, GENERIC_FAILED_MESSAGE)),
  })

  return (
    <ConfirmDialog
      trigger={
        <Button type="button" variant="link" size="sm" disabled={isPending} className="px-0">
          {label}
        </Button>
      }
      title={dialog.title}
      description={dialog.description}
      confirmLabel={dialog.confirmLabel}
      cancelLabel={dialog.cancelLabel}
      variant="destructive"
      onConfirm={async () => {
        await executeAsync({ tenantSlug, code, token })
      }}
    />
  )
}
