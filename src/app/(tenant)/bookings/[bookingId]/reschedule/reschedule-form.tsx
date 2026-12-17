'use client'

import { useId, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { rescheduleBookingByTenantAction } from '../../actions'
import type { RescheduleDay } from './reschedule-options'

/** 原因上限，與資料庫函式的 REASON_TOO_LONG、Server Action 的檢查一致 */
const REASON_MAX = 500

/**
 * 代改期表單（示意圖 M10）：依日期列出的時段（單選）＋必填原因＋確認改期。
 * 成功後到新預約的明細頁；失敗時留在原畫面、保留已選的時段與原因。
 */
export default function RescheduleForm({
  bookingId,
  days,
}: {
  bookingId: string
  days: RescheduleDay[]
}) {
  const router = useRouter()
  const [slotId, setSlotId] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const reasonId = useId()
  const groupLabelId = useId()

  const { execute, isPending } = useAction(rescheduleBookingByTenantAction, {
    onSuccess: ({ data }) => {
      toast.success('已改期')
      if (data?.newBookingId) router.push(`/bookings/${data.newBookingId}`)
    },
    onError: ({ error }) =>
      toast.error(
        error.serverError?.message ??
          (error.validationErrors ? '請確認時段與原因後再送出' : '改期失敗，請稍後再試'),
      ),
  })

  const trimmed = reason.trim()
  const canSubmit = !!slotId && trimmed.length > 0 && trimmed.length <= REASON_MAX && !isPending

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault()
        if (!canSubmit || !slotId) return
        execute({ bookingId, newSlotId: slotId, reason: trimmed })
      }}
    >
      <Card>
        <CardContent className="space-y-3 p-5">
          <h2 id={groupLabelId} className="text-sm font-semibold">
            選新的時段＊
          </h2>
          <p className="hidden text-xs text-muted-foreground sm:block">
            只列出同一個服務、還沒開課、還有名額的時段，包含其他成員的時段。
          </p>
          <div role="radiogroup" aria-labelledby={groupLabelId} className="flex flex-col gap-1.5">
            {days.map((day) => (
              <div key={day.key} className="flex flex-col gap-1.5">
                <div className="mt-2 text-xs font-semibold text-slate-600">{day.label}</div>
                {day.slots.map((s) => {
                  const selected = slotId === s.id
                  const detail = [s.memberName, s.seatsLabel].filter(Boolean).join(' · ')
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={isPending}
                      onClick={() => setSlotId(s.id)}
                      className={cn(
                        'flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-sm transition disabled:opacity-50',
                        selected ? 'border-foreground' : 'border-border hover:border-foreground/40',
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          'size-3.5 shrink-0 rounded-full border',
                          selected ? 'border-[4.5px] border-foreground' : 'border-slate-400',
                        )}
                      />
                      <span>
                        {s.timeLabel}
                        {detail && <small className="text-muted-foreground"> · {detail}</small>}
                      </span>
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-2 p-5">
          <label htmlFor={reasonId} className="text-sm font-medium">
            原因＊
          </label>
          <textarea
            id={reasonId}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={REASON_MAX}
            rows={3}
            disabled={isPending}
            placeholder="學員會看到這段原因"
            className="font-cjk min-h-[72px] rounded-xl border border-border bg-card px-3 py-2 text-[13px] focus:outline-none focus:ring-2 focus:ring-foreground/20 disabled:opacity-50"
          />
          <div className="text-right text-xs text-muted-foreground">
            {reason.length} / {REASON_MAX}
          </div>
          <div className="flex justify-end gap-2">
            <Link
              href={`/bookings/${bookingId}`}
              className={cn(buttonVariants({ variant: 'outline' }))}
            >
              返回
            </Link>
            <Button type="submit" disabled={!canSubmit}>
              {isPending ? '...' : '確認改期'}
            </Button>
          </div>
        </CardContent>
      </Card>
    </form>
  )
}
