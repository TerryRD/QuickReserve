'use client'

import { useState } from 'react'
import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { updateNotificationPreferencesAction } from './actions'

type Prefs = {
  weekly_summary_enabled: boolean
  booking_status_changes_enabled: boolean
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 rounded-full transition-colors ${
        checked ? 'bg-emerald-500' : 'bg-slate-300'
      }`}
    >
      <div
        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0.5'
        }`}
      />
    </button>
  )
}

export default function PreferencesForm({ initial }: { initial: Prefs }) {
  const [weeklySummary, setWeeklySummary] = useState(initial.weekly_summary_enabled)
  const [bookingStatusChanges, setBookingStatusChanges] = useState(
    initial.booking_status_changes_enabled,
  )

  const { execute, isPending } = useAction(updateNotificationPreferencesAction, {
    onSuccess: () => toast.success('已儲存'),
    onError: ({ error }) => toast.error(error.serverError?.message ?? '儲存失敗'),
  })

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault()
        execute({
          weeklySummary,
          bookingStatusChanges,
        })
      }}
    >
      <Row
        title="每週日 20:00 收到下週預覽"
        subtitle="看到下週所有預約安排"
        checked={weeklySummary}
        onChange={setWeeklySummary}
      />

      <Row
        title="預約狀態變更立即通知"
        subtitle="新預約、確認、取消"
        checked={bookingStatusChanges}
        onChange={setBookingStatusChanges}
      />

      <Button type="submit" disabled={isPending}>
        {isPending ? '儲存中...' : '儲存設定'}
      </Button>
    </form>
  )
}

function Row({
  title,
  subtitle,
  checked,
  onChange,
  children,
}: {
  title: string
  subtitle: string
  checked: boolean
  onChange: (v: boolean) => void
  children?: React.ReactNode
}) {
  return (
    <div className="border-b pb-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-sm font-medium">{title}</div>
          <div className="mt-1 text-xs text-slate-500">{subtitle}</div>
        </div>
        <Toggle checked={checked} onChange={onChange} />
      </div>
      {children}
    </div>
  )
}
