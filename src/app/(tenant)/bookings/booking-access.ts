import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Session } from '@/lib/auth/get-session'
import { memberNameOrRole } from '@/lib/auth/display-name'
import type { Database } from '@/lib/supabase/types'
import type { TenantBookingViewer } from './booking-display'

/**
 * 這位成員能不能確認／拒絕／取消這筆預約、查看它的歷程。
 * Owner 可操作整個租戶；助教只能操作自己時段（availability_slots.member_id）的預約。
 * 這只決定畫面要不要顯示；真正的權限由資料庫函式把關。
 */
export function canActOnBooking(
  session: Pick<Session, 'role' | 'memberId'>,
  slotMemberId: string | null | undefined,
): boolean {
  if (session.role === 'tenant_owner') return true
  return session.role === 'tenant_staff' && !!slotMemberId && slotMemberId === session.memberId
}

/**
 * 給 tenantBookingActions 用的觀看者資料：身分＋這筆預約的時段是不是自己的。
 * 呼叫前已經過 requireTenantMember，身分只會是 Owner 或助教。
 */
export function tenantViewer(
  session: Pick<Session, 'role' | 'memberId'>,
  slotMemberId: string | null | undefined,
): TenantBookingViewer {
  return {
    role: session.role === 'tenant_owner' ? 'tenant_owner' : 'tenant_staff',
    isOwnSlot: !!slotMemberId && slotMemberId === session.memberId,
  }
}

export type MemberInfo = {
  id: string
  userId: string | null
  role: 'owner' | 'staff'
  name: string
}

/** 租戶所有成員的顯示名稱（取法見 memberNameOrRole：顯示名稱 → invited_email 的 @ 前段 → 身分）。查詢失敗時丟出錯誤。 */
export async function loadTenantMembers(
  supabase: SupabaseClient<Database>,
  tenantId: string,
): Promise<MemberInfo[]> {
  const { data, error } = await supabase
    .from('tenant_members')
    .select('id, user_id, role, display_name, invited_email')
    .eq('tenant_id', tenantId)
  if (error) {
    console.error('[bookings] 讀取成員失敗', error)
    throw new Error('讀取成員失敗')
  }
  const members: MemberInfo[] = (data ?? []).map((m) => {
    const role = m.role === 'owner' ? 'owner' : 'staff'
    return {
      id: m.id,
      userId: m.user_id,
      role,
      name: memberNameOrRole({ displayName: m.display_name, invitedEmail: m.invited_email, role }),
    }
  })
  // 讀不到 Owner 那一列＝登入者是助教（成員表只讓助教讀自己那一列）：
  // 另用 tenant_team_member_names 補上同一教練團隊其他在職成員的名字
  if (members.some((m) => m.role === 'owner')) return members
  const { data: team, error: teamError } = await supabase.rpc('tenant_team_member_names', {
    p_tenant_id: tenantId,
  })
  if (teamError) {
    // 資料庫還沒有這支函式（上線先後）：照舊只有自己的名字
    if (teamError.code === 'PGRST202') return members
    console.error('[bookings] 讀取教練團隊成員名字失敗', teamError)
    throw new Error('讀取成員失敗')
  }
  const known = new Set(members.map((m) => m.id))
  for (const m of team ?? []) {
    if (known.has(m.id)) continue
    const role = m.role === 'owner' ? 'owner' : 'staff'
    members.push({
      id: m.id,
      userId: m.user_id,
      role,
      name: memberNameOrRole({ displayName: m.display_name, role }),
    })
  }
  return members
}
