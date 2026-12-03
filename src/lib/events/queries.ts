// src/lib/events/queries.ts
// 活動報名的讀取（實作計畫「共用介面」）。只能在伺服器端使用。
// - 教練端的幾支：傳入登入者的連線（受存取規則限制，只讀得到自己教練團隊的資料）。
// - 公開端的幾支：傳入後端身分的連線，只選公開欄位，回傳型別明確列欄位。
// 任何查詢失敗一律丟 AppError('EVENT_READ_FAILED')，不可回空陣列或 null 冒充「沒有資料」；
// 回 null 只代表「查無此筆」。
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AppError } from '@/lib/errors'
import type { Database } from '@/lib/supabase/types'
import type {
  EventStatus,
  PaymentMethod,
  QuestionKind,
  RefundState,
  SignupStatus,
} from './event-terms'
import { EVENT_READ_FAILED_MESSAGE } from './event-terms'
import { safeErrorForLog } from './event-rpc-errors'

type Client = SupabaseClient<Database>

// 這一句定義在 event-terms.ts（瀏覽器端元件也要用）；這裡照舊匯出，原本從這個檔引用的不用改
export { EVENT_READ_FAILED_MESSAGE }

function readFailed(where: string, error: unknown): AppError {
  // 只記錄查哪一支與資料庫的錯誤，不記錄查詢參數；資料庫的原始錯誤也先去掉可能帶到的個資
  console.error(`[events] ${where} 讀取失敗`, safeErrorForLog(error))
  return new AppError('EVENT_READ_FAILED', EVENT_READ_FAILED_MESSAGE)
}

// ---------- 教練端 ----------

export type TenantEventRow = Database['public']['Tables']['events']['Row']
export type EventQuestionRow = Database['public']['Tables']['event_questions']['Row']
export type PaymentSettingsRow = Database['public']['Tables']['tenant_payment_settings']['Row']

const TENANT_EVENT_COLUMNS =
  'id, tenant_id, code, signup_prefix, title, description, location, start_at, end_at, time_changed_at, host_member_ids, capacity, max_per_signup, waitlist_enabled, fee, payment_method, transfer_hold_hours, no_refund_days, refund_note, signup_close_at, notify_new_signup, status, cancel_reason, cancelled_at, signups_purged_at, purge_summary, created_by, created_at, updated_at' as const

const QUESTION_COLUMNS =
  'id, event_id, tenant_id, display_order, label, help_text, kind, is_required, options, allow_other, settings, is_active, created_at, updated_at' as const

/**
 * 名單用的報名欄位。刻意不含 access_token（報名連結的鑰匙，不可出現在名單頁原始碼）
 * 與 source_hash（來源雜湊，不給任何人看）。
 */
const SIGNUP_COLUMNS =
  'id, event_id, tenant_id, signup_no, name, phone, headcount, answers, status, payment_method, amount, transfer_last5, transfer_reported_at, hold_expires_at, promoted_at, promoted_by, status_before_paid, paid_at, paid_by, cancelled_at, cancelled_by, cancelled_by_user_id, cancel_reason, refund_state, refund_marked_at, refund_marked_by, created_at, updated_at' as const

export type TenantSignupRow = Omit<
  Database['public']['Tables']['event_signups']['Row'],
  'access_token' | 'source_hash'
>

/** 這個教練團隊的全部活動（含草稿與已取消），開始時間新的在前 */
export async function listTenantEvents(
  supabase: Client,
  tenantId: string,
): Promise<TenantEventRow[]> {
  const { data, error } = await supabase
    .from('events')
    .select(TENANT_EVENT_COLUMNS)
    .eq('tenant_id', tenantId)
    .order('start_at', { ascending: false })
  if (error || !data) throw readFailed('listTenantEvents', error)
  return data
}

/** 一場活動；查無此筆（或不是自己教練團隊的）回 null */
export async function getTenantEvent(
  supabase: Client,
  eventId: string,
): Promise<TenantEventRow | null> {
  const { data, error } = await supabase
    .from('events')
    .select(TENANT_EVENT_COLUMNS)
    .eq('id', eventId)
    .maybeSingle()
  if (error) throw readFailed('getTenantEvent', error)
  return data
}

