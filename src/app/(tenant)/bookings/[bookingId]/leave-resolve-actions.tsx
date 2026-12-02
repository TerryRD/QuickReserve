'use client'

import { useId, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { resolveLeaveRequestAction } from '../actions'
import type { RescheduleChoice } from './leave-request-view'

/** 處理說明上限，與資料庫函式的 REASON_TOO_LONG、Server Action 的檢查一致 */
const NOTE_MAX = 500

type Decision = 'approve_reschedule' | 'approve_refund' | 'reject'

const SUCCESS_MESSAGE: Record<Decision, string> = {
  approve_reschedule: '已同意改期',
  approve_refund: '已同意退回',
  reject: '已回覆不同意',
}

/**
 * 教練處理請假申請（示意圖 M8 ①②，terry 2026/11/30 決定 2）：單選處理方式＋處理說明＋一顆「送出處理」。
 * 「同意改期」能不能選由伺服器端算好傳入（學員沒附時段、或那個時段已不能用時停用並顯示原因）。
 * 送出失敗留在原畫面、保留已選與已填的內容；成功後重新整理頁面，區塊變成處理後的紀錄。
 */
export default function LeaveResolveActions({
  requestId,
  reschedule,
}: {
  requestId: string
  reschedule: RescheduleChoice
}) {
  const router = useRouter()
  const [decision, setDecision] = useState<Decision | null>(null)
  const [note, setNote] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const groupLabelId = useId()
  const noteId = useId()
  const name = useId()

  const { execute, isPending } = useAction(resolveLeaveRequestAction, {
    onSuccess: () => {
      setErrorMessage(null)
      if (decision) toast.success(SUCCESS_MESSAGE[decision])
      router.refresh()
    },
    onError: ({ error }) => {
      const message =
        error.serverError?.message ??
        (error.validationErrors ? '請確認處理方式與處理說明後再送出' : '送出失敗，請稍後再試')
      setErrorMessage(message)
      toast.error(message)
    },
  })

  const trimmed = note.trim()
  const canSubmit =
    !!decision &&
    (decision !== 'reject' || trimmed.length > 0) &&
    trimmed.length <= NOTE_MAX &&
    !isPending

  const options: { value: Decision; label: string; hint: string; disabled: boolean }[] = [
    {
      value: 'approve_reschedule',
      label: '同意改期',
      hint: reschedule.allowed ? reschedule.hint : reschedule.reason,
      disabled: !reschedule.allowed,
    },
    {
      value: 'approve_refund',
      label: '同意退回',
      hint: '取消這筆預約，退回學員 1 堂',
      disabled: false,
    },
    {
      value: 'reject',
      label: '不同意',
      hint: '預約照舊，學員要照原時間上課',
      disabled: false,
    },
  ]

  return (
    <form
      className="flex w-full flex-col gap-2.5"
      onSubmit={(e) => {
        e.preventDefault()
        if (!canSubmit || !decision) return
        setErrorMessage(null)
        execute({ requestId, decision, ...(trimmed ? { note: trimmed } : {}) })
      }}
    >
      <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
        請在開課前處理。開課前沒有處理，就視為不同意。
      </p>

      <div role="radiogroup" aria-labelledby={groupLabelId} className="flex flex-col gap-1.5">
        <div id={groupLabelId} className="text-xs font-semibold">
          處理方式＊
        </div>
        {options.map((o) => {
          const hintId = `${name}-${o.value}-hint`
          return (
            <label
              key={o.value}
              className={cn(
                'flex items-start gap-2.5 rounded-lg border border-border px-3 py-2 transition has-[:checked]:border-foreground',
                o.disabled || isPending
                  ? 'cursor-not-allowed opacity-50'
                  : 'cursor-pointer hover:border-foreground/40',
              )}
            >
              <input
                type="radio"
                name={name}
                value={o.value}
                checked={decision === o.value}
                disabled={o.disabled || isPending}
                onChange={() => {
                  if (!o.disabled) setDecision(o.value)
                }}
                aria-describedby={hintId}
                className="mt-0.5 size-4 shrink-0 accent-foreground"
              />
              <span className="min-w-0">
                <span className="block font-semibold">{o.label}</span>
                <span id={hintId} className="block text-xs text-muted-foreground">
                  {o.hint}
                </span>
              </span>
            </label>
          )
        })}
      </div>

      <label htmlFor={noteId} className="text-xs font-semibold">
        處理說明
        <span className="font-normal text-muted-foreground">（選「不同意」時必填）</span>
      </label>
      <textarea
        id={noteId}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={NOTE_MAX}
        rows={3}
        disabled={isPending}
        required={decision === 'reject'}
        placeholder="學員會看到這段說明"
        className="font-cjk min-h-[72px] rounded-xl border border-border bg-card px-3 py-2 text-[13px] focus:outline-none focus:ring-2 focus:ring-foreground/20 disabled:opacity-50"
      />
      <div className="text-right text-xs text-muted-foreground">
        {note.length} / {NOTE_MAX}
      </div>

      {errorMessage && (
        <p role="alert" className="text-xs text-rose-600">
          {errorMessage}
        </p>
      )}

      <div className="flex justify-end">
        <Button type="submit" disabled={!canSubmit}>
          {isPending ? '...' : '送出處理'}
        </Button>
      </div>
    </form>
  )
}
