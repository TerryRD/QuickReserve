// src/app/(tenant)/settings/notifications/actions.ts
'use server'

import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { actionClient } from '@/lib/safe-action'
import { requireSession, requireTenantOwner } from '@/lib/auth/get-session'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { AppError } from '@/lib/errors'

// 推播的事件與勿擾時段的儲存改用 src/components/settings/actions.ts（與學員端共用）

const RemoveDeviceSchema = z.object({
  id: z.string().uuid(),
})

const UpdateCheckinReminderSchema = z.object({
  // null = disabled; otherwise minutes-before-start (1..180, matches the DB CHECK constraint)
  minutes: z.number().int().min(1).max(180).nullable(),
})

export const updateCheckinReminderAction = actionClient
  .inputSchema(UpdateCheckinReminderSchema)
  .action(async ({ parsedInput }) => {
    const session = await requireTenantOwner()
    const supabase = await createSupabaseServerClient()
    const { error } = await supabase
      .from('tenants')
      .update({ checkin_reminder_minutes: parsedInput.minutes })
      .eq('id', session.tenantId)
    if (error) throw new AppError('CHECKIN_REMINDER_UPDATE_FAILED', error.message)
    revalidatePath('/settings/notifications')
    return { ok: true }
  })

export const removePushDeviceAction = actionClient
  .inputSchema(RemoveDeviceSchema)
  .action(async ({ parsedInput }) => {
    const session = await requireSession()
    const supabase = await createSupabaseServerClient()

    const { error } = await supabase
      .from('push_subscriptions')
      .delete()
      .eq('id', parsedInput.id)
      .eq('user_id', session.userId)
    if (error) throw new AppError('PUSH_DEVICE_REMOVE_FAILED', error.message)

    revalidatePath('/settings/notifications')
    return { ok: true }
  })
