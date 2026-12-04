'use server'

import { z } from 'zod'
import { randomBytes } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { actionClient } from '@/lib/safe-action'
import { requireTenantOwner } from '@/lib/auth/get-session'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { AppError, NotFoundError } from '@/lib/errors'
import { memberNameOrRole } from '@/lib/auth/display-name'
import { removalBlockedMessage } from './removal-guard'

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

    // 還有未來時段或啟用中的重複規則就擋下（見 removal-guard.ts）；查不到就不移除
    const [slots, rules] = await Promise.all([
      supabase
        .from('availability_slots')
        .select('id', { count: 'exact', head: true })
        .eq('member_id', member.id)
        .neq('status', 'cancelled')
        .gt('start_at', new Date().toISOString()),
      supabase
        .from('recurring_rules')
        .select('id', { count: 'exact', head: true })
        .eq('member_id', member.id)
        .eq('is_active', true),
    ])
    if (slots.error || rules.error || slots.count === null || rules.count === null) {
      console.error('[staff] 移除前查時段失敗', slots.error ?? rules.error)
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
    )
    if (blocked) throw new AppError('MEMBER_HAS_FUTURE_SLOTS', blocked)

    // Soft-remove (status='removed') instead of hard delete so historical bookings stay intact
    const { error } = await supabase
      .from('tenant_members')
      .update({ status: 'removed' })
      .eq('id', parsedInput.memberId)
    if (error) {
      console.error('[staff] 移除助教失敗', error)
      throw new AppError('REMOVE_FAILED', '移除失敗，請稍後再試')
    }
    revalidatePath('/staff')
    return { ok: true }
  })
