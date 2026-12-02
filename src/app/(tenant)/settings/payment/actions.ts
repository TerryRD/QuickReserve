'use server'

// 收款帳號的寫入：只有 Owner 可以（規格 §8；資料庫的存取規則也只讓 Owner 寫）。
import { revalidatePath } from 'next/cache'
import { actionClient } from '@/lib/safe-action'
import { requireTenantOwner } from '@/lib/auth/get-session'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { AppError } from '@/lib/errors'
import { EVENTS_ENABLED } from '@/lib/events/flags'
import { PaymentSettingsSchema } from './_components/payment-schema'
import { safeErrorForLog } from '@/lib/events/event-rpc-errors'

export const savePaymentSettingsAction = actionClient
  .inputSchema(PaymentSettingsSchema)
  .action(async ({ parsedInput }) => {
    if (!EVENTS_ENABLED) throw new AppError('NOT_FOUND', '找不到這個頁面')
    const session = await requireTenantOwner()
    const supabase = await createSupabaseServerClient()
    const { error } = await supabase.from('tenant_payment_settings').upsert(
      {
        tenant_id: session.tenantId,
        bank_name: parsedInput.bankName,
        bank_code: parsedInput.bankCode,
        account_number: parsedInput.accountNumber,
        account_name: parsedInput.accountName,
        updated_by: session.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'tenant_id' },
    )
    if (error) {
      console.error('[payment-settings] 儲存失敗', safeErrorForLog(error))
      throw new AppError('PAYMENT_SETTINGS_SAVE_FAILED', '儲存失敗，請稍後再試')
    }
    revalidatePath('/settings/payment')
    revalidatePath('/events', 'layout')
    return { ok: true }
  })
