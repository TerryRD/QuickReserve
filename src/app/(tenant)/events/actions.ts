'use server'

// 教練端活動的寫入：建立／編輯活動與題目、開放報名、停止報名、重新開放、刪除草稿；
// 以及儲存前「撞到已有的預約」的唯讀查詢。取消活動在名單頁（D）。
// 教練是在存取規則下直接寫 events、event_questions；限制由資料庫的防線守住，
// 這裡先做同一套檢查讓畫面能直接說原因，資料庫的拒絕一律經 toEventAppError 轉成白話。
import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { actionClient } from '@/lib/safe-action'
import { requireTenantMember } from '@/lib/auth/get-session'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { AppError } from '@/lib/errors'
import { EVENTS_ENABLED } from '@/lib/events/flags'
import { EVENT_RPC_ERROR_MESSAGE, toEventAppError } from '@/lib/events/event-rpc-errors'
import { QUESTION_KINDS, type EventStatus, type SignupStatus } from '@/lib/events/event-terms'
import {
  getTenantEvent,
  getTenantPaymentSettings,
  listEventQuestions,
  listEventSignups,
} from '@/lib/events/queries'
import { signupOccupiesSeat } from '@/lib/events/event-status'
import { revalidateEventSlotBlocking } from '@/lib/events/revalidate'
import {
  eventPayloadIssues,
  intentAllowed,
  storedPaymentMethod,
  storedRefundNote,
} from './_components/event-form-logic'
import { findBookingConflicts } from './_components/server-data'

const NOT_FOUND_MESSAGE = '找不到這場活動'
const CONFLICT_READ_FAILED_MESSAGE = '目前無法確認有沒有撞到既有預約'

function requireEnabled() {
  if (!EVENTS_ENABLED) throw new AppError('NOT_FOUND', NOT_FOUND_MESSAGE)
}

function revalidateEventPages(eventId?: string) {
  revalidatePath('/events')
  if (eventId) revalidatePath(`/events/${eventId}`)
  revalidatePath('/[tenantSlug]', 'page')
  revalidatePath('/[tenantSlug]/events/[code]', 'page')
}

const isoString = z.string().max(40)

const QuestionPayloadSchema = z.object({
  id: z.string().uuid(),
  label: z.string().max(1000),
  help_text: z.string().max(2000),
  kind: z.enum(QUESTION_KINDS),
  is_required: z.boolean(),
  options: z.array(z.string().max(500)).max(100),
  allow_other: z.boolean(),
  settings: z.record(z.string(), z.unknown()),
  is_active: z.boolean(),
})

const SaveEventSchema = z.object({
  eventId: z.string().uuid(),
  intent: z.enum(['draft', 'open', 'save']),
  title: z.string().max(1000),
  description: z.string().max(10000),
  location: z.string().max(1000),
  startAt: isoString,
  endAt: isoString,
  hostMemberIds: z.array(z.string().uuid()).max(100),
  capacity: z.number(),
  maxPerSignup: z.number(),
  waitlistEnabled: z.boolean(),
  fee: z.number(),
  paymentMethod: z.enum(['transfer', 'onsite']),
  holdHours: z.number(),
  noRefundDays: z.number(),
  refundNote: z.string().max(5000),
  signupCloseAt: isoString.nullable(),
  notifyNewSignup: z.boolean(),
  questions: z.array(QuestionPayloadSchema).max(100),
})

/**
 * 建立或儲存一場活動（含題目）。
 * eventId 由頁面先產生：還不存在就新增，已存在就更新——送出失敗重送時不會多出一場。
 * 新活動一律先以草稿寫入、題目寫完後才改成開放報名，避免開放報名的活動少了題目。
 */
