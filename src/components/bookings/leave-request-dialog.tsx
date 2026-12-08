'use client'

// 學員的請假申請對話框（示意圖 M3 版本 A：對話框裡直接列出可以改去的時段）。
// 純畫面元件：不自己查資料、不直接呼叫 server action；時段與送出由使用的頁面傳入。
// 版型沿用 cancel-reason-dialog.tsx（標題、說明、輸入、左邊「返回」）。

import { useId, useState } from 'react'
import { Check } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { formatTaipeiDateTime, formatTaipeiTime, taipeiDateKey } from '@/lib/taipei-time'
import { cn } from '@/lib/utils'

/** 原因最多幾個字，與資料庫函式、submitLeaveRequestAction 的 zod 驗證一致 */
const REASON_MAX = 500
/** onSubmit 丟出例外（不是回傳 ok: false）時給使用者看的訊息 */
const UNKNOWN_ERROR_MESSAGE = '操作失敗，請稍後再試'

export type LeaveSlotOption = {
  id: string
  startAt: string // ISO
  endAt: string
  /** 剩餘名額；null＝不顯示（一對一） */
  remaining: number | null
}

export type LeaveRequestDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 這筆預約的摘要，顯示在對話框上方（服務名稱、原上課時間） */
  booking: { serviceName: string; startAt: string; endAt: string }
  /** 為什麼要走請假申請（顯示對應的一句說明） */
  leaveReason: 'past_deadline' | 'group_min'
  /** 可以改去的時段：'loading'＝讀取中；'error'＝讀取失敗；陣列＝讀到了（可能是空的） */
  slots: LeaveSlotOption[] | 'loading' | 'error'
  /** 時段清單涵蓋接下來幾天（說明文字「接下來 N 天」用；由查詢時段的頁面傳入，不在這裡寫死） */
  slotRangeDays: number
  /** 送出。回傳 { ok: true } 或 { ok: false, message }（message 已是給使用者看的中文） */
  onSubmit: (input: {
    reason: string
    requestedSlotId: string | null
  }) => Promise<{ ok: true } | { ok: false; message: string }>
}

const LEAVE_REASON_TEXT: Record<LeaveRequestDialogProps['leaveReason'], string> = {
  past_deadline: '已過取消期限，要請教練同意。',
  group_min: '這堂課目前剛好達到開班人數，取消或改期需要教練同意。',
}

/** 去掉頭尾空白（含全形空白）後 1～500 字才算合格；不合格回傳 null */
export function normalizeLeaveReason(input: string): string | null {
  const reason = input.trim()
  if (reason.length === 0 || reason.length > REASON_MAX) return null
  return reason
}

/** 日期標頭，例：12/04（五）（沿用 formatTaipeiDateTime 的日期部分） */
function formatDayHeading(iso: string): string {
  return formatTaipeiDateTime(iso).replace(/\s*\d{2}:\d{2}$/, '')
}

/** 依台灣日期分組，保持傳入的先後順序 */
function groupSlotsByDay(slots: LeaveSlotOption[]) {
  const groups: { key: string; heading: string; slots: LeaveSlotOption[] }[] = []
  for (const slot of slots) {
    const key = taipeiDateKey(slot.startAt)
    const last = groups[groups.length - 1]
    if (last && last.key === key) last.slots.push(slot)
    else groups.push({ key, heading: formatDayHeading(slot.startAt), slots: [slot] })
  }
  return groups
}

