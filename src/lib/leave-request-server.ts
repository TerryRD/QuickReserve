// 教練端：這個教練團隊哪些預約有審核中的請假申請（只能在伺服器端使用）。
// 資料庫函式 team_pending_leave_booking_ids（20261203100300）只回預約 id，不回請假原因與處理說明——
// 助教看別的教練時段的預約，只看得到「有請假申請」的標記與學員名字（terry 2026-12-03 決定）。
// 請假申請表的讀取規則讓助教只讀得到自己時段的申請，所以清單上的標記一律用這支，不直接讀表。
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './supabase/types'

/**
 * 回這個教練團隊所有審核中請假申請的預約 id。
 * 讀取失敗（含不是這個團隊的在職成員）就丟錯，呼叫端照讀取失敗處理——不可當成沒有請假申請。
 */
export async function loadPendingLeaveBookingIds(
  supabase: SupabaseClient<Database>,
  tenantId: string,
): Promise<Set<string>> {
  const { data, error } = await supabase.rpc('team_pending_leave_booking_ids', {
    p_tenant_id: tenantId,
  })
  if (error || !Array.isArray(data)) {
    console.error('[leave] 讀取審核中的請假申請失敗', error ?? { data })
    throw new Error('讀取請假申請失敗')
  }
  return new Set(data)
}
