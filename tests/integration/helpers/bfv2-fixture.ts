// 預約流程改版 v2 / P1 整合測試共用骨架（任務 9）
//
// 每個測試檔呼叫 setupBfv2(label, 登入清單) 建立一個獨立的測試租戶與使用者，
// afterAll 呼叫 teardownBfv2(ctx)：先刪平台管理員列，再刪租戶（連帶刪掉時段、預約、購買、歷程、明細），最後刪使用者。
// 只會讀寫這裡建立的資料，不碰任何既有租戶、使用者或預約。
//
// 六個身分的帳號與資料列一律建立，但只有登入清單內的身分會真的登入：
// Supabase 登入有頻率上限，整合測試全套跑下來的登入次數要省著用，測試檔用不到的身分就不登入。
// 沒登入的身分若被讀取 .client 會立刻丟錯，提醒把它加進清單。
import WebSocket from 'ws'
if (typeof globalThis.WebSocket === 'undefined') {
  globalThis.WebSocket = WebSocket as unknown as typeof globalThis.WebSocket
}

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY!
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
const PW = 'TestPass123!'

const clientOpts = { auth: { persistSession: false, autoRefreshToken: false } }

export const admin: SupabaseClient<Database> = createClient<Database>(URL, SERVICE, clientOpts)

type Member = { userId: string; memberId: string; client: SupabaseClient<Database> }
type User = { userId: string; client: SupabaseClient<Database> }

/** setupBfv2 建立的六個身分 */
export type Bfv2Role =
  | 'owner'
  | 'staffA'
  | 'staffB'
  | 'customer'
  | 'otherCustomer'
  | 'platformAdmin'

export type Bfv2Ctx = {
  /** 這次執行的時間戳，所有 slug／email 都帶著它 */
  ts: number
  label: string
  tenantId: string
  tenantSlug: string
  owner: Member
  staffA: Member
  staffB: Member
  customer: User
  otherCustomer: User
  platformAdmin: User
  soloServiceId: string // max_capacity 1、min_attendance 1、cancel_deadline_hours 24
  groupServiceId: string // max_capacity 3、min_attendance 2、cancel_deadline_hours 24
  otherServiceId: string // 同租戶另一個服務，測 SERVICE_MISMATCH 用
  /** 這個測試檔建立的所有使用者（teardown 逐一刪除） */
  userIds: string[]
  /** 這個測試檔額外建立的租戶（例如「另一個租戶」），teardown 一併刪除 */
  extraTenantIds: string[]
}

/**
 * 取得一個以該使用者身分登入的 client（走 anon key，受 RLS 約束）。
 * 不用 signInWithPassword：整合測試全量執行時，密碼登入會撞到 Supabase Auth 每個 IP 的登入次數上限
 * （over_request_rate_limit）。改由 service role 產生一次性登入連結的 token，再用 verifyOtp 換成 session，
 * 得到的仍是一般登入者的 JWT（role＝authenticated），不會寄出任何信件。
 */
export async function signedInClient(email: string): Promise<SupabaseClient<Database>> {
  const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email })
  if (error) throw new Error(`generateLink ${email}: ${error.message}`)
  const c = createClient<Database>(URL, ANON, clientOpts)
  const { data: v, error: vErr } = await c.auth.verifyOtp({
    token_hash: data.properties.hashed_token,
    type: 'magiclink',
  })
  if (vErr) throw new Error(`verifyOtp ${email}: ${vErr.message}`)
  if (v.user?.email !== email) throw new Error(`verifyOtp ${email}: 登入身分不符`)
  return c
}

/**
 * 替身分物件補上 client。
 * notSignedIn 沒給：以 email 登入，放上真的 client。
 * notSignedIn 有給：不登入，client 改成不可列舉的 getter，一被讀取就丟錯（訊息帶這個身分名稱）。
 * 型別仍是 SupabaseClient，呼叫端寫法不用改。
 */
