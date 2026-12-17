// 教練代改期頁（page.tsx）：查可以改去的時段，以及這些時段上佔名額的預約。只能在伺服器端使用。
// 資料庫一次最多回 1000 筆（supabase/config.toml 的 max_rows），超過時不報錯、只回前 1000 筆；
// 候選時段沒有日期上限，熱門服務很容易超過，所以兩個查詢都分頁讀到底；
// 佔名額那一查只查候選時段，時段 id 分批（避免查詢網址太長）。
// 任何一頁失敗都丟錯（整頁顯示讀取失敗），不可當成「沒有可改的時段」或「都有名額」。
// 分頁與分批的寫法共用 src/lib/supabase/read-all.ts。
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import { readAllPages, readAllPagesByIdChunks } from '@/lib/supabase/read-all'
import type { CandidateSlot, TakenRow } from './reschedule-options'

type Client = SupabaseClient<Database>

const loadFailed = (error: unknown) => {
  console.error('[bookings] 讀取可改期時段失敗', error)
  return new Error('讀取可改期時段失敗')
}

/**
 * 候選時段：教練自己的權限讀得到整個租戶的時段。同一個服務、還沒開課、可預約狀態、不是原時段；
 * 堂數有到期日時，上課時間不可晚於到期日（資料庫的 PURCHASE_EXPIRES_BEFORE_CLASS）。
 * 依開始時間排序（同一時間再依 id，分頁才穩定）。
 */
export function loadRescheduleCandidateSlots(input: {
  supabase: Client
  tenantId: string
  serviceId: string
  originalSlotId: string
  nowIso: string
  purchaseExpiresAt: string | null
}): Promise<CandidateSlot[]> {
  return readAllPages((from, to) => {
    let query = input.supabase
      .from('availability_slots')
      .select('id, start_at, end_at, member_id')
      .eq('tenant_id', input.tenantId)
      .eq('service_id', input.serviceId)
      .in('status', ['available', 'pending'])
      .gt('start_at', input.nowIso)
      .neq('id', input.originalSlotId)
    if (input.purchaseExpiresAt) query = query.lte('start_at', input.purchaseExpiresAt)
    return query.order('start_at').order('id').range(from, to)
  }, loadFailed)
}

/**
 * 已佔名額：候選時段上的佔位預約（算法與資料庫 slot_taken_count 相同，只看時段 id 與狀態；
 * 資料庫那邊的算法改了，這裡要跟著改）。同時用來排除這位學員已經預約過、或被記過學員臨時取消的時段。
 * 只查候選時段：清單只會用到候選時段的名額。slotIds 是空的直接回空陣列，不查資料庫。
 */
export function loadRescheduleTakenRows(input: {
  supabase: Client
  tenantId: string
  slotIds: readonly string[]
}): Promise<TakenRow[]> {
  return readAllPagesByIdChunks(
    input.slotIds,
    (chunk, from, to) =>
      input.supabase
        .from('bookings')
        .select('slot_id, customer_id')
        .eq('tenant_id', input.tenantId)
        .in('slot_id', chunk)
        .or('status.neq.cancelled,cancel_category.eq.late_cancel')
        .order('id')
        .range(from, to),
    loadFailed,
  )
}
