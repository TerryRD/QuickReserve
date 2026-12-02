'use client'

// 結果頁的「取消報名／取消候補」（規格 §5.9 (a)）：先跳出確認，按了才送出。
import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { cancelSelfAction } from '../../actions'
import { GENERIC_FAILED_MESSAGE } from '../../../_lib/copy'
import { serverErrorMessage } from '../../../_lib/server-error'

export default function CancelSelfButton({
  tenantSlug,
  code,
  token,
  waitlisted,
}: {
  tenantSlug: string
  code: string
  token: string
  waitlisted: boolean
}) {
  const label = waitlisted ? '取消候補' : '取消報名'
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
      title={waitlisted ? '確定要取消候補嗎？' : '確定要取消報名嗎？'}
      description={
        waitlisted ? '取消後就不在候補名單上了，不能復原。' : '取消後名額會讓給別人，不能復原。'
      }
      confirmLabel={label}
      cancelLabel="先不要"
      variant="destructive"
      onConfirm={async () => {
        await executeAsync({ tenantSlug, code, token })
      }}
    />
  )
}