/** 一場活動的全部題目（含停用的，名單與匯出要用），依順序 */
export async function listEventQuestions(
  supabase: Client,
  eventId: string,
): Promise<EventQuestionRow[]> {
  const { data, error } = await supabase
    .from('event_questions')
    .select(QUESTION_COLUMNS)
    .eq('event_id', eventId)
    .order('display_order', { ascending: true })
    .order('created_at', { ascending: true })
  if (error || !data) throw readFailed('listEventQuestions', error)
  return data
}

/**
 * 一場活動的全部報名，依報名編號。不含報名連結與來源雜湊。
 * 狀態請經 effectiveSignupStatus 再顯示；打開名單前請先呼叫 event_signups_refresh。
 */
export async function listEventSignups(
  supabase: Client,
  eventId: string,
): Promise<TenantSignupRow[]> {
  const { data, error } = await supabase
    .from('event_signups')
    .select(SIGNUP_COLUMNS)
    .eq('event_id', eventId)
    .order('signup_no', { ascending: true })
  if (error || !data) throw readFailed('listEventSignups', error)
  return data
}

/** 活動清單統計用的報名欄位（不含姓名、電話、回答） */
export type SignupStatRow = {
  event_id: string
  status: SignupStatus
  headcount: number
  hold_expires_at: string | null
  refund_state: RefundState | null
}

/** 資料庫一次最多回 1000 筆 */
const STAT_PAGE = 1000

/**
 * 這幾場活動（整個教練團隊的活動清單）全部報名的統計欄位，只選統計要用的欄位。
 * 分頁讀到底：資料庫一次最多回 1000 筆，不分頁會少算。任何一頁查詢失敗都丟錯，不回部分或空的結果。
 * eventIds 是空的直接回空陣列，不查資料庫。
 */
export async function listSignupStatRows(
  supabase: Client,
  eventIds: readonly string[],
): Promise<SignupStatRow[]> {
  if (eventIds.length === 0) return []
  const rows: SignupStatRow[] = []
  for (let from = 0; ; from += STAT_PAGE) {
    const { data, error } = await supabase
      .from('event_signups')
      .select('id, event_id, status, headcount, hold_expires_at, refund_state')
      .in('event_id', [...eventIds])
      .order('id', { ascending: true })
      .range(from, from + STAT_PAGE - 1)
    // 記錄前先去掉個資（沿用搬過來之前的記錄方式）
    if (error || !data) throw readFailed('listSignupStatRows', error)
    for (const r of data) {
      rows.push({
        event_id: r.event_id,
        status: r.status as SignupStatus,
        headcount: r.headcount,
        hold_expires_at: r.hold_expires_at,
        refund_state: r.refund_state as RefundState | null,
      })
    }
    if (data.length < STAT_PAGE) break
  }
  return rows
}

/**
 * 一場活動已佔幾個名額（資料庫 event_seats_taken_for_member，名額算法只在 event_seats_taken）。
 * 只給同一個教練團隊的在職成員呼叫。讀不到或回傳不是數字一律丟錯，不可當成 0。
 * 一次只查一場；多場活動的清單與行事曆照舊用 listSignupStatRows 一次查完。
 */
export async function getEventSeatsTakenForMember(
  supabase: Client,
  eventId: string,
): Promise<number> {
  const { data, error } = await supabase.rpc('event_seats_taken_for_member', {
    p_event_id: eventId,
  })
  if (error || typeof data !== 'number') {
    throw readFailed('getEventSeatsTakenForMember', error)
  }
  return data
}

/** 行事曆用的活動欄位（只選行事曆要用的） */
export type CalendarEventRow = {
  id: string
  title: string
  start_at: string
  end_at: string
  /** 行事曆只顯示開放報名與停止報名的活動 */
  status: Extract<EventStatus, 'open' | 'closed'>
  host_member_ids: string[]
  capacity: number
}

