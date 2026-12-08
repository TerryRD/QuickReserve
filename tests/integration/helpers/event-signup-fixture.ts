// 活動報名整合測試共用工具（event-signup-*.test.ts）
//
// 建立資料一律用 service role（admin）：沒有登入者，events_guard／event_questions_guard 只檢查
// 「資料正確」的規則（帶活動的教練、題目上限等），不檢查「誰可以改」，所以可以直接把時間、狀態改到要測的情境。
//
// 清除：teardownBfv2 刪租戶時會連帶刪掉五張新表的資料（event_signups.event_id 是 NO ACTION，整句結束才檢查，
// 已在 PGlite 驗證可行）。為了不依賴這一點，afterAll 先呼叫 purgeEventData 依序刪除，再呼叫 teardownBfv2。
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/lib/supabase/types'
import { admin, type Bfv2Ctx } from './bfv2-fixture'

type EventRow = Database['public']['Tables']['events']['Row']
type EventInsert = Database['public']['Tables']['events']['Insert']
type SignupRow = Database['public']['Tables']['event_signups']['Row']
type SignupUpdate = Database['public']['Tables']['event_signups']['Update']

const HOUR = 3_600_000

/** 沒登入的 client（anon key） */
export function anonClient(): SupabaseClient<Database> {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  )
}

type RpcResult = { data: unknown; error: { message: string; code: string } | null }
/** 呼叫型別檔沒有列出的函式（內部函式刻意不列在型別檔） */
export function rawRpc(client: SupabaseClient<Database>) {
  return client.rpc.bind(client) as unknown as (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<RpcResult>
}

/** 建立活動（預設：開放報名、5 天後開始、名額 10、每筆最多 5、免費、帶活動的教練＝Owner） */
export async function makeEvent(
  ctx: Bfv2Ctx,
  o: Partial<EventInsert> & { startInHours?: number } = {},
): Promise<EventRow> {
  const { startInHours = 120, ...rest } = o
  const start = Date.now() + startInHours * HOUR
  const { data, error } = await admin
    .from('events')
    .insert({
      tenant_id: ctx.tenantId,
      title: '整合測試活動',
      start_at: new Date(start).toISOString(),
      end_at: new Date(start + 2 * HOUR).toISOString(),
      status: 'open',
      host_member_ids: [ctx.owner.memberId],
      ...rest,
    })
    .select('*')
    .single()
  if (error) throw new Error(`makeEvent: ${error.message}`)
  return data
}

/** 轉帳活動（每人 500、保留 24 小時） */
export function makeTransferEvent(
  ctx: Bfv2Ctx,
  o: Partial<EventInsert> & { startInHours?: number } = {},
) {
  return makeEvent(ctx, { fee: 500, payment_method: 'transfer', transfer_hold_hours: 24, ...o })
}

export async function setPaymentAccount(tenantId: string): Promise<void> {
  const { error } = await admin.from('tenant_payment_settings').upsert({
    tenant_id: tenantId,
    bank_name: '測試銀行',
    bank_code: '004',
    account_number: '1234567890',
    account_name: '測試戶名',
  })
  if (error) throw new Error(`setPaymentAccount: ${error.message}`)
}

let phoneSeq = Date.now() % 10_000_000
/** 每次呼叫給一支不同的手機號碼 */
export function nextPhone(): string {
  phoneSeq = (phoneSeq + 1) % 100_000_000
  return '09' + String(phoneSeq).padStart(8, '0')
}

/** 以後端身分送出報名，回傳報名連結用的字串；失敗丟錯（訊息帶代碼） */
export async function signup(
  eventId: string,
  o: {
    headcount?: number
    waitlist?: boolean
    phone?: string
    name?: string
    answers?: Json
    sourceHash?: string | null
  } = {},
): Promise<string> {
  const { data, error } = await admin.rpc('event_signup_create', {
    p_event_id: eventId,
    p_name: o.name ?? '測試報名者',
    p_phone: o.phone ?? nextPhone(),
    p_headcount: o.headcount ?? 1,
    p_answers: o.answers ?? {},
    p_source_hash: (o.sourceHash ?? null) as string,
    p_allow_waitlist: o.waitlist ?? false,
  })
  if (error) throw new Error(error.message)
  return data
}

export async function signupRow(token: string): Promise<SignupRow> {
  const { data, error } = await admin
    .from('event_signups')
    .select('*')
    .eq('access_token', token)
    .single()
  if (error) throw new Error(`signupRow: ${error.message}`)
  return data
}

export async function signupId(token: string): Promise<string> {
  return (await signupRow(token)).id
}

/** 直接改報名（模擬過期、逾期等情境；只用 service role） */
export async function patchSignup(token: string, patch: SignupUpdate): Promise<void> {
  const { error } = await admin.from('event_signups').update(patch).eq('access_token', token)
  if (error) throw new Error(`patchSignup: ${error.message}`)
}

/** 把保留期限改成 1 分鐘前 */
export function expireHold(token: string): Promise<void> {
  return patchSignup(token, { hold_expires_at: new Date(Date.now() - 60_000).toISOString() })
}

/** 改成逾期釋出（期限也改成過去） */
export function markExpired(token: string): Promise<void> {
  return patchSignup(token, {
    status: 'expired',
    hold_expires_at: new Date(Date.now() - 60_000).toISOString(),
  })
}

export async function seatsTaken(eventId: string): Promise<number> {
  const { data, error } = await admin.rpc('event_seats_taken', { p_event_id: eventId })
  if (error) throw new Error(`seatsTaken: ${error.message}`)
  return data
}

export async function eventRow(eventId: string): Promise<EventRow> {
  const { data, error } = await admin.from('events').select('*').eq('id', eventId).single()
  if (error) throw new Error(`eventRow: ${error.message}`)
  return data
}

/** 期望 ISO 時間約等於「現在 + hours 小時」（誤差 2 分鐘） */
export function isAboutHoursFromNow(iso: string | null, hours: number): boolean {
  if (!iso) return false
  return Math.abs(new Date(iso).getTime() - Date.now() - hours * HOUR) < 120_000
}

/** 刪除這支測試檔建立的活動資料（依外鍵順序），之後再呼叫 teardownBfv2 */
export async function purgeEventData(ctx: Bfv2Ctx | undefined): Promise<void> {
  if (!ctx) return
  const tenantIds = [ctx.tenantId, ...ctx.extraTenantIds]
  const errors: string[] = []
  const steps: Array<[string, () => PromiseLike<{ error: { message: string } | null }>]> = [
    [
      'event_lookup_attempts',
      () => admin.from('event_lookup_attempts').delete().in('tenant_id', tenantIds),
    ],
    ['event_signups', () => admin.from('event_signups').delete().in('tenant_id', tenantIds)],
    ['event_questions', () => admin.from('event_questions').delete().in('tenant_id', tenantIds)],
    ['events', () => admin.from('events').delete().in('tenant_id', tenantIds)],
    [
      'tenant_payment_settings',
      () => admin.from('tenant_payment_settings').delete().in('tenant_id', tenantIds),
    ],
  ]
  for (const [table, run] of steps) {
    const { error } = await run()
    if (error) errors.push(`${table}: ${error.message}`)
  }
  if (errors.length) throw new Error(`purgeEventData 失敗：\n${errors.join('\n')}`)
}
