import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import { AppError } from '@/lib/errors'

/**
 * 確認服務屬於這個教練團隊；不是就擋下（新增時段、重複規則、建立或修改方案前呼叫）。
 * 資料庫另有一道寫入前檢查（20261207100000_purchase_tenant_guard.sql），這裡先用白話擋，
 * 正常操作不會碰到資料庫那一道的錯誤代碼。
 */
export async function assertServiceInTenant(
  supabase: SupabaseClient<Database>,
  serviceId: string,
  tenantId: string,
): Promise<void> {
  const { data, error } = await supabase
    .from('services')
    .select('id, tenant_id')
    .eq('id', serviceId)
    .maybeSingle()
  if (error) {
    console.error('[service-ownership] 查詢服務失敗', error.message)
    throw new AppError('SERVICE_CHECK_FAILED', '暫時無法確認服務，請稍後再試')
  }
  if (!data || data.tenant_id !== tenantId) {
    throw new AppError('SERVICE_NOT_FOUND', '服務不存在')
  }
}
