'use server'

import { z } from 'zod'
import { randomBytes } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { actionClient } from '@/lib/safe-action'
import { requireTenantOwner } from '@/lib/auth/get-session'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { AppError, NotFoundError } from '@/lib/errors'
import { memberNameOrRole } from '@/lib/auth/display-name'
import { MEMBER_HAS_FUTURE_WORK_MESSAGE, removalBlockedMessage } from './removal-guard'

const InviteStaffSchema = z.object({
  email: z.string().email('Email 格式不正確'),
})

export const inviteStaffAction = actionClient
  .inputSchema(InviteStaffSchema)
  .action(async ({ parsedInput }) => {
    const session = await requireTenantOwner()
    const supabase = createSupabaseAdminClient()

    const inviteToken = randomBytes(32).toString('hex')
    const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7) // 7 days

    const { error } = await supabase.from('tenant_members').insert({
      tenant_id: session.tenantId,
      user_id: null,
      role: 'staff',
      status: 'invited',
      invited_email: parsedInput.email,
      invite_token: inviteToken,
      invite_expires_at: expiresAt.toISOString(),
    })
    if (error) throw new AppError('INVITE_CREATE_FAILED', error.message)

    revalidatePath('/staff')
    const inviteUrl = `${process.env.NEXT_PUBLIC_APP_URL}/invite/${inviteToken}`
    return { inviteUrl }
  })

const RemoveStaffSchema = z.object({ memberId: z.string().uuid() })

export const removeStaffAction = actionClient
  .inputSchema(RemoveStaffSchema)
  .action(async ({ parsedInput }) => {
    const session = await requireTenantOwner()
    const supabase = createSupabaseAdminClient()

    // Verify member belongs to this tenant and is staff
    const { data: member } = await supabase
      .from('tenant_members')
      .select('id, tenant_id, role, display_name, invited_email')
      .eq('id', parsedInput.memberId)
      .maybeSingle()
    if (!member) throw new NotFoundError('助教')
    if (member.tenant_id !== session.tenantId) throw new NotFoundError('助教')
    if (member.role === 'owner') throw new AppError('CANNOT_REMOVE_OWNER', '無法移除 Owner')

    // 還有未來時段、啟用中的重複規則或尚未結束的活動就擋下（見 removal-guard.ts）；查不到就不移除。
    // 資料庫也有同樣的一道（20261205100300 的 tenant_members_guard_removal），擋住查完之後才新增的。
    const nowIso = new Date().toISOString()
    const [slots, rules, events] = await Promise.all([
      supabase
        .from('availability_slots')
        .select('id', { count: 'exact', head: true })
        .eq('member_id', member.id)
        .neq('status', 'cancelled')
        .gt('start_at', nowIso),
      supabase
        .from('recurring_rules')
        .select('id', { count: 'exact', head: true })
        .eq('member_id', member.id)
        .eq('is_active', true),
      // 尚未結束的活動：沒取消、結束時間在現在之後（草稿也算），與活動頁的「已結束」判斷相同
      supabase
        .from('events')
        .select('id', { count: 'exact', head: true })
        .eq('tenant_id', member.tenant_id)
        .contains('host_member_ids', [member.id])
        .neq('status', 'cancelled')
        .gt('end_at', nowIso),
    ])
    if (
      slots.error ||
      rules.error ||
      events.error ||
      slots.count === null ||
      rules.count === null ||
      events.count === null
    ) {
      console.error('[staff] 移除前查時段失敗', slots.error ?? rules.error ?? events.error)
      throw new AppError('REMOVE_CHECK_FAILED', '暫時無法確認這位助教的時段，請稍後再試')
    }
    const blocked = removalBlockedMessage(
      memberNameOrRole({
        displayName: member.display_name,
        invitedEmail: member.invited_email,
        role: member.role === 'owner' ? 'owner' : 'staff',
      }),
      slots.count,
      rules.count,
      events.count,
    )
    if (blocked) throw new AppError('MEMBER_HAS_FUTURE_SLOTS', blocked)

    // Soft-remove (status='removed') instead of hard delete so historical bookings stay intact
    const { error } = await supabase
      .from('tenant_members')
      .update({ status: 'removed' })
      .eq('id', parsedInput.memberId)
    if (error) {
      console.error('[staff] 移除助教失敗', error)
      // 資料庫那一道擋下（查完之後剛好有人新增時段、規則或活動）
      if (error.message?.includes('MEMBER_HAS_FUTURE_SLOTS')) {
        throw new AppError('MEMBER_HAS_FUTURE_SLOTS', MEMBER_HAS_FUTURE_WORK_MESSAGE)
      }
      throw new AppError('REMOVE_FAILED', '移除失敗，請稍後再試')
    }
    revalidatePath('/staff')
    return { ok: true }
  })