export const saveEventAction = actionClient
  .inputSchema(SaveEventSchema)
  .action(async ({ parsedInput: p }) => {
    requireEnabled()
    const session = await requireTenantMember()
    const supabase = await createSupabaseServerClient()

    const existing = await getTenantEvent(supabase, p.eventId)
    if (existing && existing.tenant_id !== session.tenantId) {
      throw new AppError('NOT_FOUND', NOT_FOUND_MESSAGE)
    }
    const status = (existing?.status ?? null) as EventStatus | null
    if (existing?.signups_purged_at || !intentAllowed(status, p.intent)) {
      throw new AppError('NOT_ALLOWED', EVENT_RPC_ERROR_MESSAGE.NOT_ALLOWED)
    }

    let seatsTaken = 0
    if (existing) {
      const signups = await listEventSignups(supabase, existing.id)
      const now = new Date()
      seatsTaken = signups.reduce(
        (sum, s) =>
          signupOccupiesSeat(
            { status: s.status as SignupStatus, hold_expires_at: s.hold_expires_at },
            now,
          )
            ? sum + s.headcount
            : sum,
        0,
      )
    }

    const issues = eventPayloadIssues(p, {
      now: new Date(),
      originalStartAt: existing?.start_at ?? null,
      seatsTaken,
    })
    const firstIssue = Object.values(issues)[0]
    if (firstIssue) throw new AppError('VALIDATION', firstIssue, issues)

    const paymentMethod = storedPaymentMethod(p)
    if (p.intent === 'open' && paymentMethod === 'transfer') {
      const settings = await getTenantPaymentSettings(supabase, session.tenantId)
      if (!settings) {
        throw new AppError(
          'PAYMENT_ACCOUNT_MISSING',
          EVENT_RPC_ERROR_MESSAGE.PAYMENT_ACCOUNT_MISSING,
        )
      }
    }

    const row = {
      title: p.title.trim(),
      description: p.description,
      location: p.location.trim(),
      start_at: p.startAt,
      end_at: p.endAt,
      host_member_ids: p.hostMemberIds,
      capacity: p.capacity,
      max_per_signup: p.maxPerSignup,
      waitlist_enabled: p.waitlistEnabled,
      fee: p.fee,
      payment_method: paymentMethod,
      transfer_hold_hours: p.holdHours,
      no_refund_days: p.noRefundDays,
      refund_note: storedRefundNote(p),
      signup_close_at: p.signupCloseAt,
      notify_new_signup: p.notifyNewSignup,
    }

    if (!existing) {
      const { error } = await supabase.from('events').insert({
        ...row,
        id: p.eventId,
        tenant_id: session.tenantId,
        created_by: session.userId,
        status: 'draft',
      })
      if (error) throw toEventAppError(error)
    } else {
      const { data, error } = await supabase
        .from('events')
        .update(row)
        .eq('id', p.eventId)
        .select('id')
      if (error) throw toEventAppError(error)
      if (!data || data.length === 0) {
        throw new AppError('NOT_ALLOWED', EVENT_RPC_ERROR_MESSAGE.NOT_ALLOWED)
      }
    }

    await syncQuestions(supabase, session.tenantId, p.eventId, p.questions, !!existing)

    if (p.intent === 'open') {
      const { error } = await supabase.from('events').update({ status: 'open' }).eq('id', p.eventId)
      if (error) throw toEventAppError(error)
    }

    revalidateEventPages(p.eventId)
    revalidateEventSlotBlocking(session.tenantId)
    return { eventId: p.eventId }
  })

type QuestionPayload = z.infer<typeof QuestionPayloadSchema>
type Supabase = Awaited<ReturnType<typeof createSupabaseServerClient>>