async function withClient<T extends object>(
  base: T,
  email: string,
  notSignedIn: Bfv2Role | undefined,
): Promise<T & { client: SupabaseClient<Database> }> {
  if (notSignedIn === undefined) return { ...base, client: await signedInClient(email) }
  return Object.defineProperty(base, 'client', {
    enumerable: false,
    get(): never {
      throw new Error(
        `bfv2-fixture：這支測試檔沒有宣告以「${notSignedIn}」登入，請把它加進 setupBfv2 的登入清單`,
      )
    },
  }) as T & { client: SupabaseClient<Database> }
}

/** 建立一個測試使用者並登入；email 帶 label 與時間戳 */
export async function makeUser(ctx: Pick<Bfv2Ctx, 'ts' | 'label' | 'userIds'>, role: string) {
  const email = `${role}-bfv2-${ctx.label}-${ctx.ts}@example.com`
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PW,
    email_confirm: true,
  })
  if (error) throw new Error(`createUser ${email}: ${error.message}`)
  const userId = data.user!.id
  ctx.userIds.push(userId)
  return { userId, email }
}

/**
 * 建立一位學員（auth 使用者＋customers 列）並登入。
 * 傳入 notSignedIn 時不登入，client 讀取即丟錯（見 withClient）。
 */
export async function makeCustomer(
  ctx: Pick<Bfv2Ctx, 'ts' | 'label' | 'userIds'>,
  role: string,
  notSignedIn?: Bfv2Role,
): Promise<User> {
  const { userId, email } = await makeUser(ctx, role)
  const { error } = await admin.from('customers').insert({ id: userId, display_name: role })
  if (error) throw new Error(`customers ${role}: ${error.message}`)
  return withClient({ userId }, email, notSignedIn)
}

/** 建立一位成員並登入；傳入 notSignedIn 時不登入（同 makeCustomer） */
async function makeMember(
  ctx: Pick<Bfv2Ctx, 'ts' | 'label' | 'userIds'>,
  tenantId: string,
  role: 'owner' | 'staff',
  name: string,
  notSignedIn?: Bfv2Role,
): Promise<Member> {
  const { userId, email } = await makeUser(ctx, name)
  const { data, error } = await admin
    .from('tenant_members')
    .insert({ tenant_id: tenantId, user_id: userId, role, status: 'active' })
    .select('id')
    .single()
  if (error) throw new Error(`tenant_members ${name}: ${error.message}`)
  return withClient({ userId, memberId: data.id }, email, notSignedIn)
}

export async function makeTenant(ctx: Pick<Bfv2Ctx, 'ts' | 'label'>, suffix = '') {
  const slug = `bfv2-${ctx.label}${suffix}-${ctx.ts}`
  const { data, error } = await admin
    .from('tenants')
    .insert({ slug, name: `BFV2 ${ctx.label}${suffix}` })
    .select('id')
    .single()
  if (error) throw new Error(`tenants ${slug}: ${error.message}`)
  return { tenantId: data.id, slug }
}

/** 在指定租戶建立一位 Owner（給「另一個租戶」用） */
export async function makeOwnerOfNewTenant(ctx: Bfv2Ctx, suffix: string) {
  const { tenantId } = await makeTenant(ctx, suffix)
  ctx.extraTenantIds.push(tenantId)
  const owner = await makeMember(ctx, tenantId, 'owner', `owner${suffix}`)
  return { tenantId, owner }
}

export async function makeService(
  ctx: Pick<Bfv2Ctx, 'tenantId'>,
  o: { name: string; maxCapacity: number; minAttendance: number; cancelDeadlineHours: number },
) {
  const { data, error } = await admin
    .from('services')
    .insert({
      tenant_id: ctx.tenantId,
      name: o.name,
      duration_minutes: 60,
      max_capacity: o.maxCapacity,
      min_attendance: o.minAttendance,
      cancel_deadline_hours: o.cancelDeadlineHours,
    })
    .select('id')
    .single()
  if (error) throw new Error(`services ${o.name}: ${error.message}`)
  return data.id
}

