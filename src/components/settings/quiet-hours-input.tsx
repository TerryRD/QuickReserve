'use client'
import { cn } from '@/lib/utils'
import { Switch } from '@/components/ui/switch'

export function QuietHoursInput({
  start,
  end,
  onChange,
  className,
}: {
  start: string | null
  end: string | null
  onChange: (next: { start: string | null; end: string | null }) => void
  className?: string
}) {
  const enabled = start !== null && end !== null
  return (
    <div className={cn('rounded-2xl border border-border bg-card p-5', className)}>
      <div className="flex items-center justify-between gap-3">
        <span className="font-cjk text-sm font-semibold">勿擾時段</span>
        <Switch
          checked={enabled}
          aria-label="勿擾時段"
          onCheckedChange={(next) =>
            onChange(next ? { start: '22:00', end: '07:00' } : { start: null, end: null })
          }
        />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <input
          type="time"
          value={start ?? ''}
          disabled={!enabled}
          onChange={(e) => onChange({ start: e.target.value, end })}
          className="font-mono rounded-md border border-border bg-background px-3 py-2 text-sm disabled:opacity-40"
        />
        <span className="font-mono text-xs text-muted-foreground">至</span>
        <input
          type="time"
          value={end ?? ''}
          disabled={!enabled}
          onChange={(e) => onChange({ start, end: e.target.value })}
          className="font-mono rounded-md border border-border bg-background px-3 py-2 text-sm disabled:opacity-40"
        />
      </div>
      <p className="font-cjk mt-3 text-xs text-muted-foreground">
        勿擾時段內不推播，通知仍會出現在站內的通知清單。可以跨午夜（例：22:00 到隔天 07:00）。
      </p>
    </div>
  )
}
