'use server'

import { revalidatePath } from 'next/cache'
import { actionClient } from '@/lib/safe-action'
import { requireSession } from '@/lib/auth/get-session'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { AppError } from '@/lib/errors'
import {
  NotificationSettingsSchema,
  isQuietHoursPairValid,
  saveNotificationSettings,
} from '@/lib/notification-settings'

/** 教練端與學員端推播設定頁共用的儲存 */
export const saveNotificationSettingsAction = actionClient
  .inputSchema(NotificationSettingsSchema)
  .action(async ({ parsedInput }) => {
    const session = await requireSession()

    if (!isQuietHoursPairValid(parsedInput.quietStart, parsedInput.quietEnd)) {
      throw new AppError('QUIET_HOURS_INVALID', '勿擾時段的開始與結束必須同時設定或同時清空')
    }

    const supabase = await createSupabaseServerClient()
    const result = await saveNotificationSettings(supabase, session.userId, parsedInput)
    if (!result.ok) {
      console.error(`[notification-settings] 儲存失敗（${result.step}）`, result.message)
      throw new AppError('PREFS_UPDATE_FAILED', '儲存失敗，請稍後再試')
    }

    revalidatePath('/settings/notifications')
    revalidatePath('/account/notifications')
    return { ok: true }
  })