/**
 * 建立這支測試檔的租戶、六個身分、三個服務。
 *
 * signIn：這支測試檔會以哪些身分登入操作（也就是會讀哪些身分的 .client）。
 * 六個身分的帳號與 tenant_members／customers／platform_admins 列仍全部建立（測試會用到沒登入身分的
 * userId／memberId），只有清單內的身分會登入。原因是 Supabase 登入有頻率上限，整合測試全套的登入次數要省著用。
 * 沒列入的身分讀 .client 會立刻丟錯，提醒把它加進清單。
 *
 * 不改成「第一次查詢時才登入」：登入失敗必須在 beforeAll 就明確失敗。若延後到查詢當下，
 * 登入失敗會變成某個查詢的錯誤，遇到斷言「這個操作應該被擋」的案例，就會被誤判成通過。
 */
export async function setupBfv2(label: string, signIn: readonly Bfv2Role[]): Promise<Bfv2Ctx> {
  const base = { ts: Date.now(), label, userIds: [] as string[], extraTenantIds: [] as string[] }
  const { tenantId, slug } = await makeTenant(base)
  const partial = { ...base, tenantId, tenantSlug: slug }
  try {
    return await setupInTenant(partial, signIn)
  } catch (e) {
    // 建到一半失敗：把已建立的租戶與使用者清掉再丟出原錯誤
    await admin.from('tenants').delete().eq('id', tenantId)
    for (const id of partial.userIds) await admin.auth.admin.deleteUser(id)
    throw e
  }
}

async function setupInTenant(
  partial: Pick<Bfv2Ctx, 'ts' | 'label' | 'userIds' | 'extraTenantIds' | 'tenantId' | 'tenantSlug'>,
  signIn: readonly Bfv2Role[],
): Promise<Bfv2Ctx> {
  const { tenantId } = partial
  /** 清單內的身分回 undefined（要登入）；不在清單內回身分名稱（不登入） */
  const skip = (r: Bfv2Role) => (signIn.includes(r) ? undefined : r)

  const owner = await makeMember(partial, tenantId, 'owner', 'owner', skip('owner'))
  const staffA = await makeMember(partial, tenantId, 'staff', 'staffa', skip('staffA'))
  const staffB = await makeMember(partial, tenantId, 'staff', 'staffb', skip('staffB'))
  const customer = await makeCustomer(partial, 'cust', skip('customer'))
  const otherCustomer = await makeCustomer(partial, 'othercust', skip('otherCustomer'))

  const { userId: paId, email: paEmail } = await makeUser(partial, 'padmin')
  const { error: paErr } = await admin.from('platform_admins').insert({ user_id: paId })
  if (paErr) throw new Error(`platform_admins: ${paErr.message}`)
  const platformAdmin = await withClient({ userId: paId }, paEmail, skip('platformAdmin'))

  const soloServiceId = await makeService(partial, {
    name: 'Solo',
    maxCapacity: 1,
    minAttendance: 1,
    cancelDeadlineHours: 24,
  })
  const groupServiceId = await makeService(partial, {
    name: 'Group',
    maxCapacity: 3,
    minAttendance: 2,
    cancelDeadlineHours: 24,
  })
  const otherServiceId = await makeService(partial, {
    name: 'Other',
    maxCapacity: 1,
    minAttendance: 1,
    cancelDeadlineHours: 24,
  })

  return {
    ...partial,
    owner,
    staffA,
    staffB,
    customer,
    otherCustomer,
    platformAdmin,
    soloServiceId,
    groupServiceId,
    otherServiceId,
  }
}

export async function teardownBfv2(ctx: Bfv2Ctx | undefined): Promise<void> {
  if (!ctx) return
  const errors: string[] = []
  const { error: paErr } = await admin
    .from('platform_admins')
    .delete()
    .eq('user_id', ctx.platformAdmin.userId)
  if (paErr) errors.push(`platform_admins: ${paErr.message}`)
  for (const id of [ctx.tenantId, ...ctx.extraTenantIds]) {
    const { error } = await admin.from('tenants').delete().eq('id', id)
    if (error) errors.push(`tenants ${id}: ${error.message}`)
  }
  for (const id of ctx.userIds) {
    const { error } = await admin.auth.admin.deleteUser(id)
    if (error) errors.push(`deleteUser ${id}: ${error.message}`)
  }
  if (errors.length) throw new Error(`teardownBfv2 失敗：\n${errors.join('\n')}`)
}