export default function LeaveRequestDialog({
  open,
  onOpenChange,
  booking,
  leaveReason,
  slots,
  slotRangeDays,
  onSubmit,
}: LeaveRequestDialogProps) {
  const [reasonInput, setReasonInput] = useState('')
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [prevOpen, setPrevOpen] = useState(open)
  const reasonId = useId()
  const slotLabelId = useId()

  // 每次打開都從空白開始（不論是怎麼關掉的）
  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) {
      setReasonInput('')
      setSelectedSlotId(null)
      setErrorMessage(null)
    }
  }

  const slotList = Array.isArray(slots) ? slots : null
  // 清單換過後，已選的時段不在裡面就視為沒選，避免送出看不到的時段
  const requestedSlotId =
    slotList && selectedSlotId !== null && slotList.some((s) => s.id === selectedSlotId)
      ? selectedSlotId
      : null
  const reason = normalizeLeaveReason(reasonInput)

  function handleOpenChange(next: boolean) {
    // 送出中不關閉，避免結果回來時對話框已不在
    if (!next && submitting) return
    onOpenChange(next)
  }

  function toggleSlot(id: string) {
    setSelectedSlotId((current) => (current === id ? null : id))
  }

  async function handleSubmit() {
    if (reason === null || submitting) return
    setSubmitting(true)
    setErrorMessage(null)
    try {
      const result = await onSubmit({ reason, requestedSlotId })
      if (result.ok) {
        setReasonInput('')
        setSelectedSlotId(null)
        onOpenChange(false)
      } else {
        setErrorMessage(result.message)
      }
    } catch {
      setErrorMessage(UNKNOWN_ERROR_MESSAGE)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <AlertDialogHeader>
          <AlertDialogTitle>請假申請</AlertDialogTitle>
          <AlertDialogDescription>
            {formatTaipeiDateTime(booking.startAt)} {booking.serviceName}。
            {LEAVE_REASON_TEXT[leaveReason]}教練可以幫您改期，或取消並退回 1 堂。
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="-mx-4 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4">
          <div className="flex flex-col gap-2">
            <label htmlFor={reasonId} className="text-sm font-medium">
              請假原因＊
            </label>
            <textarea
              id={reasonId}
              value={reasonInput}
              onChange={(e) => setReasonInput(e.target.value)}
              maxLength={REASON_MAX}
              rows={3}
              disabled={submitting}
              className="font-cjk min-h-[72px] rounded-xl border border-border bg-card px-3 py-2 text-[13px] focus:outline-none focus:ring-2 focus:ring-foreground/20 disabled:opacity-50"
            />
            <div className="text-right text-xs text-muted-foreground">
              {reasonInput.length} / {REASON_MAX}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div id={slotLabelId} className="text-sm font-medium">
              想改到哪個時段
              <span className="font-normal text-muted-foreground">（選填）</span>
            </div>

            {slots === 'loading' && (
              <p role="status" className="text-xs text-muted-foreground">
                正在讀取可以改去的時段…
              </p>
            )}

            {slots === 'error' && (
              <p role="alert" className="text-xs text-destructive">
                目前無法取得可以改去的時段，請稍後再試
              </p>
            )}

            {slotList && slotList.length === 0 && (
              <p className="text-xs text-muted-foreground">
                接下來 {slotRangeDays} 天沒有可以改去的時段。
              </p>
            )}

            {slotList && slotList.length > 0 && (
              <div role="radiogroup" aria-labelledby={slotLabelId} className="flex flex-col gap-2">
                {groupSlotsByDay(slotList).map((group) => (
                  <div key={group.key} className="flex flex-col gap-1.5">
                    <div className="font-mono text-[11px] tracking-[0.08em] text-muted-foreground">
                      {group.heading}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {group.slots.map((slot) => {
                        const isSelected = requestedSlotId === slot.id
                        const time = `${formatTaipeiTime(slot.startAt)}–${formatTaipeiTime(slot.endAt)}`
                        const remainingText =
                          slot.remaining === null ? '' : `，剩 ${slot.remaining} 位`
                        return (
                          <button
                            key={slot.id}
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            aria-label={`${group.heading} ${time}${remainingText}`}
                            disabled={submitting}
                            onClick={() => toggleSlot(slot.id)}
                            className={cn(
                              'inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 font-mono text-[12.5px] transition disabled:opacity-50',
                              isSelected
                                ? 'border-foreground bg-primary text-primary-foreground'
                                : 'border-border bg-card text-foreground hover:border-foreground/40',
                            )}
                          >
                            {isSelected && <Check className="size-3" strokeWidth={3} />}
                            {formatTaipeiTime(slot.startAt)}
                            {slot.remaining !== null && (
                              <span
                                className={cn(
                                  'font-cjk text-[11px]',
                                  isSelected ? 'opacity-80' : 'text-muted-foreground',
                                )}
                              >
                                剩 {slot.remaining} 位
                              </span>
                            )}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {slots !== 'loading' && (
              <p className="text-xs text-muted-foreground">
                {slotList && slotList.length > 0
                  ? `只列出同一個課程、接下來 ${slotRangeDays} 天還有名額的時段。不選的話，教練只能同意取消並退回，或不同意。`
                  : '也可以不附時段直接送出，教練只能同意取消並退回，或不同意。'}
              </p>
            )}
          </div>

          <div className="rounded-lg bg-muted px-3 py-2 text-[12.5px] text-muted-foreground">
            教練在開課前沒處理，就視為不同意。
          </div>

          {errorMessage && (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage}
            </p>
          )}
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel disabled={submitting}>返回</AlertDialogCancel>
          <AlertDialogAction
            disabled={reason === null || submitting}
            aria-busy={submitting}
            onClick={handleSubmit}
          >
            送出請假申請
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
