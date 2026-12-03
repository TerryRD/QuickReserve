// 重複規則頁：算每條規則還有幾個未來、沒取消的時段（page.tsx 用）。只能在伺服器端使用。
// 資料庫一次最多回 1000 筆（supabase/config.toml 的 max_rows），超過時不報錯、只回前 1000 筆；
// 規則一多（或無限期規則的 90 天滑動視窗）時段很容易超過，數字會算少，所以分頁讀到底；
// 規則 id 另外分批（每批 IN_ID_CHUNK 個），避免查詢網址太長。
// 任何一頁失敗都丟錯（整頁顯示讀取失敗），不回部分或空的結果。
// 分頁與分批的寫法共用 src/lib/supabase/read-all.ts。
// 不加 import 'server-only'：規則頁有在模擬瀏覽器環境（happy-dom）渲染的測試，那裡解析不到 server-only；
// 這個檔不帶任何金鑰，連線由頁面（伺服器元件）傳進來。
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import { readAllPagesByIdChunks } from '@/lib/supabase/read-all'

type Client = SupabaseClient<Database>

/**
 * 每條規則在 now 之後（含）、狀態不是已取消的時段數；沒有時段的規則不會出現在結果裡。
 * ruleIds 是空的直接回空物件，不查資料庫。
 */
export async function loadRuleSlotCounts(input: {
  supabase: Client
  ruleIds: readonly string[]
  now: Date
}): Promise<Record<string, number>> {
  const slots = await readAllPagesByIdChunks(
    input.ruleIds,
    (chunk, from, to) =>
      input.supabase
        .from('availability_slots')
        .select('id, recurring_rule_id')
        .in('recurring_rule_id', chunk)
        .gte('start_at', input.now.toISOString())
        .neq('status', 'cancelled')
        .order('id')
        .range(from, to),
    (error) => {
      console.error('[calendar/rules] 讀取規則的時段數失敗', error)
      return new Error('讀取規則的時段數失敗')
    },
  )
  const counts: Record<string, number> = {}
  for (const s of slots) {
    if (s.recurring_rule_id) counts[s.recurring_rule_id] = (counts[s.recurring_rule_id] ?? 0) + 1
  }
  return counts
}
