'use client'

// 撤回審核中的請假申請（示意圖 M1 ⑥、M2 ③）。撤回後可以再送（terry 2026-11-26 決議）。

import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { withdrawLeaveRequestAction } from './leave-actions'

export default function WithdrawLeaveButton({ requestId }: { requestId: string }) {
  const { execute, isPending } = useAction(withdrawLeaveRequestAction, {
    onSuccess: () => toast.success('已撤回請假申請'),
    onError: ({ error }) => toast.error(error.serverError?.message ?? '撤回失敗，請稍後再試'),
  })

  return (
    <Button variant="outline" size="sm" disabled={isPending} onClick={() => execute({ requestId })}>
      {isPending ? '撤回中...' : '撤回'}
    </Button>
  )
}
