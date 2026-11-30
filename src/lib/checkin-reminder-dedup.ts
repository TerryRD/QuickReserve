// src/lib/checkin-reminder-dedup.ts
// 簽到提醒的查重：一句查詢把這一輪相關的通知紀錄撈完，在記憶體比對。
// 取代「每筆預約各查一次」。pushToUser 自己的查重仍然保留，當第二層。
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'

/** 排程會發的兩種簽到通知（對應 src/lib/notify-checkin.ts） */
export const CHECKIN_CRON_TYPES = ['checkin_reminder', 'checkin_missing'] as const

const CHUNK_SIZE = 200
/** 單次查詢回來的列數達到這個數字，代表可能被截斷，結果不可信 */
const ROW_LIMIT = 1000

export type SentKeyParts = {
  userId: string
  type: string
  relatedId: string
  scheduledFor: string
}

/**
 * 與 notification_log_dedup 唯一索引同一組欄位。
 * 開課時間用時間值比對：資料庫回來的字串格式可能與時段上的不同（+00:00 與 Z）。
 */
export function sentKey(p: SentKeyParts): string {
  return `${p.userId}|${p.type}|${p.relatedId}|${new Date(p.scheduledFor).getTime()}`
}

/**
 * 撈出這批對象（預約或時段）已經發過的簽到通知。
 * 回 null＝查不到可信的結果（查詢失敗、逾時、可能被截斷）：
 * 呼叫端要當成「都沒發過」照常送出，由 pushToUser 自己的查重把關，不可以因此略過不發。
 */
export async function fetchSentCheckinKeys(
  admin: SupabaseClient<Database>,
  relatedIds: string[],
  signal?: AbortSignal,
): Promise<Set<string> | null> {
  const ids = [...new Set(relatedIds)]
  const keys = new Set<string>()
  try {
    for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
      const chunk = ids.slice(i, i + CHUNK_SIZE)
      let query = admin
        .from('notification_log')
        .select('user_id, type, related_id, scheduled_for')
        .in('type', [...CHECKIN_CRON_TYPES])
        .in('related_id', chunk)
        .not('scheduled_for', 'is', null)
      if (signal) query = query.abortSignal(signal)
      const { data, error } = await query
      if (error) {
        console.error('[checkin-reminder] 查重查詢失敗，改由逐筆查重', error.message)
        return null
      }
      const rows = data ?? []
      if (rows.length >= ROW_LIMIT) {
        console.error('[checkin-reminder] 查重結果可能被截斷，改由逐筆查重')
        return null
      }
      for (const row of rows) {
        if (!row.related_id || !row.scheduled_for) continue
        keys.add(
          sentKey({
            userId: row.user_id,
            type: row.type,
            relatedId: row.related_id,
            scheduledFor: row.scheduled_for,
          }),
        )
      }
    }
    return keys
  } catch (err) {
    console.error('[checkin-reminder] 查重查詢失敗，改由逐筆查重', err)
    return null
  }
}
