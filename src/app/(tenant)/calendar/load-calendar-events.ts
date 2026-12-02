// 教練端行事曆：查這段期間的活動與報名統計（page.tsx 一次查完，不在對話框打開時才查）。只能在伺服器端使用。
// - 活動功能的開關沒開：完全不查，回沒有活動。
// - 查詢失敗：回 loadFailed = true，行事曆照常顯示時段，畫面上方另外提示，不可當成沒有活動。
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import { EVENTS_ENABLED } from '@/lib/events/flags'
import { listSignupStatRows, listTenantEventsInRange } from '@/lib/events/queries'
import { AppError } from '@/lib/errors'
import { safeErrorForLog } from '@/lib/events/event-rpc-errors'
import {
  toCalendarEvents,
  visibleCalendarEventRows,
  type CalendarEventDisplay,
} from './calendar-events'

export type CalendarEventsResult = { events: CalendarEventDisplay[]; loadFailed: boolean }

export async function loadCalendarEvents(input: {
  supabase: SupabaseClient<Database>
  tenantId: string
  /** 期間的開始（含） */
  from: Date
  /** 期間的結束（不含） */
  to: Date
  /** 「檢視成員」篩選到的成員 */
  memberIds: readonly string[]
  selfMemberId: string
  memberLabels: ReadonlyMap<string, string>
  now: Date
}): Promise<CalendarEventsResult> {
  if (!EVENTS_ENABLED) return { events: [], loadFailed: false }
  try {
    const rows = await listTenantEventsInRange(
      input.supabase,
      input.tenantId,
      input.from.toISOString(),
      input.to.toISOString(),
    )
    const visible = visibleCalendarEventRows(rows, input.memberIds)
    const statRows = await listSignupStatRows(
      input.supabase,
      visible.map((r) => r.id),
    )
    return {
      events: toCalendarEvents({
        rows: visible,
        statRows,
        memberIds: input.memberIds,
        selfMemberId: input.selfMemberId,
        memberLabels: input.memberLabels,
        now: input.now,
      }),
      loadFailed: false,
    }
  } catch (error) {
    // 查詢函式丟的 AppError 已經記錄過；其他意外的錯誤在這裡記錄（先去掉可能帶到的個資）
    if (!(error instanceof AppError)) {
      console.error('[calendar] 活動資料讀取失敗', safeErrorForLog(error))
    }
    return { events: [], loadFailed: true }
  }
}