// ---------------------------------------------------------------------------
// 時段開始時間（時段長 60 分鐘），用遞增序號錯開，同一檔案內不會重疊（availability_slots_no_overlap）：
//   uniqueOffset(base)：遠期用，每次多 90 分鐘，偏移會一路變大。
//   nearOffset()：距開課 12 小時起算、每次多 61 分鐘，給「已過 24 小時取消期限但尚未開課」用；
//                 一個檔案最多呼叫 10 次（仍在 12～21 小時內），超過就丟錯，避免偏移超過 24 小時讓測試失去意義。
// 兩者的範圍不會互相重疊（遠期一律從 7 天後起算）。
// ---------------------------------------------------------------------------
let slotSeq = 0
/** 回傳「距現在 baseMin 分鐘起」且與本檔其他時段不重疊的開始分鐘數 */
export function uniqueOffset(baseMin: number): number {
  return baseMin + slotSeq++ * 90
}

let nearSeq = 0
/** 回傳距現在 12～21 小時之間、與本檔其他時段不重疊的開始分鐘數 */
export function nearOffset(): number {
  if (nearSeq >= 10) throw new Error('nearOffset 用完了（每個檔案最多 10 次）')
  return 12 * 60 + nearSeq++ * 61
}

const MIN = 60_000

function slotWindow(startOffsetMin: number) {
  const start = Date.now() + startOffsetMin * MIN
  return {
    start_at: new Date(start).toISOString(),
    end_at: new Date(start + 60 * MIN).toISOString(),
  }
}

/** 建立時段；startOffsetMin 為距離現在的分鐘數（可為負，直接用 service role 寫入） */
export async function makeSlot(
  ctx: Bfv2Ctx,
  o: { memberId: string; serviceId: string; startOffsetMin: number },
): Promise<string> {
  const { data, error } = await admin
    .from('availability_slots')
    .insert({
      tenant_id: ctx.tenantId,
      member_id: o.memberId,
      service_id: o.serviceId,
      ...slotWindow(o.startOffsetMin),
    })
    .select('id')
    .single()
  if (error) throw new Error(`makeSlot: ${error.message}`)
  return data.id
}

/** 把時段搬到距現在 startOffsetMin 分鐘（長度 60 分鐘），回傳新的開始時間 */
export async function moveSlot(slotId: string, startOffsetMin: number): Promise<Date> {
  const w = slotWindow(startOffsetMin)
  const { error } = await admin.from('availability_slots').update(w).eq('id', slotId)
  if (error) throw new Error(`moveSlot: ${error.message}`)
  return new Date(w.start_at)
}

/** 直接改預約上存的取消期限（模擬「已過期限」的狀態） */
export async function setBookingDeadline(bookingId: string, at: Date): Promise<void> {
  const { error } = await admin
    .from('bookings')
    .update({ cancel_deadline_at: at.toISOString() })
    .eq('id', bookingId)
  if (error) throw new Error(`setBookingDeadline: ${error.message}`)
}

/** 建立一筆已核准、classes_used 為 0 的購買 */
export async function makePurchase(
  ctx: Bfv2Ctx,
  o: { customerId: string; serviceId: string; total?: number },
): Promise<string> {
  const { data, error } = await admin
    .from('customer_purchases')
    .insert({
      tenant_id: ctx.tenantId,
      customer_id: o.customerId,
      service_id: o.serviceId,
      classes_total: o.total ?? 10,
      classes_used: 0,
      approval_status: 'confirmed',
      approved_at: new Date().toISOString(),
      payment_self_reported: 'claimed_paid',
    })
    .select('id')
    .single()
  if (error) throw new Error(`makePurchase: ${error.message}`)
  return data.id
}

/** book_with_purchase 的回傳（第 2 階段：20261203100200 起為預約 id、預約狀態、這次是否剛好成班） */
export type BookResult = { bookingId: string; bookingStatus: string; slotFormed: boolean }

/**
 * 解析 book_with_purchase 回傳的第一列。
 * 第 2 階段把回傳欄位從 auto_confirmed 換成 booking_status、slot_formed；
 * 讀不到新欄位時直接丟錯（多半是 20261203100200 還沒執行），不拿預設值頂替。
 */
