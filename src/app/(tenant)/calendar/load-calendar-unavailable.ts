// 教練端行事曆：這段期間「檢視成員」的不可用時段，用來在撞到的時段標 ⚠（page.tsx 用）。只能在伺服器端使用。
// - Owner：直接讀不可用時段表（讀取規則讓 Owner 讀得到整個教練團隊的，含原因）。
// - 助教：不可用時段表的讀取規則只讓助教讀到自己的，所以自己的照舊讀表（含原因）；
//   其他教練的改由資料庫函式 team_unavailable_times 取得，只有時間、沒有原因（terry 看板第 8 題）。
// 讀取失敗一律丟錯（整頁顯示讀取失敗），不可當成沒有不可用時段。
// 例外：資料庫還沒有 team_unavailable_times（上線先後，錯誤代碼 PGRST202）時，助教照舊只看得到自己的。
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Session } from '@/lib/auth/get-session'
import type { Database } from '@/lib/supabase/types'

export type CalendarUnavailable = {
  memberId: string
  startAt: string
  endAt: string
  /** 原因；沒填或看不到時是 null */
  reason: string | null
  /** 這筆的原因不給看的人看（助教看別的教練的） */
  reasonHidden: boolean
}

/**
 * 這些成員在這段期間（與 [from, to) 有重疊）的不可用時段。
 * memberIds 是空的直接回空陣列，不查資料庫。
 */
export async function loadCalendarUnavailable(input: {
  supabase: SupabaseClient<Database>
  session: Pick<Session, 'role'> & { tenantId: string; memberId: string }
  memberIds: readonly string[]
  from: Date
  to: Date
}): Promise<CalendarUnavailable[]> {
  const { supabase, session, from, to } = input
  const isOwner = session.role === 'tenant_owner'
  const tableIds = isOwner
    ? [...input.memberIds]
    : input.memberIds.filter((id) => id === session.memberId)
  const otherIds = isOwner ? [] : input.memberIds.filter((id) => id !== session.memberId)

  const [fromTable, fromTeam] = await Promise.all([
    tableIds.length === 0
      ? Promise.resolve([])
      : supabase
          .from('unavailable_events')
          .select('id, member_id, start_at, end_at, reason')
          .in('member_id', tableIds)
          .gte('end_at', from.toISOString())
          .lt('start_at', to.toISOString())
          .then(({ data, error }) => {
            if (error || !data) {
              console.error('[calendar] 讀取不可用時段失敗', error)
              throw new Error('讀取不可用時段失敗')
            }
            return data.map((e) => ({
              memberId: e.member_id,
              startAt: e.start_at,
              endAt: e.end_at,
              reason: e.reason,
              reasonHidden: false,
            }))
          }),
    otherIds.length === 0
      ? Promise.resolve([])
      : supabase
          .rpc('team_unavailable_times', {
            p_tenant_id: session.tenantId,
            p_member_ids: otherIds,
            p_from: from.toISOString(),
            p_to: to.toISOString(),
          })
          .then(({ data, error }) => {
            if (error) {
              // 資料庫還沒有這支函式（上線先後）：照舊只有自己的
              if (error.code === 'PGRST202') return []
              console.error('[calendar] 讀取其他教練的不可用時段失敗', error)
              throw new Error('讀取不可用時段失敗')
            }
            if (!data) {
              console.error('[calendar] 讀取其他教練的不可用時段失敗：沒有回傳資料')
              throw new Error('讀取不可用時段失敗')
            }
            return data.map((e) => ({
              memberId: e.member_id,
              startAt: e.start_at,
              endAt: e.end_at,
              reason: null,
              reasonHidden: true,
            }))
          }),
  ])
  return [...fromTable, ...fromTeam]
}