/**
 * 教練端行事曆：這個教練團隊「開放報名或停止報名」而且時間與這段期間有重疊的活動
 * （start_at < toIso 而且 end_at > fromIso），開始時間早的在前。草稿與已取消的不回傳。
 */
export async function listTenantEventsInRange(
  supabase: Client,
  tenantId: string,
  fromIso: string,
  toIso: string,
): Promise<CalendarEventRow[]> {
  const { data, error } = await supabase
    .from('events')
    .select('id, title, start_at, end_at, status, host_member_ids, capacity')
    .eq('tenant_id', tenantId)
    .in('status', ['open', 'closed'])
    .lt('start_at', toIso)
    .gt('end_at', fromIso)
    .order('start_at', { ascending: true })
  if (error || !data) throw readFailed('listTenantEventsInRange', error)
  return data
    .filter(
      (row): row is typeof row & { status: CalendarEventRow['status'] } =>
        row.status === 'open' || row.status === 'closed',
    )
    .map((row) => ({
      id: row.id,
      title: row.title,
      start_at: row.start_at,
      end_at: row.end_at,
      status: row.status,
      host_member_ids: row.host_member_ids ?? [],
      capacity: row.capacity,
    }))
}

/** 收款帳號；還沒設定回 null */
export async function getTenantPaymentSettings(
  supabase: Client,
  tenantId: string,
): Promise<PaymentSettingsRow | null> {
  const { data, error } = await supabase
    .from('tenant_payment_settings')
    .select('tenant_id, bank_name, bank_code, account_number, account_name, updated_by, updated_at')
    .eq('tenant_id', tenantId)
    .maybeSingle()
  if (error) throw readFailed('getTenantPaymentSettings', error)
  return data
}

// ---------- 公開端（後端身分的連線） ----------

/**
 * 公開欄位。不含帶活動的教練（host_member_ids）、通知開關（notify_new_signup）、
 * 建立者（created_by）、刪除前的統計（purge_summary）、報名編號開頭（signup_prefix）。
 */
const PUBLIC_EVENT_COLUMNS =
  'id, code, title, description, location, start_at, end_at, capacity, max_per_signup, waitlist_enabled, fee, payment_method, transfer_hold_hours, no_refund_days, refund_note, signup_close_at, status, cancel_reason, time_changed_at, signups_purged_at' as const

export type PublicEvent = {
  id: string
  code: string
  title: string
  description: string
  location: string
  start_at: string
  end_at: string
  capacity: number
  max_per_signup: number
  waitlist_enabled: boolean
  fee: number
  payment_method: PaymentMethod
  /** 轉帳的報名名額保留幾小時（報名表單上要寫給報名者看） */
  transfer_hold_hours: number
  no_refund_days: number
  refund_note: string
  signup_close_at: string | null
  /** 公開端不會出現草稿 */
  status: Exclude<EventStatus, 'draft'>
  cancel_reason: string | null
  time_changed_at: string | null
  signups_purged_at: string | null
}

/** 報名表單上的題目（只有啟用中的） */
export type PublicQuestion = {
  id: string
  display_order: number
  label: string
  help_text: string
  kind: QuestionKind
  is_required: boolean
  options: string[]
  allow_other: boolean
  settings: Record<string, unknown>
}

const PUBLIC_QUESTION_COLUMNS =
  'id, display_order, label, help_text, kind, is_required, options, allow_other, settings' as const

type PublicEventDbRow = {
  [K in keyof PublicEvent]: K extends 'status' | 'payment_method' ? string : PublicEvent[K]
}

