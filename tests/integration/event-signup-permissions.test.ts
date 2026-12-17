// @vitest-environment node
// 活動報名：權限（存取規則、函式權限）與活動／題目的防線（events_guard、event_questions_guard）
// 規格：docs/superpowers/specs/2026-11-30-event-signup-design.md §5.2、§5.10、§8、§9.1、§20 第 12、15 條
//
// 前置條件：
//   - 需要 migration 20261202100000_event_signup.sql 已執行（含第 13 段「查詢我的報名」次數限制）。
//   - 會寫入資料庫：與其他整合測試、e2e 不可同時跑（共用同一個資料庫）。
//   - 不會被 `npm test` 執行，只用 `npm run test:integration` 跑。
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import {
  admin,
  makeOwnerOfNewTenant,
  setupBfv2,
  teardownBfv2,
  type Bfv2Ctx,
} from './helpers/bfv2-fixture'
import {
  anonClient,
  eventRow,
  makeEvent,
  makeTransferEvent,
  purgeEventData,
  rawRpc,
  setPaymentAccount,
  signup,
  signupId,
} from './helpers/event-signup-fixture'

let ctx: Bfv2Ctx
let otherOwner: SupabaseClient<Database>
let otherTenantId: string
let otherOwnerMemberId: string
let anon: SupabaseClient<Database>

const TABLES = [
  'events',
  'event_questions',
  'event_signups',
  'tenant_payment_settings',
  'event_lookup_attempts',
] as const

/** 逐表讀取用：表名是聯集型別時，型別檔的多載推不出來，改用不帶型別的 client */
function untyped(c: SupabaseClient<Database>): SupabaseClient {
  return c as unknown as SupabaseClient
}

/** 教練以自己的身分建立活動（走存取規則） */
async function coachInsertEvent(
  c: SupabaseClient<Database>,
  o: Partial<Database['public']['Tables']['events']['Insert']> = {},
) {
  const start = Date.now() + 3 * 86_400_000
  return c
    .from('events')
    .insert({
      tenant_id: ctx.tenantId,
      title: '教練建立',
      start_at: new Date(start).toISOString(),
      end_at: new Date(start + 7_200_000).toISOString(),
      host_member_ids: [ctx.owner.memberId],
      ...o,
    })
    .select('*')
    .single()
}

