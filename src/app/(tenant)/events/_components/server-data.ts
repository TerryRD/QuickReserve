// src/app/(tenant)/events/_components/server-data.ts
// 教練端活動清單、建立／編輯頁的讀取（B 自己的查詢）。只能在伺服器端使用。
// 一律用登入者的連線（受存取規則限制，只讀得到自己教練團隊的資料）。
// 任何查詢失敗一律丟 AppError，不可回空陣列冒充「沒有資料」。
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AppError } from '@/lib/errors'
import type { Database } from '@/lib/supabase/types'
import { memberNameOrRole } from '@/lib/auth/display-name'
import { randomUUID } from 'node:crypto'
import { getTenantContext } from '@/lib/auth/get-tenant-context'
import {
  EVENT_READ_FAILED_MESSAGE,
  getTenantEvent,
  getTenantPaymentSettings,
  listEventQuestions,
  listEventSignups,
  type PaymentSettingsRow,
} from '@/lib/events/queries'
import { signupOccupiesSeat } from '@/lib/events/event-status'
import { CONFLICTING_BOOKING_STATUSES } from '@/lib/events/slot-blocking'
import type { EventStatus, SignupStatus } from '@/lib/events/event-terms'
import type { SignupStatRow } from './event-list-logic'
import {
  answerCountsByQuestion,
  defaultEventFormValues,
  eventRowToFormValues,
  purgeSummaryLines,
  questionRowToEditable,
  type BookingConflict,
  type HostOption,
  type PaymentSummary,
} from './event-form-logic'
import type { EventFormProps } from './event-form'
import { safeErrorForLog } from '@/lib/events/event-rpc-errors'

type Client = SupabaseClient<Database>

function readFailed(where: string, error: unknown): AppError {
  console.error(`[events-b] ${where} 讀取失敗`, safeErrorForLog(error))
  return new AppError('EVENT_READ_FAILED', EVENT_READ_FAILED_MESSAGE)
}

// ---------- 清單的統計 ----------

const STAT_PAGE = 1000

/**
 * 這幾場活動全部報名的統計欄位（不含姓名、電話、回答）。
 * 分頁讀到底：資料庫一次最多回 1000 筆，不分頁會少算。
 */
export async function loadSignupStatRows(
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
    if (error || !data) throw readFailed('loadSignupStatRows', error)
    for (const r of data) {
      rows.push({
        event_id: r.event_id,
        status: r.status as SignupStatRow['status'],
        headcount: r.headcount,
        hold_expires_at: r.hold_expires_at,
        refund_state: r.refund_state as SignupStatRow['refund_state'],
      })
    }
    if (data.length < STAT_PAGE) break
  }
  return rows
}

// ---------- 帶活動的教練 ----------

/** 教練團隊在職的成員（帶活動的教練的選項）；自己排第一個並標「（我）」 */
export async function loadHostOptions(
  supabase: Client,
  tenantId: string,
  selfMemberId: string,
): Promise<HostOption[]> {
  const { data, error } = await supabase
    .from('tenant_members')
    .select('id, role, display_name, invited_email, created_at')
    .eq('tenant_id', tenantId)
    .eq('status', 'active')
    .order('created_at', { ascending: true })
  if (error || !data) throw readFailed('loadHostOptions', error)
  const options = data.map((m) => {
    const role = m.role === 'owner' ? ('owner' as const) : ('staff' as const)
    const name = memberNameOrRole({
      displayName: m.display_name,
      invitedEmail: m.invited_email,
      role,
    })
    return { id: m.id, label: m.id === selfMemberId ? `${name}（我）` : name }
  })
  return [
    ...options.filter((o) => o.id === selfMemberId),
    ...options.filter((o) => o.id !== selfMemberId),
  ]
}

// ---------- 收款帳號摘要、聯絡方式 ----------

export function toPaymentSummary(row: PaymentSettingsRow | null): PaymentSummary | null {
  if (!row) return null
  return {
    bankName: row.bank_name,
    bankCode: row.bank_code,
    accountLast4: row.account_number.slice(-4),
    accountName: row.account_name,
  }
}

/** 教練有沒有填 LINE（tenants.contact_line_id） */
export async function loadHasLine(supabase: Client, tenantId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('tenants')
    .select('contact_line_id')
    .eq('id', tenantId)
    .maybeSingle()
  if (error || !data) throw readFailed('loadHasLine', error)
  return !!data.contact_line_id?.trim()
}

// ---------- 撞到已有的預約（示意圖 E9 下半） ----------