export function readBookRow(data: unknown): BookResult {
  const row = (
    data as Array<{ booking_id: string; booking_status?: string; slot_formed?: boolean }> | null
  )?.[0]
  if (!row) throw new Error('book_with_purchase 沒有回傳任何列')
  if (row.booking_status === undefined || row.slot_formed === undefined) {
    throw new Error(
      'book_with_purchase 的回傳沒有 booking_status／slot_formed：第 2 階段的 SQL（20261203100200）可能還沒執行',
    )
  }
  return {
    bookingId: row.booking_id,
    bookingStatus: row.booking_status,
    slotFormed: row.slot_formed,
  }
}

/**
 * 透過 book_with_purchase 預約，回傳預約 id、狀態、是否剛好成班。
 * client 用學員自己登入的 client；要替沒有登入的學員預約時可傳 admin（service role，函式允許）。
 */
export async function book(
  client: SupabaseClient<Database>,
  o: { slotId: string; customerId: string; purchaseId?: string },
): Promise<BookResult> {
  const { data, error } = await client.rpc('book_with_purchase', {
    p_slot_id: o.slotId,
    p_customer_id: o.customerId,
    ...(o.purchaseId ? { p_purchase_id: o.purchaseId } : {}),
  })
  if (error) throw new Error(`book_with_purchase: ${error.message}`)
  return readBookRow(data)
}

export async function getBooking(bookingId: string) {
  const { data, error } = await admin.from('bookings').select('*').eq('id', bookingId).single()
  if (error) throw new Error(`getBooking: ${error.message}`)
  return data
}

export async function ledgerRows(purchaseId: string) {
  const { data, error } = await admin
    .from('class_ledger')
    .select('*')
    .eq('purchase_id', purchaseId)
    .order('created_at')
  if (error) throw new Error(`ledgerRows: ${error.message}`)
  return data
}

export async function ledgerSum(purchaseId: string): Promise<number> {
  return (await ledgerRows(purchaseId)).reduce((s, r) => s + r.delta, 0)
}

export async function usedCount(purchaseId: string): Promise<number> {
  const { data, error } = await admin
    .from('customer_purchases')
    .select('classes_used')
    .eq('id', purchaseId)
    .single()
  if (error) throw new Error(`usedCount: ${error.message}`)
  return data.classes_used
}

export type ActivityRow = {
  id: string
  event: string
  actor_role: string
  actor_user_id: string | null
  reason: string | null
  subject_type: string
  created_at: string
  detail: Record<string, unknown>
}

export async function activityFor(bookingId: string): Promise<ActivityRow[]> {
  const { data, error } = await admin
    .from('activity_log')
    .select('id, event, actor_role, actor_user_id, reason, subject_type, created_at, detail')
    .eq('booking_id', bookingId)
    .order('created_at')
  if (error) throw new Error(`activityFor: ${error.message}`)
  return data.map((r) => ({ ...r, detail: (r.detail ?? {}) as Record<string, unknown> }))
}

// ---------------------------------------------------------------------------
// 第 2 階段（20261203100000～100300）用的輔助
// ---------------------------------------------------------------------------

/** 某個主體（時段、請假申請、購買）自己的歷程，例如 slot.formed、slot.closed、leave_request.*、purchase.makeup_issued */
export async function activityForSubject(
  subjectType: 'slot' | 'leave_request' | 'purchase',
  subjectId: string,
): Promise<ActivityRow[]> {
  const { data, error } = await admin
    .from('activity_log')
    .select('id, event, actor_role, actor_user_id, reason, subject_type, created_at, detail')
    .eq('subject_type', subjectType)
    .eq('subject_id', subjectId)
    .order('created_at')
  if (error) throw new Error(`activityForSubject: ${error.message}`)
  return data.map((r) => ({ ...r, detail: (r.detail ?? {}) as Record<string, unknown> }))
}

export async function getSlot(slotId: string) {
  const { data, error } = await admin
    .from('availability_slots')
    .select('*')
    .eq('id', slotId)
    .single()
  if (error) throw new Error(`getSlot: ${error.message}`)
  return data
}