/** 明確只搬公開欄位（就算查詢多帶了欄位也不會漏出去） */
function toPublicEvent(row: PublicEventDbRow): PublicEvent {
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    description: row.description,
    location: row.location,
    start_at: row.start_at,
    end_at: row.end_at,
    capacity: row.capacity,
    max_per_signup: row.max_per_signup,
    waitlist_enabled: row.waitlist_enabled,
    fee: Number(row.fee),
    payment_method: row.payment_method as PaymentMethod,
    transfer_hold_hours: row.transfer_hold_hours,
    no_refund_days: row.no_refund_days,
    refund_note: row.refund_note,
    signup_close_at: row.signup_close_at,
    status: row.status as PublicEvent['status'],
    cancel_reason: row.cancel_reason,
    time_changed_at: row.time_changed_at,
    signups_purged_at: row.signups_purged_at,
  }
}

function toPublicQuestion(row: {
  id: string
  display_order: number
  label: string
  help_text: string
  kind: string
  is_required: boolean
  options: unknown
  allow_other: boolean
  settings: unknown
}): PublicQuestion {
  return {
    id: row.id,
    display_order: row.display_order,
    label: row.label,
    help_text: row.help_text,
    kind: row.kind as QuestionKind,
    is_required: row.is_required,
    options: Array.isArray(row.options)
      ? row.options.filter((o): o is string => typeof o === 'string')
      : [],
    allow_other: row.allow_other,
    settings:
      row.settings && typeof row.settings === 'object' && !Array.isArray(row.settings)
        ? (row.settings as Record<string, unknown>)
        : {},
  }
}

/** 公開頁「活動」區塊：開放報名與停止報名、還沒結束的活動，開始時間早的在前 */
export async function listPublicOpenEvents(
  admin: Client,
  tenantId: string,
  now: Date = new Date(),
): Promise<PublicEvent[]> {
  const { data, error } = await admin
    .from('events')
    .select(PUBLIC_EVENT_COLUMNS)
    .eq('tenant_id', tenantId)
    .in('status', ['open', 'closed'])
    .gt('end_at', now.toISOString())
    .order('start_at', { ascending: true })
  if (error || !data) throw readFailed('listPublicOpenEvents', error)
  return data.filter((row) => row.status === 'open' || row.status === 'closed').map(toPublicEvent)
}

/**
 * 活動頁：用網址上的代碼找一場活動＋啟用中的題目。
 * 找不到或是草稿回 null（草稿對公開端一律當成不存在）。
 */
export async function getPublicEventByCode(
  admin: Client,
  tenantId: string,
  code: string,
): Promise<{ event: PublicEvent; questions: PublicQuestion[] } | null> {
  const { data, error } = await admin
    .from('events')
    .select(PUBLIC_EVENT_COLUMNS)
    .eq('tenant_id', tenantId)
    .eq('code', code)
    .neq('status', 'draft')
    .maybeSingle()
  if (error) throw readFailed('getPublicEventByCode', error)
  if (!data || data.status === 'draft') return null

  const { data: questions, error: qError } = await admin
    .from('event_questions')
    .select(PUBLIC_QUESTION_COLUMNS)
    .eq('event_id', data.id)
    .eq('is_active', true)
    .order('display_order', { ascending: true })
    .order('created_at', { ascending: true })
  if (qError || !questions) throw readFailed('getPublicEventByCode.questions', qError)

  return { event: toPublicEvent(data), questions: questions.map(toPublicQuestion) }
}

/** 活動頁的人數：已佔名額（資料庫 event_seats_taken，名額算法只在那裡）與候補筆數 */
export async function getPublicEventStats(
  admin: Client,
  eventId: string,
): Promise<{ seatsTaken: number; waitlistCount: number }> {
  const { data: seats, error: seatsError } = await admin.rpc('event_seats_taken', {
    p_event_id: eventId,
  })
  if (seatsError || typeof seats !== 'number') {
    throw readFailed('getPublicEventStats.seats', seatsError)
  }

  const { count, error: countError } = await admin
    .from('event_signups')
    .select('id', { count: 'exact', head: true })
    .eq('event_id', eventId)
    .eq('status', 'waitlisted')
  if (countError || count === null || count === undefined) {
    throw readFailed('getPublicEventStats.waitlist', countError)
  }

  return { seatsTaken: seats, waitlistCount: count }
}
