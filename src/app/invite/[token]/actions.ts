'use server'

import { z } from 'zod'
import { redirect } from 'next/navigation'
import { actionClient } from '@/lib/safe-action'
import { requireSession } from '@/lib/auth/get-session'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { AppError, NotFoundError } from '@/lib/errors'

const AcceptInviteSchema = z.object({
  token: z.string().length(64),
})

/** 接受邀請時給使用者的白話（不顯示資料庫原文或錯誤代碼）。 */
const INVITE_ACCEPT_MESSAGE = {
  used: '此邀請已被使用',
  expired: '邀請已過期',
  emailMismatch: '邀請的 Email 與您登入的帳號不符',
  otherTeam:
    '您的帳號已經是其他教練團隊的成員，一個帳號只能加入一個團隊。請改用其他 Email 註冊後再接受邀請，或請邀請您的教練改邀其他 Email。',
  alreadyMember: '您已經是這個團隊的成員，不需要再接受邀請。',
  failed: '接受邀請失敗，請稍後再試。',
} as const

function acceptFailed(context: string, error: unknown): AppError {
  console.error(`[invite] ${context}`, error)
  return new AppError('INVITE_ACCEPT_FAILED', INVITE_ACCEPT_MESSAGE.failed)
}

/**
 * 接受邀請：
 *   1. 邀請要存在、仍是邀請中、沒過期、Email 相符
 *   2. 一個帳號只能是一個團隊的有效成員（getSession 依此判斷身分）：
 *      已是別家團隊的有效成員 → 擋下；已是這個團隊的有效成員 → 擋下
 *   3. 之前在這個團隊被移除過（同一個人同一個團隊只能有一列）→ 恢復原本那一列，
 *      邀請那一列作廢；否則把邀請那一列掛到目前登入者
 *   寫入都帶「仍是邀請中／仍是已移除」條件並回傳改到的列，兩人同時接受同一個邀請只會成立一個。
 */
export const acceptInviteAction = actionClient
  .inputSchema(AcceptInviteSchema)
  .action(async ({ parsedInput }) => {
    const session = await requireSession()
    const supabase = createSupabaseAdminClient()

    // 1. 找邀請並檢查狀態
    const { data: invite, error: lookupErr } = await supabase
      .from('tenant_members')
      .select('id, tenant_id, role, status, invited_email, invite_token, invite_expires_at')
      .eq('invite_token', parsedInput.token)
      .maybeSingle()
    if (lookupErr) throw acceptFailed('查邀請失敗', lookupErr)
    if (!invite) throw new NotFoundError('邀請')

    if (invite.status !== 'invited') throw new AppError('INVITE_USED', INVITE_ACCEPT_MESSAGE.used)
    if (invite.invite_expires_at && new Date(invite.invite_expires_at) < new Date())
      throw new AppError('INVITE_EXPIRED', INVITE_ACCEPT_MESSAGE.expired)
    if (
      invite.invited_email &&
      session.email &&
      invite.invited_email.toLowerCase() !== session.email.toLowerCase()
    )
      throw new AppError('INVITE_EMAIL_MISMATCH', INVITE_ACCEPT_MESSAGE.emailMismatch)

    // 2. 帳號現況：目前登入者在各團隊的成員資料
    const { data: memberships, error: membershipErr } = await supabase
      .from('tenant_members')
      .select('id, tenant_id, status')
      .eq('user_id', session.userId)
    if (membershipErr) throw acceptFailed('查帳號現有成員資料失敗', membershipErr)

    const active = (memberships ?? []).filter((m) => m.status === 'active')
    if (active.some((m) => m.tenant_id !== invite.tenant_id))
      throw new AppError('INVITE_OTHER_TEAM_MEMBER', INVITE_ACCEPT_MESSAGE.otherTeam)
    if (active.length > 0)
      throw new AppError('INVITE_ALREADY_MEMBER', INVITE_ACCEPT_MESSAGE.alreadyMember)

    const removed = (memberships ?? []).find(
      (m) => m.tenant_id === invite.tenant_id && m.status === 'removed',
    )

    if (removed) {
      // 3a. 之前被移除過：先作廢邀請那一列（帶邀請中條件，等於搶到這張邀請），再恢復原本那一列
      const { data: claimed, error: claimErr } = await supabase
        .from('tenant_members')
        .update({ status: 'removed', invite_token: null, invite_expires_at: null })
        .eq('id', invite.id)
        .eq('status', 'invited')
        .select('id')
      if (claimErr) throw acceptFailed('作廢邀請列失敗', claimErr)
      if (!claimed || claimed.length === 0)
        throw new AppError('INVITE_USED', INVITE_ACCEPT_MESSAGE.used)

      const { data: restored, error: restoreErr } = await supabase
        .from('tenant_members')
        .update({ status: 'active', role: invite.role })
        .eq('id', removed.id)
        .eq('status', 'removed')
        .select('id')
      if (restoreErr || !restored || restored.length === 0) {
        // 恢復不成：把邀請還原，讓使用者可以再按一次
        const { error: revertErr } = await supabase
          .from('tenant_members')
          .update({
            status: 'invited',
            invite_token: invite.invite_token,
            invite_expires_at: invite.invite_expires_at,
          })
          .eq('id', invite.id)
        if (revertErr) console.error('[invite] 還原邀請列失敗', revertErr)
        throw acceptFailed('恢復成員列失敗', restoreErr ?? '改到 0 筆')
      }
    } else {
      // 3b. 新成員：把邀請那一列掛到目前登入者
      const { data: accepted, error: updateErr } = await supabase
        .from('tenant_members')
        .update({
          user_id: session.userId,
          status: 'active',
          invite_token: null,
          invite_expires_at: null,
        })
        .eq('id', invite.id)
        .eq('status', 'invited')
        .select('id')
      if (updateErr) throw acceptFailed('接受邀請寫入失敗', updateErr)
      if (!accepted || accepted.length === 0)
        throw new AppError('INVITE_USED', INVITE_ACCEPT_MESSAGE.used)
    }

    redirect('/dashboard')
  })