export async function getLeave(requestId: string) {
  const { data, error } = await admin
    .from('leave_requests')
    .select('*')
    .eq('id', requestId)
    .single()
  if (error) throw new Error(`getLeave: ${error.message}`)
  return data
}

export async function getPurchase(purchaseId: string) {
  const { data, error } = await admin
    .from('customer_purchases')
    .select('*')
    .eq('id', purchaseId)
    .single()
  if (error) throw new Error(`getPurchase: ${error.message}`)
  return data
}

/** 讀平台設定的整數值（例如 makeup_grace_days、reminder_lead_hours）；讀不到直接丟錯，不用預設值 */
export async function platformSettingInt(key: string): Promise<number> {
  const { data, error } = await admin
    .from('platform_settings')
    .select('value')
    .eq('key', key)
    .single()
  if (error) throw new Error(`platform_settings ${key}: ${error.message}`)
  const n = Number(data.value)
  if (!Number.isInteger(n))
    throw new Error(`platform_settings ${key} 不是整數：${JSON.stringify(data.value)}`)
  return n
}

type RawRpcResult = { data: unknown; error: { message: string; code: string } | null }
/** 呼叫型別檔沒有列出的函式（輔助函式、排程判斷函式刻意不開放，型別檔也沒有） */
export function untypedRpc(client: SupabaseClient<Database>) {
  return client.rpc.bind(client) as unknown as (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<RawRpcResult>
}

/**
 * 建立一位學員（auth 使用者＋customers 列），**不登入**。
 * 給「只需要有人佔名額」的情況用：預約改由 admin（service role）呼叫 book_with_purchase，省下登入次數。
 */
export async function makeExtraCustomer(ctx: Bfv2Ctx, role: string): Promise<{ userId: string }> {
  const { userId } = await makeUser(ctx, role)
  const { error } = await admin.from('customers').insert({ id: userId, display_name: role })
  if (error) throw new Error(`customers ${role}: ${error.message}`)
  return { userId }
}

/** 建立一筆已核准的購買，可指定到期日（null＝沒有到期日）與服務 */
export async function makePurchaseWithExpiry(
  ctx: Bfv2Ctx,
  o: { customerId: string; serviceId: string; total?: number; expiresAt: Date | null },
): Promise<string> {
  const { data, error } = await admin
    .from('customer_purchases')
    .insert({
      tenant_id: ctx.tenantId,
      customer_id: o.customerId,
      service_id: o.serviceId,
      classes_total: o.total ?? 10,
      classes_used: 0,
      approval_status: 'confirmed',
      approved_at: new Date().toISOString(),
      payment_self_reported: 'claimed_paid',
      expires_at: o.expiresAt ? o.expiresAt.toISOString() : null,
    })
    .select('id')
    .single()
  if (error) throw new Error(`makePurchaseWithExpiry: ${error.message}`)
  return data.id
}

/** 直接改購買的到期日（模擬「退回時原購買已過期」等狀態） */
export async function setPurchaseExpiry(purchaseId: string, at: Date | null): Promise<void> {
  const { error } = await admin
    .from('customer_purchases')
    .update({ expires_at: at ? at.toISOString() : null })
    .eq('id', purchaseId)
  if (error) throw new Error(`setPurchaseExpiry: ${error.message}`)
}

/**
 * 依「已佔名額」重算時段狀態（與 refresh_slot_status 同一套算法：0 → available、未滿 → pending、滿 → booked；已關閉不動）。
 * 只給 makePendingBooking 這種「用 service role 直接造資料」的情況用。
 */
async function recomputeSlotStatus(slotId: string): Promise<void> {
  const slot = await getSlot(slotId)
  if (slot.status === 'cancelled') return
  const { data: svc, error: svcErr } = await admin
    .from('services')
    .select('max_capacity')
    .eq('id', slot.service_id)
    .single()
  if (svcErr) throw new Error(`recomputeSlotStatus services: ${svcErr.message}`)
  const { count, error } = await admin
    .from('bookings')
    .select('id', { count: 'exact', head: true })
    .eq('slot_id', slotId)
    .or('status.neq.cancelled,cancel_category.eq.late_cancel')
  if (error || count === null) throw new Error(`recomputeSlotStatus count: ${error?.message}`)
  const status = count >= svc.max_capacity ? 'booked' : count > 0 ? 'pending' : 'available'
  const { error: upErr } = await admin
    .from('availability_slots')
    .update({ status })
    .eq('id', slotId)
  if (upErr) throw new Error(`recomputeSlotStatus update: ${upErr.message}`)
}

/**
 * 用 service role 直接建立一筆「待確認」預約並手動扣 1 堂（同時寫明細，維持「已用堂數＝−明細加總」）。
 * 第 2 階段起用堂數預約一律直接成立，待確認只會在第 3 階段（單堂預約、一律需要教練確認）出現；
 * 這裡模擬那種狀態，給「教練確認／拒絕」「待確認不可改期」「學員取消待確認」等案例當前置。
 * 不寫 booking.created 歷程（真正的建立流程不經過這裡）。取消期限照 book_with_purchase 的算法存在預約上。
 */
export async function makePendingBooking(o: {
  tenantId: string
  slotId: string
  customerId: string
  purchaseId: string
}): Promise<string> {
  const slot = await getSlot(o.slotId)
  const { data: svc, error: svcErr } = await admin
    .from('services')
    .select('cancel_deadline_hours')
    .eq('id', slot.service_id)
    .single()
  if (svcErr) throw new Error(`makePendingBooking services: ${svcErr.message}`)
  const deadline = new Date(
    new Date(slot.start_at).getTime() - svc.cancel_deadline_hours * 3600_000,
  )

  const { data: b, error: bErr } = await admin
    .from('bookings')
    .insert({
      tenant_id: o.tenantId,
      slot_id: o.slotId,
      customer_id: o.customerId,
      service_id: slot.service_id,
      purchase_id: o.purchaseId,
      status: 'pending',
      cancel_deadline_at: deadline.toISOString(),
    })
    .select('id')
    .single()
  if (bErr) throw new Error(`makePendingBooking bookings: ${bErr.message}`)

  const p = await getPurchase(o.purchaseId)
  const { data: upd, error: pErr } = await admin
    .from('customer_purchases')
    .update({ classes_used: p.classes_used + 1 })
    .eq('id', o.purchaseId)
    .eq('classes_used', p.classes_used)
    .select('id')
  if (pErr) throw new Error(`makePendingBooking 扣堂: ${pErr.message}`)
  if (!upd || upd.length !== 1)
    throw new Error('makePendingBooking 扣堂：已用堂數同時被改動，請重跑')
  const { error: lErr } = await admin.from('class_ledger').insert({
    purchase_id: o.purchaseId,
    booking_id: b.id,
    delta: -1,
    reason_code: 'booking',
  })
  if (lErr) throw new Error(`makePendingBooking 明細: ${lErr.message}`)

  await recomputeSlotStatus(o.slotId)
  return b.id
}

/**
 * 資料庫時鐘與本機時鐘的差（毫秒，資料庫 − 本機）。
 * 做法：把指定時段的狀態原值寫回一次，讀觸發器寫入的 updated_at（資料庫的 now()）。
 * 「剛好在期限前／後幾秒」這類案例用它校正，避免本機時鐘偏差讓結果顛倒。
 */
export async function dbClockSkewMs(slotId: string): Promise<number> {
  const slot = await getSlot(slotId)
  const before = Date.now()
  const { data, error } = await admin
    .from('availability_slots')
    .update({ status: slot.status })
    .eq('id', slotId)
    .select('updated_at')
    .single()
  const after = Date.now()
  if (error) throw new Error(`dbClockSkewMs: ${error.message}`)
  return new Date(data.updated_at).getTime() - (before + after) / 2
}

/** 這支測試檔建立的所有購買都滿足「已用堂數＝−明細加總」；回傳不滿足的清單（應為空陣列） */
export async function purchaseInvariantViolations(ctx: Bfv2Ctx) {
  const { data, error } = await admin
    .from('customer_purchases')
    .select('id, classes_used')
    .eq('tenant_id', ctx.tenantId)
  if (error) throw new Error(`purchaseInvariantViolations: ${error.message}`)
  const bad: Array<{ id: string; used: number; ledger: number }> = []
  for (const p of data) {
    const ledger = -(await ledgerSum(p.id))
    if (ledger !== p.classes_used) bad.push({ id: p.id, used: p.classes_used, ledger })
  }
  return bad
}

// ---------------------------------------------------------------------------
// 會動到「整個資料庫」的系統函式的安全檢查
//   auto_cancel_unformed_slots、expire_leave_requests、leave_requests_due_reminder 不分租戶，
//   在共用的正式庫呼叫時，會一併處理到真實學員（以及同時在跑的其他測試檔）的資料，
//   而且不會發通知（通知是排程路由發的）。所以呼叫前先查：除了本檔租戶以外，現在有沒有任何會被處理到的資料。
//   有的話該案例改成 skip，不呼叫。查完到呼叫之間仍有極短的空窗，回報與檔頭已註明。
// ---------------------------------------------------------------------------

/** 本檔租戶以外、現在會被 auto_cancel_unformed_slots 處理到的時段 id */
export async function foreignAutoCancelCandidates(ctx: Bfv2Ctx): Promise<string[]> {
  const now = Date.now()
  const { data, error } = await admin
    .from('availability_slots')
    .select('id, tenant_id, start_at, services(min_attendance, cancel_deadline_hours)')
    .neq('status', 'cancelled')
    .is('formed_at', null)
    .gt('start_at', new Date(now - 10 * 60_000).toISOString())
    .lt('start_at', new Date(now + 60 * 24 * 3600_000).toISOString())
  if (error) throw new Error(`foreignAutoCancelCandidates: ${error.message}`)
  const own = new Set([ctx.tenantId, ...ctx.extraTenantIds])
  return data
    .filter((s) => {
      if (own.has(s.tenant_id)) return false
      const svc = s.services as { min_attendance: number; cancel_deadline_hours: number } | null
      if (!svc || svc.min_attendance < 2) return false
      const start = new Date(s.start_at).getTime()
      // 前後各放寬 10 分鐘，寧可多 skip 也不要誤處理
      return start - svc.cancel_deadline_hours * 3600_000 <= now + 10 * 60_000
    })
    .map((s) => s.id)
}

type PendingLeaveRow = {
  id: string
  tenant_id: string
  created_at: string
  bookings: { availability_slots: { start_at: string } | null } | null
}

async function foreignPendingLeaves(ctx: Bfv2Ctx): Promise<PendingLeaveRow[]> {
  const { data, error } = await admin
    .from('leave_requests')
    .select('id, tenant_id, created_at, bookings(availability_slots(start_at))')
    .eq('status', 'pending')
  if (error) throw new Error(`foreignPendingLeaves: ${error.message}`)
  const own = new Set([ctx.tenantId, ...ctx.extraTenantIds])
  return (data as unknown as PendingLeaveRow[]).filter((r) => !own.has(r.tenant_id))
}

/** 本檔租戶以外、現在會被 expire_leave_requests 處理到的請假申請 id（含即將開課的，放寬 10 分鐘） */
export async function foreignLeaveExpiryCandidates(ctx: Bfv2Ctx): Promise<string[]> {
  const limit = Date.now() + 10 * 60_000
  return (await foreignPendingLeaves(ctx))
    .filter((r) => {
      const start = r.bookings?.availability_slots?.start_at
      return !start || new Date(start).getTime() <= limit
    })
    .map((r) => r.id)
}

/** 本檔租戶以外、現在可能被 leave_requests_due_reminder 處理到的請假申請 id（提醒提前量內、還沒開課；放寬 10 分鐘） */
export async function foreignLeaveReminderCandidates(
  ctx: Bfv2Ctx,
  leadHours: number,
): Promise<string[]> {
  const now = Date.now()
  return (await foreignPendingLeaves(ctx))
    .filter((r) => {
      const start = r.bookings?.availability_slots?.start_at
      if (!start) return true
      const s = new Date(start).getTime()
      return s > now - 10 * 60_000 && s - leadHours * 3600_000 <= now + 10 * 60_000
    })
    .map((r) => r.id)
}
