import { createSupabaseServerClient } from '@/lib/supabase/server'
import PushOptIn from '@/components/push-opt-in'
import { NotificationSettingsForm } from '@/components/settings/notification-settings-form'
import { loadNotificationSettings } from '@/lib/notification-settings'

export default async function NotificationPreferences({ userId }: { userId: string }) {
  const supabase = await createSupabaseServerClient()
  const settings = await loadNotificationSettings(supabase, userId, 'customer')

  return (
    <div className="space-y-6">
      <header>
        <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
          SETTINGS · 通知
        </div>
        <h1 className="font-display mt-2 text-3xl uppercase">
          通知<span className="font-cjk">設定</span>
        </h1>
        <p className="font-cjk mt-2 text-sm text-muted-foreground">
          選擇哪些事件要推播到裝置，並設定勿擾時段。事件類的通知都會留在站內的通知清單。
        </p>
      </header>
      <PushOptIn />
      <NotificationSettingsForm audience="customer" initial={settings} />
    </div>
  )
}
