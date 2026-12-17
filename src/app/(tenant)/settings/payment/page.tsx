// src/app/(tenant)/settings/payment/page.tsx
// 收款帳號（示意圖 E3）：教練團隊成員都看得到，只有 Owner 可以改。
import { notFound } from 'next/navigation'
import { requireTenantMember } from '@/lib/auth/get-session'
import { memberNameOrRole } from '@/lib/auth/display-name'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { EVENTS_ENABLED } from '@/lib/events/flags'
import { getTenantPaymentSettings } from '@/lib/events/queries'
import PaymentSettingsView, {
  type PaymentSettingsViewProps,
} from './_components/payment-settings-view'
import { safeErrorForLog } from '@/lib/events/event-rpc-errors'

const SETTINGS_NAV_ITEMS = [
  { href: '/settings/profile', label: '公開頁', eng: 'PROFILE' },
  { href: '/settings/notifications', label: '通知', eng: 'NOTIF' },
  { href: '/calendar/availability', label: '作息', eng: 'AVAILABILITY' },
  { href: '/calendar/rules', label: '重複', eng: 'RULES' },
  { href: '/settings/payment', label: '收款', eng: 'PAYMENT' },
]

export default async function PaymentSettingsPage() {
  if (!EVENTS_ENABLED) notFound()
  const session = await requireTenantMember()
  const canEdit = session.role === 'tenant_owner'
  const base = { navItems: SETTINGS_NAV_ITEMS, canEdit }

  let props: PaymentSettingsViewProps
  try {
    const supabase = await createSupabaseServerClient()
    const row = await getTenantPaymentSettings(supabase, session.tenantId)
    let byName: string | null = null
    if (row?.updated_by) {
      const { data: member, error } = await supabase
        .from('tenant_members')
        .select('role, display_name, invited_email')
        .eq('tenant_id', session.tenantId)
        .eq('user_id', row.updated_by)
        .maybeSingle()
      if (error) throw error
      if (member) {
        byName = memberNameOrRole({
          displayName: member.display_name,
          invitedEmail: member.invited_email,
          role: member.role === 'owner' ? 'owner' : 'staff',
        })
      }
    }
    props = {
      ...base,
      loadError: false,
      initial: row
        ? {
            bankName: row.bank_name,
            bankCode: row.bank_code,
            accountNumber: row.account_number,
            accountName: row.account_name,
          }
        : null,
      lastUpdated: row ? { byName, at: row.updated_at } : null,
    }
  } catch (error) {
    console.error('[payment-settings] 讀取失敗', safeErrorForLog(error))
    props = { ...base, loadError: true, initial: null, lastUpdated: null }
  }

  return <PaymentSettingsView {...props} />
}