// 「什麼算撞到」的規則定義見 src/lib/events/slot-blocking.ts（擋時段的資料庫函式會照同一條規則）

/**
 * 帶活動的教練名下、時間與活動重疊、待確認或已確認的預約。條件都在資料庫端篩：
 * 時段 start_at < 活動結束 而且 end_at > 活動開始（頭尾相接不算）；
 * 時段的 member_id 在帶活動的教練名單裡（團隊其他教練的不算）。
 * 只用來提醒，不擋儲存；查詢失敗丟錯，不可當成沒有撞到。
 */
export async function findBookingConflicts(
  supabase: Client,
  input: { hostMemberIds: readonly string[]; startAt: string; endAt: string },
): Promise<BookingConflict[]> {
  const { data, error } = await supabase
    .from('bookings')
    .select(
      'id, status, customers(display_name), services(name), availability_slots!inner(start_at, end_at, member_id)',
    )
    .in('status', [...CONFLICTING_BOOKING_STATUSES])
    .in('availability_slots.member_id', [...input.hostMemberIds])
    .lt('availability_slots.start_at', input.endAt)
    .gt('availability_slots.end_at', input.startAt)
  if (error || !data) throw readFailed('findBookingConflicts', error)
  const out: BookingConflict[] = []
  for (const b of data) {
    const slot = b.availability_slots as unknown as {
      start_at: string
      end_at: string
      member_id: string
    } | null
    if (!slot) continue
    const customer = b.customers as unknown as { display_name: string | null } | null
    const service = b.services as unknown as { name: string } | null
    out.push({
      bookingId: b.id,
      startAt: slot.start_at,
      endAt: slot.end_at,
      serviceName: service?.name ?? null,
      customerName: customer?.display_name ?? null,
      hostMemberId: slot.member_id,
    })
  }
  return out.sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime())
}

// ---------- 建立／編輯頁的全部資料 ----------

/**
 * 組出 EventForm 要的 props。eventId 是 null＝新活動。
 * 找不到（或不是自己教練團隊的）活動回 null；讀取失敗丟錯。
 */
export async function loadEventFormProps(
  supabase: Client,
  session: { tenantId: string; memberId: string; role: string },
  eventId: string | null,
  now: Date,
): Promise<EventFormProps | null> {
  const [hostOptions, paymentRow, hasLine, tenant] = await Promise.all([
    loadHostOptions(supabase, session.tenantId, session.memberId),
    getTenantPaymentSettings(supabase, session.tenantId),
    loadHasLine(supabase, session.tenantId),
    getTenantContext(session.tenantId),
  ])
  const common = {
    hostOptions,
    paymentSummary: toPaymentSummary(paymentRow),
    isOwner: session.role === 'tenant_owner',
    hasLine,
  }

  if (eventId === null) {
    return {
      ...common,
      eventId: randomUUID(),
      status: null,
      initialValues: defaultEventFormValues(now, session.memberId),
      initialQuestions: [],
      original: null,
      hasSignups: false,
      purged: false,
      purgeStats: null,
      seatsTaken: 0,
      occupyingPhones: [],
      publicPath: null,
    }
  }

  const event = await getTenantEvent(supabase, eventId)
  if (!event || event.tenant_id !== session.tenantId) return null
  const [questions, signups] = await Promise.all([
    listEventQuestions(supabase, eventId),
    listEventSignups(supabase, eventId),
  ])
  const occupying = signups.filter((s) =>
    signupOccupiesSeat(
      { status: s.status as SignupStatus, hold_expires_at: s.hold_expires_at },
      now,
    ),
  )
  const counts = answerCountsByQuestion(signups)
  const status = event.status as EventStatus
  return {
    ...common,
    eventId: event.id,
    status,
    initialValues: eventRowToFormValues({ ...event, fee: Number(event.fee) }),
    initialQuestions: questions.map((q) => questionRowToEditable(q, counts[q.id] ?? 0)),
    original: {
      startAt: event.start_at,
      endAt: event.end_at,
      hostMemberIds: event.host_member_ids,
    },
    hasSignups: signups.length > 0,
    purged: !!event.signups_purged_at,
    purgeStats: event.signups_purged_at ? purgeSummaryLines(event.purge_summary) : null,
    seatsTaken: occupying.reduce((sum, s) => sum + s.headcount, 0),
    occupyingPhones: [...new Set(occupying.map((s) => s.phone))],
    publicPath: status === 'draft' ? null : `/${tenant.slug}/events/${event.code}`,
  }
}
