'use client'

// 取消原因的輸入框（取消報名、取消活動共用）。上限用 CANCEL_REASON_MAX，與資料庫相同。
import { useId, type ReactNode } from 'react'
import { CANCEL_REASON_MAX } from '@/lib/events/event-terms'
import { charLength } from '@/lib/events/questions'
import { trimReason } from './roster-schemas'

/** 去頭尾空白後 1～上限字才可以送出 */
export function isReasonValid(value: string): boolean {
  const trimmed = trimReason(value)
  return trimmed.length > 0 && charLength(trimmed) <= CANCEL_REASON_MAX
}

export function ReasonField({
  value,
  onChange,
  disabled,
  label,
  placeholder,
  note,
}: {
  value: string
  onChange: (next: string) => void
  disabled: boolean
  label: ReactNode
  placeholder: string
  note?: ReactNode
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={CANCEL_REASON_MAX}
        rows={3}
        disabled={disabled}
        placeholder={placeholder}
        className="font-cjk min-h-[72px] rounded-xl border border-border bg-card px-3 py-2 text-[13px] focus:outline-none focus:ring-2 focus:ring-foreground/20 disabled:opacity-50"
      />
      <div className="flex items-start justify-between gap-3 text-xs text-muted-foreground">
        <span>{note}</span>
        <span className="shrink-0">
          {charLength(value)} / {CANCEL_REASON_MAX}
        </span>
      </div>
    </div>
  )
}
