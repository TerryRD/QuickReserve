// 名單頁與匯出共用的讀取。只能在伺服器端使用。
// 順序（規格 §3.3 第三個時機、計畫 Task D 1、8）：先 event_signups_refresh 把過期的待付款改成逾期釋出，
// 再讀活動、題目、名單、成員名稱。任何一步失敗都回 { kind: 'error' }，不可顯示成 0 筆或空名單。
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import { eventErrorCode, safeErrorForLog } from '@/lib/events/event-rpc-errors'
import { EVENT_STATUSES, PAYMENT_METHODS } from '@/lib/events/event-terms'
import {
  getTenantEvent,
  listEventQuestions,
  listEventSignups,
  type EventQuestionRow,
  type TenantEventRow,
} from '@/lib/events/queries'
import { loadTenantMembers } from '@/app/(tenant)/bookings/booking-access'
import { toRosterSignups, type RosterSignup } from './roster-model'

type Client = SupabaseClient<Database>

export type RosterData = {
  event: TenantEventRow
  questions: EventQuestionRow[]
  signups: RosterSignup[]
}

export type RosterLoadResult =
  | { kind: 'ok'; data: RosterData }
  /** 沒有這場活動，或不是自己教練團隊的 */
  | { kind: 'not_found' }
  | { kind: 'error' }

/**
 * 讀一場活動的名單。報名個資已刪除（滿 90 天）的活動只讀活動本身，signups 一律是空陣列，
 * 呼叫端要看 event.signups_purged_at 顯示「已刪除」，不可當成沒有人報名。
 */
export async function loadRoster(
  supabase: Client,
  tenantId: string,
  eventId: string,
  now: Date,
): Promise<RosterLoadResult> {
  try {
    const { error: refreshError } = await supabase.rpc('event_signups_refresh', {
      p_event_id: eventId,
    })
    if (refreshError) {
      const code = eventErrorCode(refreshError)
      // 沒有這場（EVENT_NOT_FOUND），或是別的教練團隊的（NOT_ALLOWED）：一律當成找不到，不透露是否存在
      if (code === 'EVENT_NOT_FOUND' || code === 'NOT_ALLOWED') return { kind: 'not_found' }
      console.error('[events-roster] 更新逾期狀態失敗', safeErrorForLog(refreshError))
      return { kind: 'error' }
    }

    const event = await getTenantEvent(supabase, eventId)
    if (!event || event.tenant_id !== tenantId) return { kind: 'not_found' }
    if (
      !(EVENT_STATUSES as readonly string[]).includes(event.status) ||
      !(PAYMENT_METHODS as readonly string[]).includes(event.payment_method)
    ) {
      console.error('[events-roster] 活動資料的狀態或付款方式無法辨識', event.id)
      return { kind: 'error' }
    }

    const [questions, rows, members] = await Promise.all([
      listEventQuestions(supabase, eventId),
      event.signups_purged_at ? Promise.resolve([]) : listEventSignups(supabase, eventId),
      loadTenantMembers(supabase, tenantId),
    ])
    const memberNameByUserId = new Map(
      members.flatMap((m) => (m.userId ? [[m.userId, m.name] as const] : [])),
    )
    const signups = toRosterSignups(rows, {
      signupPrefix: event.signup_prefix,
      memberNameByUserId,
      now,
    })
    return { kind: 'ok', data: { event, questions, signups } }
  } catch (err) {
    console.error('[events-roster] 讀取名單失敗', safeErrorForLog(err))
    return { kind: 'error' }
  }
}
