// 教練端行事曆「檢視」下拉的成員清單與目前選了誰（page.tsx 用）。只能在伺服器端使用。
// - Owner：直接讀成員表（讀得到整個教練團隊）。預設看全部成員。
// - 助教：成員表只讀得到自己那一列，其他在職成員的名字改由資料庫函式 tenant_team_member_names 取得
//   （只回編號、身分、顯示名稱）。助教預設只看自己（打開行事曆跟以前一樣，新增時段的按鈕照舊在），
//   要看別人從「檢視」下拉勾選；別人的時段只能看、不能改（slot-popover-rules.ts）。
// 讀取失敗一律丟錯（整頁顯示讀取失敗），不可當成「只有自己」。
// 例外：資料庫還沒有那支函式（上線先後，錯誤代碼 PGRST202）時，助教照舊只看得到自己。
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Session } from '@/lib/auth/get-session'
import { memberDisplayName, memberNameOrRole } from '@/lib/auth/display-name'
import type { Database } from '@/lib/supabase/types'

export type CalendarMember = {
  id: string
  role: string
  label: string
  isSelf: boolean
}

/** 「檢視」下拉的成員清單（只含在職成員，Owner 在前） */
export async function loadCalendarMembers(
  supabase: SupabaseClient<Database>,
  session: Pick<Session, 'role'> & { tenantId: string; memberId: string },
): Promise<CalendarMember[]> {
  if (session.role === 'tenant_owner') {
    const { data, error } = await supabase
      .from('tenant_members')
      .select('id, role, display_name, invited_email, user_id')
      .eq('tenant_id', session.tenantId)
      .eq('status', 'active')
      .order('role', { ascending: false })
    if (error || !data) {
      console.error('[calendar] 讀取成員失敗', error)
      throw new Error('讀取成員失敗')
    }
    return data.map((m) => ({
      id: m.id,
      role: m.role,
      label:
        m.role === 'owner'
          ? '我'
          : (memberDisplayName({ displayName: m.display_name, invitedEmail: m.invited_email }) ??
            'Staff'),
      isSelf: m.id === session.memberId,
    }))
  }

  const self: CalendarMember = { id: session.memberId, role: 'staff', label: '我', isSelf: true }
  const { data, error } = await supabase.rpc('tenant_team_member_names', {
    p_tenant_id: session.tenantId,
  })
  if (error) {
    // 資料庫還沒有這支函式（上線先後）：照舊只有自己
    if (error.code === 'PGRST202') return [self]
    console.error('[calendar] 讀取教練團隊成員名字失敗', error)
    throw new Error('讀取成員失敗')
  }
  if (!data) {
    console.error('[calendar] 讀取教練團隊成員名字失敗：沒有回傳資料')
    throw new Error('讀取成員失敗')
  }
  const others = data
    .filter((m) => m.id !== session.memberId)
    .map((m) => {
      const role = m.role === 'owner' ? 'owner' : 'staff'
      return {
        id: m.id,
        role,
        label: memberNameOrRole({ displayName: m.display_name, role }),
        isSelf: false,
      }
    })
  // Owner 在前，再來是自己，其他助教照函式回傳的順序
  const owners = others.filter((m) => m.role === 'owner')
  const staff = others.filter((m) => m.role !== 'owner')
  return [...owners, self, ...staff]
}

/**
 * 依網址的 members 參數決定看哪些成員。
 * - 沒帶參數：Owner 看全部；助教（defaultSelfOnly）只看自己。
 * - 'all'：全部。
 * - 逗號分隔的成員編號：只留清單裡有的；一個都沒有時退回只看自己。
 * isFiltered＝跟預設不一樣（畫面要顯示「清除篩選」的標籤）。
 */
export function resolveMemberSelection(input: {
  membersParam: string | undefined
  members: readonly CalendarMember[]
  selfId: string
  defaultSelfOnly: boolean
}): { selectedIds: string[]; effectiveIds: string[]; isFiltered: boolean } {
  const allIds = input.members.map((m) => m.id)
  const param = input.membersParam
  let selectedIds: string[]
  let isDefault: boolean
  if (!param) {
    selectedIds = input.defaultSelfOnly ? [input.selfId] : allIds
    isDefault = true
  } else if (param === 'all') {
    selectedIds = allIds
    isDefault = !input.defaultSelfOnly
  } else {
    selectedIds = param.split(',').filter((id) => allIds.includes(id))
    isDefault = false
  }
  const effectiveIds = selectedIds.length > 0 ? selectedIds : [input.selfId]
  return { selectedIds, effectiveIds, isFiltered: !isDefault && input.members.length > 1 }
}
