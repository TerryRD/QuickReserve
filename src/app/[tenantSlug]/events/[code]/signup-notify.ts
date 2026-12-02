// 送出報名成功之後，決定要不要通知教練（規格 §10.2）並發出。只能在伺服器端使用。
// 呼叫端一律 `void notifyAfterSignup(...)`，不等結果；這裡任何一步失敗只記錄、不往外丟，
// 不影響已成立的報名與導向結果頁。紀錄只寫活動 id 與錯誤代碼，不寫報名連結、姓名、電話。
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getPublicEventStats } from '@/lib/events/queries'
import { notifyEventFull, notifyEventNewSignup } from '@/lib/notify-event'
import type { Database } from '@/lib/supabase/types'
import { signupNoticePlan } from '../_lib/notice-rules'
import { parseSignupResult } from '../_lib/signup-result'

type Client = SupabaseClient<Database>

const TAG = '[event-signup-notify]'

function logFailure(step: string, eventId: string, error: unknown) {
  const e = error as { code?: unknown; message?: unknown } | null
  console.error(`${TAG} ${step}失敗，未發通知`, eventId, {
    code: typeof e?.code === 'string' ? e.code : undefined,
    message: typeof e?.message === 'string' ? e.message : undefined,
  })
}

/**
 * 不等結果地發通知（等同 `void task`），另外接住失敗只記錄：
 * 就算通知函式本身出錯，也不會變成沒人處理的錯誤、不影響已成立的動作。
 */
export function fireAndForget(task: Promise<unknown>, eventId: string): void {
  void Promise.resolve(task).catch((err: unknown) => logFailure('發送通知', eventId, err))
}

/**
 * 通知需要、而公開欄位沒有的三個欄位。
 * 這是公開端唯一直接查 events 表的地方，只選這三欄。
 */
export async function readEventNoticeSettings(
  admin: Client,
  eventId: string,
): Promise<{ notify_new_signup: boolean; capacity: number; title: string } | null> {
  const { data, error } = await admin
    .from('events')
    .select('notify_new_signup, capacity, title')
    .eq('id', eventId)
    .maybeSingle()
  if (error) throw error
  return data
}

export async function notifyAfterSignup(
  admin: Client,
  input: { token: string; eventId: string },
): Promise<void> {
  const { eventId } = input
  try {
    const { data, error } = await admin.rpc('event_signup_get', { p_access_token: input.token })
    if (error) return logFailure('讀取報名', eventId, error)
    const result = parseSignupResult(data)
    if (!result) return logFailure('讀取報名', eventId, null)

    const settings = await readEventNoticeSettings(admin, result.event.id)
    if (!settings) return logFailure('讀取活動', eventId, null)
    const stats = await getPublicEventStats(admin, result.event.id)

    const waitlisted = result.signup.status === 'waitlisted'
    const plan = signupNoticePlan({
      notifyNewSignup: settings.notify_new_signup,
      waitlisted,
      seatsTaken: stats.seatsTaken,
      capacity: settings.capacity,
    })
    const base = {
      eventId: result.event.id,
      tenantId: result.event.tenant_id,
      eventTitle: settings.title,
    }
    if (plan.newSignup) {
      fireAndForget(
        notifyEventNewSignup({
          ...base,
          signupName: result.signup.name,
          headcount: result.signup.headcount,
          seatsTaken: stats.seatsTaken,
          capacity: settings.capacity,
          waitlisted,
        }),
        eventId,
      )
    }
    if (plan.full) {
      fireAndForget(
        notifyEventFull({ ...base, seatsTaken: stats.seatsTaken, capacity: settings.capacity }),
        eventId,
      )
    }
  } catch (err) {
    logFailure('準備通知', eventId, err)
  }
}
