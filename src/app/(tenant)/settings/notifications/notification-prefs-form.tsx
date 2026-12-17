'use client'

import { useState, useRef } from 'react'
import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import { Trash2 } from 'lucide-react'
import { NotificationSettingsForm } from '@/components/settings/notification-settings-form'
import { SectionHead } from '@/components/ui/section-head'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { formatTaipeiDateTime } from '@/lib/taipei-time'
import type { NotificationSettingsInitial } from '@/lib/notification-settings'
import { removePushDeviceAction, updateCheckinReminderAction } from './actions'

type DeviceRow = {
  id: string
  label: string
  ua: string | null
  last_used_at: string | null
}

export default function NotificationPrefsForm({
  devices,
  settings,
  checkinReminderMinutes,
  isOwner,
}: {
  devices: DeviceRow[]
  settings: NotificationSettingsInitial
  checkinReminderMinutes: number | null
  isOwner: boolean
}) {
  const [minutes, setMinutes] = useState<number | null>(checkinReminderMinutes)
  const [draft, setDraft] = useState<string>(String(checkinReminderMinutes ?? 15))
  const lastSavedCheckin = useRef<number | null>(checkinReminderMinutes)

  const { execute: saveCheckin } = useAction(updateCheckinReminderAction, {
    onSuccess: () => toast.success('已更新簽到提醒設定'),
    onError: ({ error }) => {
      // revert optimistic state to the last persisted value
      setMinutes(lastSavedCheckin.current)
      setDraft(String(lastSavedCheckin.current ?? 15))
      toast.error(error.serverError?.message ?? '更新失敗')
    },
  })

  const clampMinutes = (v: number) => Math.min(180, Math.max(1, v))

  function persistCheckin(next: number | null) {
    if (next === lastSavedCheckin.current) return // no-op: avoids redundant saves
    lastSavedCheckin.current = next
    setMinutes(next)
    saveCheckin({ minutes: next })
  }

  const { execute: executeRemove, isPending: removePending } = useAction(removePushDeviceAction, {
    onSuccess: () => toast.success('已移除裝置'),
    onError: ({ error }) => toast.error(error.serverError?.message ?? '移除失敗'),
  })

  return (
    <>
      {/* Device list */}
      <section>
        <SectionHead
          kicker="DEVICES · 已訂閱裝置"
          title="所有裝置"
          eng="DEVICES"
          hint="已訂閱推播的裝置清單。移除後該裝置不再收到推播。"
        />
        {devices.length === 0 ? (
          <div className="font-cjk rounded-2xl border border-dashed border-border bg-muted/40 p-6 text-center text-sm text-muted-foreground">
            尚無訂閱裝置 — 請先在上方「此裝置訂閱」啟用推播
          </div>
        ) : (
          <ul className="space-y-2">
            {devices.map((d) => (
              <li
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4 shadow-[0_8px_24px_-18px_rgba(0,0,0,0.18)]"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-cjk truncate text-sm font-semibold">{d.label}</div>
                  <div className="font-mono mt-0.5 text-xs text-muted-foreground">
                    最後使用{' '}
                    {d.last_used_at
                      ? formatTaipeiDateTime(d.last_used_at, { withYear: true })
                      : '—'}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={removePending}
                  onClick={() => executeRemove({ id: d.id })}
                  className="text-destructive"
                >
                  <Trash2 className="size-3.5" />
                  移除
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 推播的事件 + 勿擾時段 + 儲存列（與學員端共用）；課前簽到提醒放在儲存列之前 */}
      <NotificationSettingsForm audience="tenant" initial={settings}>
        {/* Checkin reminder (owner-only) */}
        {isOwner && (
          <section>
            <SectionHead
              kicker="CHECKIN · 課前提醒"
              title="課前簽到提醒"
              eng="PRE-CLASS REMINDER"
              hint="開課前提醒學員完成簽到，適用於整個工作室"
            />
            <div className="rounded-2xl border border-border bg-card p-5">
              <div className="flex items-center justify-between gap-3">
                <span className="font-cjk text-sm font-semibold">課前提醒學員簽到</span>
                <Switch
                  checked={minutes !== null}
                  aria-label="課前提醒學員簽到"
                  onCheckedChange={(next) => {
                    if (next) {
                      const n = clampMinutes(parseInt(draft, 10) || 15)
                      setDraft(String(n))
                      persistCheckin(n)
                    } else {
                      persistCheckin(null)
                    }
                  }}
                />
              </div>
              {minutes !== null && (
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <Input
                    type="number"
                    min={1}
                    max={180}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={() => {
                      const parsed = parseInt(draft, 10)
                      const n = Number.isNaN(parsed) ? (minutes ?? 15) : clampMinutes(parsed)
                      setDraft(String(n))
                      persistCheckin(n)
                    }}
                    className="w-20"
                  />
                  <span className="font-cjk text-sm text-muted-foreground">分鐘前</span>
                </div>
              )}
              <p className="font-cjk mt-3 text-xs text-muted-foreground">
                預設 15 分鐘；關閉則不提醒。
              </p>
            </div>
          </section>
        )}
      </NotificationSettingsForm>
    </>
  )
}
