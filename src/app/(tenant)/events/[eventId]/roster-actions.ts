'use server'

// 名單頁（示意圖 E8、E8a、E8c）的伺服器動作。
// 每一支：先由 next-safe-action 用 zod 檢查輸入 → 要求登入的教練團隊成員 → 才建立連線呼叫資料庫。
// 權限與狀態規則以資料庫函式為準（event_signup_set_paid、event_signup_tenant_action、event_cancel、events_guard）；
// 錯誤一律經 toEventAppError 轉成白話訊息，對照不到顯示「操作失敗，請稍後再試」。
// 失敗一律丟錯（畫面保留原狀並顯示訊息），不回傳成功。
import { revalidatePath } from 'next/cache'
import { actionClient } from '@/lib/safe-action'
import { requireTenantMember } from '@/lib/auth/get-session'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { toEventAppError } from '@/lib/events/event-rpc-errors'
import { notifyEventSeatFreed } from '@/lib/notify-event'
import {
  CancelEventSchema,
  CancelSignupResultSchema,
  CancelSignupSchema,
  SetEventOpenSchema,
  SetPaidSchema,
  SignupActionSchema,
} from './_components/roster-schemas'

function revalidateRoster(eventId: string) {
  revalidatePath(`/events/${eventId}`)
  revalidatePath('/events')
}

/** 活動狀態變了，公開頁與活動頁也要更新 */
function revalidateEventPublic(eventId: string) {
  revalidateRoster(eventId)
  revalidatePath('/[tenantSlug]', 'page')
  revalidatePath('/[tenantSlug]/events/[code]', 'page')
}

/** 已收款（paid=true）／取消已收款（paid=false） */
export const setSignupPaidAction = actionClient
  .inputSchema(SetPaidSchema)
  .action(async ({ parsedInput }) => {
    await requireTenantMember()
    const supabase = await createSupabaseServerClient()
    const { error } = await supabase.rpc('event_signup_set_paid', {
      p_signup_id: parsedInput.signupId,
      p_paid: parsedInput.paid,
    })
    if (error) throw toEventAppError(error)
    revalidateRoster(parsedInput.eventId)
    return { ok: true as const }
  })

/** 請他重填末 5 碼、轉成正式報名、恢復報名、登記退款（不用填原因的動作） */
export const signupTenantAction = actionClient
  .inputSchema(SignupActionSchema)
  .action(async ({ parsedInput }) => {
    await requireTenantMember()
    const supabase = await createSupabaseServerClient()
    const { error } = await supabase.rpc('event_signup_tenant_action', {
      p_signup_id: parsedInput.signupId,
      p_action: parsedInput.action,
      p_reason: '',
      p_force: parsedInput.force,
    })
    // 會超過名額上限時是 OVER_CAPACITY：畫面看錯誤代碼跳確認，確認後帶 force 再送
    if (error) throw toEventAppError(error)
    revalidateRoster(parsedInput.eventId)
    return { ok: true as const }
  })

/** 取消一筆報名（必填原因，報名者看得到）；空出名額而且有人候補時通知教練 */
export const cancelSignupAction = actionClient
  .inputSchema(CancelSignupSchema)
  .action(async ({ parsedInput }) => {
    await requireTenantMember()
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase.rpc('event_signup_tenant_action', {
      p_signup_id: parsedInput.signupId,
      p_action: 'cancel',
      p_reason: parsedInput.reason,
      p_force: false,
    })
    if (error) throw toEventAppError(error)

    // 要不要發「活動有空位」以資料庫函式的回傳為準；回傳的形狀不對就不發（取消本身已成立）
    const result = CancelSignupResultSchema.safeParse(data)
    if (!result.success) {
      console.error('[events-roster] 取消報名的回傳無法辨識，未發空位通知', parsedInput.eventId)
    } else if (result.data.freed_seats > 0 && result.data.waitlist_count > 0) {
      void notifyEventSeatFreed({
        eventId: result.data.event_id,
        tenantId: result.data.tenant_id,
        eventTitle: result.data.event_title,
        freedSeats: result.data.freed_seats,
        waitlistCount: result.data.waitlist_count,
      })
    }

    revalidateRoster(parsedInput.eventId)
    return { ok: true as const }
  })

/**
 * 停止報名（open=false：開放報名 → 停止報名）／重新開放（open=true：停止報名 → 開放報名）。
 * 教練在存取規則下直接更新 events.status，狀態方向由資料庫 events_guard 守住
 * （重新開放轉帳的活動時，沒有收款帳號會被擋下）。
 * 註：B 包的 events/actions.ts 也會有同樣的動作，之後可以合併成一份。
 */
export const setEventOpenAction = actionClient
  .inputSchema(SetEventOpenSchema)
  .action(async ({ parsedInput }) => {
    const session = await requireTenantMember()
    const supabase = await createSupabaseServerClient()
    const from = parsedInput.open ? 'closed' : 'open'
    const to = parsedInput.open ? 'open' : 'closed'
    const { data, error } = await supabase
      .from('events')
      .update({ status: to })
      .eq('id', parsedInput.eventId)
      .eq('tenant_id', session.tenantId)
      .eq('status', from)
      .select('id')
    if (error) throw toEventAppError(error)
    // 沒有更新到任何一列：狀態已經被別人改了、或不是自己教練團隊的活動
    if (!data || data.length === 0) throw toEventAppError({ message: 'NOT_ALLOWED' })
    revalidateEventPublic(parsedInput.eventId)
    return { ok: true as const }
  })

/** 取消整場活動（必填原因）。系統不通知報名者，畫面提醒教練自行聯絡。 */
export const cancelEventAction = actionClient
  .inputSchema(CancelEventSchema)
  .action(async ({ parsedInput }) => {
    await requireTenantMember()
    const supabase = await createSupabaseServerClient()
    const { error } = await supabase.rpc('event_cancel', {
      p_event_id: parsedInput.eventId,
      p_reason: parsedInput.reason,
    })
    if (error) throw toEventAppError(error)
    revalidateEventPublic(parsedInput.eventId)
    return { ok: true as const }
  })