describe('活動報名：權限與防線', () => {
  beforeAll(async () => {
    ctx = await setupBfv2('evperm', ['owner', 'staffA', 'customer', 'platformAdmin'])
    const other = await makeOwnerOfNewTenant(ctx, '-evperm')
    otherOwner = other.owner.client
    otherTenantId = other.tenantId
    otherOwnerMemberId = other.owner.memberId
    anon = anonClient()
    // 每張表至少一筆本團隊的資料，下面「讀不到」才有意義
    await setPaymentAccount(ctx.tenantId)
    const e = await makeTransferEvent(ctx)
    await admin
      .from('event_questions')
      .insert({ event_id: e.id, tenant_id: ctx.tenantId, label: '題', kind: 'short_text' })
    const t = await signup(e.id)
    await admin.rpc('event_signup_find', {
      p_event_id: e.id,
      p_phone: '0900000000',
      p_name: 'x',
      p_source_hash: `perm-${ctx.ts}`,
    })
    expect(t).toBeTruthy()
  }, 120_000)

  afterAll(async () => {
    await purgeEventData(ctx)
    await teardownBfv2(ctx)
  }, 120_000)

  describe('存取規則', () => {
    it('沒登入的人：五張表讀不到也寫不進去', async () => {
      for (const t of TABLES) {
        const { data, error } = await untyped(anon)
          .from(t)
          .select('*')
          .eq('tenant_id', ctx.tenantId)
        expect(error !== null || (data ?? []).length === 0, t).toBe(true)
      }
      const { error } = await anon.from('events').insert({
        tenant_id: ctx.tenantId,
        title: 'x',
        start_at: new Date().toISOString(),
        end_at: new Date(Date.now() + 3_600_000).toISOString(),
        host_member_ids: [ctx.owner.memberId],
      })
      expect(error).not.toBeNull()
    })

    it('學員帳號、別的教練團隊：讀不到本團隊五張表的任何資料', async () => {
      for (const c of [ctx.customer.client, otherOwner]) {
        for (const t of TABLES) {
          const { data, error } = await untyped(c).from(t).select('*').eq('tenant_id', ctx.tenantId)
          expect(error !== null || (data ?? []).length === 0, t).toBe(true)
        }
      }
    })

    it('Owner、助教讀得到活動、題目、報名、收款帳號；查詢紀錄誰都讀不到', async () => {
      for (const c of [ctx.owner.client, ctx.staffA.client]) {
        for (const t of [
          'events',
          'event_questions',
          'event_signups',
          'tenant_payment_settings',
        ] as const) {
          const { data, error } = await untyped(c).from(t).select('*').eq('tenant_id', ctx.tenantId)
          expect(error, t).toBeNull()
          expect((data ?? []).length, t).toBeGreaterThan(0)
        }
        const { data, error } = await c.from('event_lookup_attempts').select('*')
        expect(error !== null || (data ?? []).length === 0).toBe(true)
      }
    })

    it('教練不能直接寫報名（只能經函式）', async () => {
      const { data: s } = await admin
        .from('event_signups')
        .select('id')
        .eq('tenant_id', ctx.tenantId)
        .limit(1)
        .single()
      const u = await ctx.owner.client
        .from('event_signups')
        .update({ name: '竄改' })
        .eq('id', s!.id)
        .select()
      expect(u.error !== null || (u.data ?? []).length === 0).toBe(true)
      const d = await ctx.owner.client.from('event_signups').delete().eq('id', s!.id).select()
      expect(d.error !== null || (d.data ?? []).length === 0).toBe(true)
    })

    it('收款帳號：助教不能新增、修改；Owner 可以修改', async () => {
      const u = await ctx.staffA.client
        .from('tenant_payment_settings')
        .update({ bank_name: '助教改' })
        .eq('tenant_id', ctx.tenantId)
        .select()
      expect(u.error !== null || (u.data ?? []).length === 0).toBe(true)
      const ins = await ctx.staffA.client.from('tenant_payment_settings').upsert({
        tenant_id: ctx.tenantId,
        bank_name: '助教',
        bank_code: '004',
        account_number: '1234567',
        account_name: '助教',
      })
      expect(ins.error).not.toBeNull()
      const o = await ctx.owner.client
        .from('tenant_payment_settings')
        .update({ bank_name: '新銀行' })
        .eq('tenant_id', ctx.tenantId)
        .select()
      expect(o.error).toBeNull()
      expect(o.data).toHaveLength(1)
    })

    it('後端專用函式：沒登入的人、學員、教練都不能直接呼叫（42501）', async () => {
      const e = await makeEvent(ctx)
      const calls: Array<[string, Record<string, unknown>]> = [
        [
          'event_signup_create',
          {
            p_event_id: e.id,
            p_name: 'x',
            p_phone: '0912345678',
            p_headcount: 1,
            p_answers: {},
            p_source_hash: null,
            p_allow_waitlist: false,
          },
        ],
        ['event_signup_get', { p_access_token: 'x' }],
        [
          'event_signup_find',
          { p_event_id: e.id, p_phone: '0912345678', p_name: 'x', p_source_hash: 'x' },
        ],
        ['event_signup_report_transfer', { p_access_token: 'x', p_last5: '12345' }],
        ['event_signup_cancel_self', { p_access_token: 'x' }],
        ['event_seats_taken', { p_event_id: e.id }],
        ['event_daily_cleanup', {}],
        ['event_hold_deadline', { p_start_at: new Date().toISOString(), p_hours: 2 }],
      ]
      for (const c of [anon, ctx.customer.client, ctx.owner.client]) {
        for (const [fn, args] of calls) {
          const { error } = await rawRpc(c)(fn, args)
          expect(error?.code, fn).toBe('42501')
        }
      }
    })

    it('教練端函式：沒登入的人不能呼叫；學員呼叫 → NOT_ALLOWED', async () => {
      const e = await makeEvent(ctx)
      const id = await signupId(await signup(e.id))
      const r1 = await rawRpc(anon)('event_signup_set_paid', { p_signup_id: id, p_paid: true })
      expect(r1.error?.code).toBe('42501')
      const r2 = await ctx.customer.client.rpc('event_signup_set_paid', {
        p_signup_id: id,
        p_paid: true,
      })
      expect(r2.error?.message).toContain('NOT_ALLOWED')
      const r3 = await ctx.customer.client.rpc('event_cancel', { p_event_id: e.id, p_reason: 'x' })
      expect(r3.error?.message).toContain('NOT_ALLOWED')
    })
  })

  describe('活動的防線（教練直接寫 events）', () => {
    it('帶活動的教練：空的、別團隊的、不是成員 → HOST_INVALID；助教可建立活動', async () => {
      expect(
        (await coachInsertEvent(ctx.owner.client, { host_member_ids: [] })).error?.message,
      ).toContain('HOST_INVALID')
      expect(
        (await coachInsertEvent(ctx.owner.client, { host_member_ids: [otherOwnerMemberId] })).error
          ?.message,
      ).toContain('HOST_INVALID')
      expect(
        (
          await coachInsertEvent(ctx.owner.client, {
            host_member_ids: ['00000000-0000-0000-0000-000000000000'],
          })
        ).error?.message,
      ).toContain('HOST_INVALID')
      const ok = await coachInsertEvent(ctx.staffA.client, {
        host_member_ids: [ctx.staffA.memberId, ctx.owner.memberId],
      })
      expect(ok.error).toBeNull()
    })

    it('狀態：草稿→開放、開放↔停止可以；開放→草稿、直接改已取消 → NOT_ALLOWED', async () => {
      const { data: e } = await coachInsertEvent(ctx.owner.client)
      const upd = (patch: Database['public']['Tables']['events']['Update']) =>
        ctx.owner.client.from('events').update(patch).eq('id', e!.id)
      expect((await upd({ status: 'open' })).error).toBeNull()
      expect((await upd({ status: 'closed' })).error).toBeNull()
      expect((await upd({ status: 'open' })).error).toBeNull()
      expect((await upd({ status: 'draft' })).error?.message).toContain('NOT_ALLOWED')
      expect(
        (
          await upd({
            status: 'cancelled',
            cancel_reason: 'x',
            cancelled_at: new Date().toISOString(),
          })
        ).error?.message,
      ).toContain('NOT_ALLOWED')
      expect((await upd({ code: 'changed' })).error?.message).toContain('NOT_ALLOWED')
      expect((await upd({ signup_prefix: 'ZZ' })).error?.message).toContain('NOT_ALLOWED')
      expect(
        (await upd({ signups_purged_at: new Date().toISOString(), purge_summary: {} })).error
          ?.message,
      ).toContain('NOT_ALLOWED')
    })

    it('沒有收款帳號時，轉帳活動不能開放報名 → PAYMENT_ACCOUNT_MISSING', async () => {
      const start = Date.now() + 3 * 86_400_000
      const base = {
        tenant_id: otherTenantId,
        title: '沒帳號',
        start_at: new Date(start).toISOString(),
        end_at: new Date(start + 7_200_000).toISOString(),
        host_member_ids: [otherOwnerMemberId],
        fee: 100,
        payment_method: 'transfer',
      }
      const open = await otherOwner.from('events').insert({ ...base, status: 'open' })
      expect(open.error?.message).toContain('PAYMENT_ACCOUNT_MISSING')
      const { data: d, error } = await otherOwner
        .from('events')
        .insert({ ...base, status: 'draft' })
        .select('id')
        .single()
      expect(error).toBeNull()
      const toOpen = await otherOwner.from('events').update({ status: 'open' }).eq('id', d!.id)
      expect(toOpen.error?.message).toContain('PAYMENT_ACCOUNT_MISSING')
    })

    it('有人報名後：費用、付款方式、不退費天數不可改；名稱可改；改時間會記下；名額不可低於佔用', async () => {
      const e = await makeTransferEvent(ctx, { capacity: 10, max_per_signup: 3 })
      await signup(e.id, { headcount: 3 })
      const upd = (patch: Database['public']['Tables']['events']['Update']) =>
        ctx.staffA.client.from('events').update(patch).eq('id', e.id)
      expect((await upd({ fee: 600 })).error?.message).toContain('EVENT_LOCKED_FIELD')
      expect((await upd({ payment_method: 'onsite' })).error?.message).toContain(
        'EVENT_LOCKED_FIELD',
      )
      expect((await upd({ no_refund_days: 7 })).error?.message).toContain('EVENT_LOCKED_FIELD')
      expect((await upd({ capacity: 2, max_per_signup: 2 })).error?.message).toContain(
        'CAPACITY_BELOW_TAKEN',
      )
      expect((await upd({ capacity: 3 })).error).toBeNull()
      expect((await upd({ title: '改名稱' })).error).toBeNull()
      expect((await eventRow(e.id)).time_changed_at).toBeNull()
      const later = new Date(Date.parse(e.start_at) + 3_600_000).toISOString()
      const laterEnd = new Date(Date.parse(e.end_at) + 3_600_000).toISOString()
      expect((await upd({ start_at: later, end_at: laterEnd })).error).toBeNull()
      expect((await eventRow(e.id)).time_changed_at).not.toBeNull()
    })

    it('刪除：只有草稿而且沒有報名才可以；別的教練團隊刪不到', async () => {
      const open = await makeEvent(ctx)
      expect(
        (await ctx.owner.client.from('events').delete().eq('id', open.id)).error?.message,
      ).toContain('EVENT_NOT_DELETABLE')
      const { data: d } = await coachInsertEvent(ctx.owner.client)
      const other = await otherOwner.from('events').delete().eq('id', d!.id).select()
      expect((other.data ?? []).length).toBe(0)
      expect((await ctx.owner.client.from('events').delete().eq('id', d!.id)).error).toBeNull()
    })
  })

  describe('題目的防線（教練直接寫 event_questions）', () => {
    it('題目的教練團隊必須與活動相同；每場最多 30 題（含停用）', async () => {
      const e = await makeEvent(ctx)
      const wrong = await admin
        .from('event_questions')
        .insert({ event_id: e.id, tenant_id: otherTenantId, label: 'x', kind: 'short_text' })
      expect(wrong.error?.message).toContain('NOT_ALLOWED')
      const rows = Array.from({ length: 30 }, (_, i) => ({
        event_id: e.id,
        tenant_id: ctx.tenantId,
        label: `題 ${i}`,
        kind: 'short_text',
        is_active: i % 2 === 0,
      }))
      for (const r of rows) {
        const { error } = await admin.from('event_questions').insert(r)
        expect(error).toBeNull()
      }
      const over = await ctx.owner.client
        .from('event_questions')
        .insert({ event_id: e.id, tenant_id: ctx.tenantId, label: '第 31 題', kind: 'short_text' })
      expect(over.error?.message).toContain('QUESTION_LIMIT')
    })

    it('有人報名後：不可改題型、不可刪題目；可以停用、改文字、加新題', async () => {
      const e = await makeEvent(ctx)
      const { data: q } = await ctx.owner.client
        .from('event_questions')
        .insert({ event_id: e.id, tenant_id: ctx.tenantId, label: '題', kind: 'short_text' })
        .select('id')
        .single()
      expect(
        (
          await ctx.owner.client
            .from('event_questions')
            .update({ kind: 'paragraph' })
            .eq('id', q!.id)
        ).error,
      ).toBeNull()
      await signup(e.id)
      expect(
        (
          await ctx.staffA.client
            .from('event_questions')
            .update({ kind: 'short_text' })
            .eq('id', q!.id)
        ).error?.message,
      ).toContain('QUESTION_LOCKED')
      expect(
        (await ctx.owner.client.from('event_questions').delete().eq('id', q!.id)).error?.message,
      ).toContain('QUESTION_LOCKED')
      expect(
        (
          await ctx.staffA.client
            .from('event_questions')
            .update({ is_active: false, label: '改文字' })
            .eq('id', q!.id)
        ).error,
      ).toBeNull()
      expect(
        (
          await ctx.owner.client
            .from('event_questions')
            .insert({ event_id: e.id, tenant_id: ctx.tenantId, label: '新題', kind: 'short_text' })
        ).error,
      ).toBeNull()
    })

    it('選項：沒有報名時可以刪；有報名後刪選項、改選項文字被擋，加選項、換順序、開關「其他」成功', async () => {
      const e = await makeEvent(ctx)
      const { data: q } = await ctx.owner.client
        .from('event_questions')
        .insert({
          event_id: e.id,
          tenant_id: ctx.tenantId,
          label: '飲食',
          kind: 'single',
          options: ['葷', '素', '蛋奶'],
        })
        .select('id')
        .single()
      const setOptions = (options: string[], c = ctx.owner.client) =>
        c.from('event_questions').update({ options }).eq('id', q!.id)
      expect((await setOptions(['葷', '素'])).error).toBeNull()
      await signup(e.id)
      expect((await setOptions(['葷', '魚'])).error?.message).toContain('QUESTION_LOCKED')
      expect((await setOptions(['葷食', '素'], ctx.staffA.client)).error?.message).toContain(
        'QUESTION_LOCKED',
      )
      expect((await setOptions(['素', '葷', '魚'])).error).toBeNull()
      const other = (allow_other: boolean) =>
        ctx.owner.client.from('event_questions').update({ allow_other }).eq('id', q!.id)
      expect((await other(true)).error).toBeNull()
      expect((await other(false)).error).toBeNull()
      const { data: after } = await admin
        .from('event_questions')
        .select('options')
        .eq('id', q!.id)
        .single()
      expect(after?.options).toEqual(['素', '葷', '魚'])
    })
  })
})
