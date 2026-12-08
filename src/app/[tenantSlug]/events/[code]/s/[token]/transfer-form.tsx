'use client'

// 結果頁的末 5 碼欄位（示意圖 E6）：第一次填，或待核對時「末 5 碼填錯了，重填」。
import { useState } from 'react'
import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { EVENT_RPC_ERROR_MESSAGE } from '@/lib/events/event-rpc-errors'
import { LAST5_RE } from '@/lib/events/event-terms'
import { reportTransferAction } from '../../actions'
import { GENERIC_FAILED_MESSAGE } from '../../../_lib/copy'
import { fieldValidationMessage, serverErrorMessage } from '../../../_lib/server-error'

export default function TransferForm({
  tenantSlug,
  code,
  token,
  mode,
}: {
  tenantSlug: string
  code: string
  token: string
  mode: 'first' | 'edit'
}) {
  const [open, setOpen] = useState(mode === 'first')
  const [last5, setLast5] = useState('')
  const [error, setError] = useState<string | null>(null)

  const { execute, isPending } = useAction(reportTransferAction, {
    onSuccess: () => {
      toast.success('已收到末 5 碼，等教練核對')
      setLast5('')
      if (mode === 'edit') setOpen(false)
    },
    onError: ({ error: e }) => {
      setError(
        fieldValidationMessage(e.validationErrors, 'last5') ??
          serverErrorMessage(e.serverError, GENERIC_FAILED_MESSAGE),
      )
    },
  })

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="font-cjk text-sm font-semibold underline underline-offset-4"
      >
        末 5 碼填錯了，重填
      </button>
    )
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        setError(null)
        if (!LAST5_RE.test(last5)) {
          setError(EVENT_RPC_ERROR_MESSAGE.LAST5_INVALID)
          return
        }
        execute({ tenantSlug, code, token, last5 })
      }}
    >
      <div className="flex flex-wrap items-center gap-3">
        <input
          aria-label="轉出帳號的末 5 碼"
          value={last5}
          onChange={(e) => setLast5(e.target.value.replace(/[^0-9]/g, '').slice(0, 5))}
          inputMode="numeric"
          autoComplete="off"
          maxLength={5}
          placeholder="12345"
          aria-invalid={Boolean(error)}
          className="font-mono h-12 w-[10.5rem] rounded-xl border-2 border-border bg-background px-4 text-center text-xl tracking-[0.5em] outline-none focus-visible:border-foreground aria-invalid:border-rose-500"
        />
        <Button type="submit" size="pill" disabled={isPending}>
          {isPending ? '送出中…' : '送出'}
        </Button>
        {mode === 'edit' && (
          <Button
            type="button"
            variant="ghost"
            size="pill"
            disabled={isPending}
            onClick={() => {
              setOpen(false)
              setError(null)
            }}
          >
            先不要
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="font-cjk mt-2 text-sm text-rose-600">
          {error}
        </p>
      )}
    </form>
  )
}
