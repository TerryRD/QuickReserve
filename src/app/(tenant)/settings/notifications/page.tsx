// src/app/(tenant)/settings/notifications/page.tsx
import { requireTenantMember } from '@/lib/auth/get-session'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { Kicker } from '@/components/ui/kicker'
import { SubNav } from '@/components/shell/sub-nav'
import { SectionHead } from '@/components/ui/section-head'
import PushOptIn from '@/components/push-opt-in'
import NotificationPrefsForm from './notification-prefs-form'
import { loadNotificationSettings } from '@/lib/notification-settings'
import { EVENTS_ENABLED } from '@/lib/events/flags'

const SETTINGS_NAV_ITEMS = [
  { href: '/settings/profile', label: '公開頁', eng: 'PROFILE' },
  { href: '/settings/notifications', label: '通知', eng: 'NOTIF' },
  { href: '/calendar/availability', label: '作息', eng: 'AVAILABILITY' },
  { href: '/calendar/rules', label: '重複', eng: 'RULES' },
  // 活動報名的收款帳號；上線開關沒開時不顯示
  ...(EVENTS_ENABLED ? [{ href: '/settings/payment', label: '收款', eng: 'PAYMENT' }] : []),
]

function deviceLabelFromUA(ua: string | null): string {
  if (!ua) return '未知裝置'
  // OS
  let os = ''
  if (/iphone/i.test(ua)) os = 'iPhone'
  else if (/ipad/i.test(ua)) os = 'iPad'
  else if (/android/i.test(ua)) os = 'Android'
  else if (/macintosh|mac os x/i.test(ua)) os = 'Mac'
  else if (/windows/i.test(ua)) os = 'Windows'
  else if (/linux/i.test(ua)) os = 'Linux'
  // Browser
  let browser = ''
  if (/edg\//i.test(ua)) browser = 'Edge'
  else if (/chrome\//i.test(ua)) browser = 'Chrome'
  else if (/firefox\//i.test(ua)) browser = 'Firefox'
  else if (/safari\//i.test(ua)) browser = 'Safari'
  if (os && browser) return `${os} · ${browser}`
  if (os) return os
  if (browser) return browser
  return ua.split(' ')[0] ?? '未知裝置'
}

export default async function SettingsNotificationsPage() {
  const session = await requireTenantMember()
  const supabase = await createSupabaseServerClient()

  const isOwner = session.role === 'tenant_owner'

  const [settings, { data: deviceRows }, { data: tenantRow }] = await Promise.all([
    loadNotificationSettings(supabase, session.userId, 'tenant'),
    supabase
      .from('push_subscriptions')
      .select('id, user_agent, last_used_at')
      .eq('user_id', session.userId)
      .order('last_used_at', { ascending: false }),
    isOwner
      ? supabase
          .from('tenants')
          .select('checkin_reminder_minutes')
          .eq('id', session.tenantId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ])

  const devices = (deviceRows ?? []).map((d) => ({
    id: d.id,
    label: deviceLabelFromUA(d.user_agent),
    ua: d.user_agent,
    last_used_at: d.last_used_at,
  }))

  return (
    <div className="space-y-7 pb-12">
      <div>
        <Kicker>SETTINGS · 教練設定</Kicker>
        <h1 className="font-display font-cjk mt-2 text-3xl font-black uppercase sm:text-4xl">
          通知偏好
        </h1>
        <p className="font-cjk mt-2 text-sm text-muted-foreground">
          選擇哪些事件要推播到裝置，並設定勿擾時段。事件類的通知都會留在站內的通知清單。
        </p>
      </div>

      <SubNav items={SETTINGS_NAV_ITEMS} active="/settings/notifications" />

      {/* Web Push subscription card (this device) */}
      <section>
        <SectionHead
          kicker="WEB PUSH · 推播訂閱"
          title="此裝置訂閱"
          eng="THIS DEVICE"
          hint="允許瀏覽器在背景接收提醒"
        />
        <PushOptIn />
      </section>

      {/* 所有裝置 + 推播的事件 + 勿擾時段 + 課前簽到提醒 + 儲存列（client form） */}
      <NotificationPrefsForm
        devices={devices}
        settings={settings}
        checkinReminderMinutes={isOwner ? (tenantRow?.checkin_reminder_minutes ?? null) : null}
        isOwner={isOwner}
      />
    </div>
  )
}