/** 題目：拿掉的刪除（有人報名後資料庫會擋）、已存在的更新、新的新增；順序照畫面 */
async function syncQuestions(
  supabase: Supabase,
  tenantId: string,
  eventId: string,
  questions: QuestionPayload[],
  eventExisted: boolean,
) {
  const existing = eventExisted ? await listEventQuestions(supabase, eventId) : []
  const existingIds = new Set(existing.map((q) => q.id))
  const submittedIds = new Set(questions.map((q) => q.id))

  const toDelete = existing.filter((q) => !submittedIds.has(q.id)).map((q) => q.id)
  if (toDelete.length > 0) {
    const { error } = await supabase
      .from('event_questions')
      .delete()
      .eq('event_id', eventId)
      .in('id', toDelete)
    if (error) throw toEventAppError(error)
  }

  const toRow = (q: QuestionPayload, index: number) => ({
    display_order: index,
    label: q.label.trim(),
    help_text: q.help_text,
    kind: q.kind,
    is_required: q.is_required,
    options: q.options.map((o) => o.trim()),
    allow_other: q.allow_other,
    settings: q.settings as Record<string, string | number>,
    is_active: q.is_active,
  })

  for (const [index, q] of questions.entries()) {
    if (!existingIds.has(q.id)) continue
    const { error } = await supabase
      .from('event_questions')
      .update(toRow(q, index))
      .eq('id', q.id)
      .eq('event_id', eventId)
    if (error) throw toEventAppError(error)
  }

  const inserts = questions
    .map((q, index) => ({ q, index }))
    .filter(({ q }) => !existingIds.has(q.id))
    .map(({ q, index }) => ({
      ...toRow(q, index),
      id: q.id,
      event_id: eventId,
      tenant_id: tenantId,
    }))
  if (inserts.length > 0) {
    const { error } = await supabase.from('event_questions').insert(inserts)
    if (error) throw toEventAppError(error)
  }
}

const StatusSchema = z.object({
  eventId: z.string().uuid(),
  to: z.enum(['open', 'closed']),
})

/** 停止報名（開放報名 → 停止報名）、重新開放（停止報名 → 開放報名） */
export const changeEventStatusAction = actionClient
  .inputSchema(StatusSchema)
  .action(async ({ parsedInput }) => {
    requireEnabled()
    const session = await requireTenantMember()
    const supabase = await createSupabaseServerClient()
    const from = parsedInput.to === 'closed' ? 'open' : 'closed'
    const { data, error } = await supabase
      .from('events')
      .update({ status: parsedInput.to })
      .eq('id', parsedInput.eventId)
      .eq('status', from)
      .select('id')
    if (error) throw toEventAppError(error)
    if (!data || data.length === 0) {
      throw new AppError('NOT_ALLOWED', EVENT_RPC_ERROR_MESSAGE.NOT_ALLOWED)
    }
    revalidateEventPages(parsedInput.eventId)
    revalidateEventSlotBlocking(session.tenantId)
    return { ok: true }
  })

const IdSchema = z.object({ eventId: z.string().uuid() })

/** 刪除草稿（只有草稿而且沒有任何報名才可以，資料庫會再擋一次） */
export const deleteDraftEventAction = actionClient
  .inputSchema(IdSchema)
  .action(async ({ parsedInput }) => {
    requireEnabled()
    const session = await requireTenantMember()
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase
      .from('events')
      .delete()
      .eq('id', parsedInput.eventId)
      .eq('status', 'draft')
      .select('id')
    if (error) throw toEventAppError(error)
    if (!data || data.length === 0) {
      throw new AppError('NOT_ALLOWED', EVENT_RPC_ERROR_MESSAGE.NOT_ALLOWED)
    }
    revalidateEventPages()
    revalidateEventSlotBlocking(session.tenantId)
    return { ok: true }
  })

const ConflictSchema = z.object({
  hostMemberIds: z.array(z.string().uuid()).min(1).max(100),
  startAt: z.iso.datetime({ offset: true }),
  endAt: z.iso.datetime({ offset: true }),
})

/**
 * 儲存前的提醒：帶活動的教練在活動時間內已有的預約（待確認、已確認）。唯讀、只提醒不擋。
 * 查詢失敗回錯誤，畫面顯示「目前無法確認有沒有撞到既有預約」，不可當成沒有撞到。
 */
export const checkBookingConflictsAction = actionClient
  .inputSchema(ConflictSchema)
  .action(async ({ parsedInput }) => {
    requireEnabled()
    await requireTenantMember()
    const supabase = await createSupabaseServerClient()
    try {
      const conflicts = await findBookingConflicts(supabase, parsedInput)
      return { conflicts }
    } catch {
      throw new AppError('EVENT_READ_FAILED', CONFLICT_READ_FAILED_MESSAGE)
    }
  })
