'use client'

import { useState, type ReactNode } from 'react'
import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import { QuietHoursInput } from '@/components/settings/quiet-hours-input'
import { SectionHead } from '@/components/ui/section-head'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { formatTaipeiTime } from '@/lib/taipei-time'
import { configurableEventsFor } from '@/lib/notification-events'
import type { ConfigurableEventKey, NotificationSettingsInitial } from '@/lib/notification-settings'
import { saveNotificationSettingsAction } from './actions'

/**
 * 推播設定表單（教練端與學員端共用）：推播的事件開關、勿擾時段、儲存列。
 * children 會畫在勿擾時段之後、儲存列之前（教練端放「課前簽到提醒」）。
 */
export function NotificationSettingsForm({
  audience,
  initial,
  children,
}: {
  audience: 'customer' | 'tenant'
  initial: NotificationSettingsInitial
  children?: ReactNode
}) {
  const events = configurableEventsFor(audience)
  const [webPush, setWebPush] = useState(initial.webPush)
  const [quietStart, setQuietStart] = useState<string | null>(initial.quietStart)
  const [quietEnd, setQuietEnd] = useState<string | null>(initial.quietEnd)
  const [savedAt, setSavedAt] = useState<Date | null>(null)

  const { execute: executeSave, isPending: savePending } = useAction(
    saveNotificationSettingsAction,
    {
      onSuccess: () => {
        setSavedAt(new Date())
        toast.success('已儲存通知偏好')
      },
      onError: ({ error }) => toast.error(error.serverError?.message ?? '儲存失敗'),
    },
  )

  const onToggle = (key: ConfigurableEventKey, next: boolean) => {
    setWebPush((prev) => ({ ...prev, [key]: next }))
  }

  const onQuietHoursChange = (next: { start: string | null; end: string | null }) => {
    setQuietStart(next.start)
    setQuietEnd(next.end)
  }

  const onSave = () => {
    // 資料庫回傳的是 HH:MM:SS；統一成 HH:MM，空字串視為沒設
    const normalise = (v: string | null) => (v ? v.slice(0, 5) : null)
    executeSave({
      webPush,
      quietStart: normalise(quietStart),
      quietEnd: normalise(quietEnd),
    })
  }

  return (
    <>
      {/* 推播的事件 */}
      <section>
        <SectionHead
          kicker="WEB PUSH · 推播事件"
          title="推播的事件"
          eng="EVENTS"
          hint="打開的事件會推播到裝置；關掉的只會出現在站內的通知清單。"
        />
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          {events.map((ev, i) => {
            const key = ev.key as ConfigurableEventKey
            return (
              <div
                key={key}
                className={cn(
                  'flex items-center justify-between gap-3 px-5 py-3',
                  i < events.length - 1 && 'border-b border-border',
                )}
              >
                <span className="font-cjk text-sm">{ev.label}</span>
                <Switch
                  checked={webPush[key] ?? true}
                  aria-label={ev.label}
                  onCheckedChange={(next) => onToggle(key, next)}
                />
              </div>
            )
          })}
        </div>
      </section>

      {/* 勿擾時段 */}
      <section>
        <SectionHead
          kicker="DND · 勿擾時段"
          title="勿擾時段"
          eng="QUIET HOURS"
          hint="勿擾時段內不推播，通知仍會出現在站內的通知清單。"
        />
        <QuietHoursInput start={quietStart} end={quietEnd} onChange={onQuietHoursChange} />
      </section>

      {children}

      {/* 儲存列 */}
      <div className="flex items-center justify-end gap-3 pt-2">
        {savedAt && !savePending && (
          <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
            已儲存 {formatTaipeiTime(savedAt)}
          </span>
        )}
        <Button
          type="button"
          variant="default"
          size="pill"
          withArrow="inline"
          onClick={onSave}
          disabled={savePending}
        >
          {savePending ? '儲存中…' : '儲存設定'}
        </Button>
      </div>
    </>
  )
}
