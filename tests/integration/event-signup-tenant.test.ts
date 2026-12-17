// @vitest-environment node
// 活動報名：教練這一端（登入的教練團隊成員呼叫的函式）
//   event_signups_refresh、event_signup_set_paid、event_signup_tenant_action、event_cancel
// 規格：docs/superpowers/specs/2026-11-30-event-signup-design.md §5.8、§5.9、§5.10、§20 第 4、9、14 條
//
// 前置條件：
//   - 需要 migration 20261202100000_event_signup.sql 已執行。
//   - 會寫入資料庫：與其他整合測試、e2e 不可同時跑（共用同一個資料庫）。
//   - 不會被 `npm test` 執行，只用 `npm run test:integration` 跑。
//   - 不呼叫 event_daily_cleanup：它會處理資料庫裡全部的活動（含 90 天刪除），不只本檔建立的；
//     每日整理與 90 天刪除只在本機 PGlite 驗證。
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
  eventRow,
  expireHold,
  isAboutHoursFromNow,
  makeEvent,
  makeTransferEvent,
  markExpired,
  nextPhone,
  purgeEventData,
  seatsTaken,
  setPaymentAccount,
  signup,
  signupId,
  signupRow,
} from './helpers/event-signup-fixture'

let ctx: Bfv2Ctx
let otherOwner: SupabaseClient<Database>

type Client = SupabaseClient<Database>
const setPaid = (c: Client, id: string, paid: boolean) =>
  c.rpc('event_signup_set_paid', { p_signup_id: id, p_paid: paid })
const act = (c: Client, id: string, action: string, reason = '', force = false) =>
  c.rpc('event_signup_tenant_action', {
    p_signup_id: id,
    p_action: action,
    p_reason: reason,
    p_force: force,
  })
const refresh = (c: Client, eventId: string) =>
  c.rpc('event_signups_refresh', { p_event_id: eventId })
const cancelEvent = (c: Client, eventId: string, reason: string) =>
  c.rpc('event_cancel', { p_event_id: eventId, p_reason: reason })

describe('活動報名：教練這一端', () => {
  beforeAll(async () => {
    ctx = await setupBfv2('evtenant', ['owner', 'staffA', 'platformAdmin'])
    await setPaymentAccount(ctx.tenantId)
    otherOwner = (await makeOwnerOfNewTenant(ctx, '-evother')).owner.client
  }, 120_000)

  afterAll(async () => {
    await purgeEventData(ctx)
    await teardownBfv2(ctx)
  }, 120_000)

  it('別的教練團隊、平台管理者呼叫四支教練函式：NOT_ALLOWED（42501），資料不變', async () => {
    const e = await makeTransferEvent(ctx)
    const t = await signup(e.id)
    const id = await signupId(t)
    for (const c of [otherOwner, ctx.platformAdmin.client]) {
      const results = [
        await refresh(c, e.id),
        await setPaid(c, id, true),
        await act(c, id, 'cancel', '不是我的'),
        await cancelEvent(c, e.id, '不是我的'),
      ]
      for (const r of results) {
        expect(r.error?.message).toContain('NOT_ALLOWED')
        expect(r.error?.code).toBe('42501')
      }
    }
    expect((await signupRow(t)).status).toBe('awaiting_transfer')
    expect((await eventRow(e.id)).status).toBe('open')
  })

  it('打開名單 refresh：把這場過期的待付款改成逾期釋出，回傳筆數（助教可以）', async () => {
    const e = await makeTransferEvent(ctx)
    const a = await signup(e.id)
    const b = await signup(e.id)
    await signup(e.id)
    await expireHold(a)
    await expireHold(b)
    expect((await refresh(ctx.staffA.client, e.id)).data).toBe(2)
    expect((await refresh(ctx.owner.client, e.id)).data).toBe(0)
    expect((await signupRow(a)).status).toBe('expired')
    expect(
      (await refresh(ctx.owner.client, '00000000-0000-0000-0000-000000000000')).error?.message,
    ).toContain('EVENT_NOT_FOUND')
  })

  describe('已收款／取消已收款', () => {
    it('待核對 → 已收款（助教）→ 取消已收款回到待核對', async () => {
      const e = await makeTransferEvent(ctx)
      const t = await signup(e.id)
      await admin.rpc('event_signup_report_transfer', { p_access_token: t, p_last5: '12345' })
      const id = await signupId(t)
      expect((await setPaid(ctx.staffA.client, id, true)).data).toEqual({ status: 'paid' })
      const p = await signupRow(t)
      expect([p.status_before_paid, p.paid_by]).toEqual(['transfer_reported', ctx.staffA.userId])
      expect((await setPaid(ctx.owner.client, id, true)).error?.message).toContain('NOT_ALLOWED')
      expect((await setPaid(ctx.owner.client, id, false)).data).toEqual({
        status: 'transfer_reported',
      })
      const r = await signupRow(t)
      expect([r.paid_at, r.paid_by, r.status_before_paid, r.transfer_last5]).toEqual([
        null,
        null,
        null,
        '12345',
      ])
    })

    it('待付款（期限過了也可以）、逾期釋出 → 已收款；取消已收款回到待付款並重算期限', async () => {
      const e = await makeTransferEvent(ctx, { transfer_hold_hours: 12 })
      for (const prep of [expireHold, markExpired]) {
        const t = await signup(e.id)
        await prep(t)
        const id = await signupId(t)
        expect((await setPaid(ctx.owner.client, id, true)).data).toEqual({ status: 'paid' })
        expect((await setPaid(ctx.owner.client, id, false)).data).toEqual({
          status: 'awaiting_transfer',
        })
        expect(isAboutHoursFromNow((await signupRow(t)).hold_expires_at, 12)).toBe(true)
      }
    })

    it('現場付款・未收 → 已收款 → 回到已報名；免費、候補、已取消 → NOT_ALLOWED', async () => {
      const on = await makeEvent(ctx, {
        fee: 100,
        payment_method: 'onsite',
        capacity: 1,
        max_per_signup: 1,
      })
      const t = await signupId(await signup(on.id))
      expect((await setPaid(ctx.owner.client, t, true)).data).toEqual({ status: 'paid' })
      expect((await setPaid(ctx.owner.client, t, false)).data).toEqual({ status: 'registered' })
      const w = await signupId(await signup(on.id, { waitlist: true }))
      expect((await setPaid(ctx.owner.client, w, true)).error?.message).toContain('NOT_ALLOWED')
      const free = await makeEvent(ctx)
      const f = await signup(free.id)
      expect((await setPaid(ctx.owner.client, await signupId(f), true)).error?.message).toContain(
        'NOT_ALLOWED',
      )
      await admin.rpc('event_signup_cancel_self', { p_access_token: f })
      expect((await setPaid(ctx.owner.client, await signupId(f), true)).error?.message).toContain(
        'NOT_ALLOWED',
      )
    })
  })

  describe('教練的其他動作', () => {
    it('請他重填：待核對 → 待付款、末 5 碼清空、期限重算；不是待核對 → NOT_ALLOWED', async () => {
      const e = await makeTransferEvent(ctx)
      const t = await signup(e.id)
      await admin.rpc('event_signup_report_transfer', { p_access_token: t, p_last5: '12345' })
      const id = await signupId(t)
      expect((await act(ctx.staffA.client, id, 'request_refill')).data).toMatchObject({
        status: 'awaiting_transfer',
      })
      const r = await signupRow(t)
      expect([r.transfer_last5, r.transfer_reported_at]).toEqual([null, null])
      expect(isAboutHoursFromNow(r.hold_expires_at, 24)).toBe(true)
      expect((await act(ctx.owner.client, id, 'request_refill')).error?.message).toContain(
        'NOT_ALLOWED',
      )
    })

    it('轉成正式報名：轉帳 → 待付款；現場 → 已報名；名額不夠要帶 force；可以跳過順位', async () => {
      const e = await makeTransferEvent(ctx, { capacity: 2, max_per_signup: 2 })
      await signup(e.id, { headcount: 2 })
      const w1 = await signupId(await signup(e.id, { waitlist: true }))
      const w2 = await signupId(await signup(e.id, { waitlist: true }))
      expect((await act(ctx.owner.client, w2, 'promote')).error?.message).toContain('OVER_CAPACITY')
      const r = await act(ctx.owner.client, w2, 'promote', '', true)
      expect(r.data).toMatchObject({ status: 'awaiting_transfer', waitlist_count: 1 })
      expect(
        (await admin.from('event_signups').select('promoted_at').eq('id', w2).single()).data
          ?.promoted_at,
      ).not.toBeNull()
      expect(await seatsTaken(e.id)).toBe(3)
      expect((await act(ctx.owner.client, w2, 'promote', '', true)).error?.message).toContain(
        'NOT_ALLOWED',
      )
      expect((await act(ctx.owner.client, w1, 'promote')).error?.message).toContain('OVER_CAPACITY')

      const on = await makeEvent(ctx, {
        fee: 100,
        payment_method: 'onsite',
        capacity: 1,
        max_per_signup: 1,
      })
      await signup(on.id)
      const ow = await signupId(await signup(on.id, { waitlist: true }))
      expect((await act(ctx.staffA.client, ow, 'promote', '', true)).data).toMatchObject({
        status: 'registered',
      })
    })

    it('恢復報名：逾期釋出或期限已過 → 待付款；名額不夠要 force；現場付款、期限內 → NOT_ALLOWED；同電話已有新報名 → PHONE_ALREADY_SIGNED', async () => {
      const e = await makeTransferEvent(ctx, { capacity: 3, max_per_signup: 3 })
      const tx = await signup(e.id, { headcount: 2 })
      await markExpired(tx)
      const ix = await signupId(tx)
      expect((await act(ctx.owner.client, ix, 'restore')).data).toMatchObject({
        status: 'awaiting_transfer',
      })
      expect((await act(ctx.owner.client, ix, 'restore')).error?.message).toContain('NOT_ALLOWED')
      await expireHold(tx)
      await signup(e.id, { headcount: 2 })
      expect((await act(ctx.owner.client, ix, 'restore')).error?.message).toContain('OVER_CAPACITY')
      expect((await act(ctx.owner.client, ix, 'restore', '', true)).data).toMatchObject({
        status: 'awaiting_transfer',
      })

      const on = await makeEvent(ctx, { fee: 100, payment_method: 'onsite' })
      const io = await signupId(await signup(on.id))
      expect((await act(ctx.owner.client, io, 'restore', '', true)).error?.message).toContain(
        'NOT_ALLOWED',
      )

      const e2 = await makeTransferEvent(ctx)
      const phone = nextPhone()
      const tp = await signup(e2.id, { phone })
      await markExpired(tp)
      await signup(e2.id, { phone })
      expect(
        (await act(ctx.owner.client, await signupId(tp), 'restore', '', true)).error?.message,
      ).toContain('PHONE_ALREADY_SIGNED')
    })

    it('取消報名：原因 1～200 字；付過錢的進待處理退款；freed_seats、waitlist_count 正確', async () => {
      const e = await makeTransferEvent(ctx, { capacity: 5, max_per_signup: 3 })
      const paid = await signup(e.id, { headcount: 3 })
      const ip = await signupId(paid)
      await setPaid(ctx.owner.client, ip, true)
      await signup(e.id, { headcount: 2 })
      await signup(e.id, { waitlist: true })
      for (const bad of ['', '  　\n ', '字'.repeat(201)]) {
        expect((await act(ctx.owner.client, ip, 'cancel', bad)).error?.message).toContain(
          'REASON_REQUIRED',
        )
      }
      const r = await act(ctx.owner.client, ip, 'cancel', '字'.repeat(200))
      expect(r.data).toMatchObject({
        status: 'cancelled',
        refund_state: 'pending',
        freed_seats: 3,
        waitlist_count: 1,
      })
      expect((await signupRow(paid)).cancelled_by).toBe('tenant')
      expect((await act(ctx.owner.client, ip, 'cancel', '再一次')).error?.message).toContain(
        'NOT_ALLOWED',
      )

      const tr = await signup(e.id, { waitlist: true })
      await admin
        .from('event_signups')
        .update({
          status: 'awaiting_transfer',
          hold_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        })
        .eq('access_token', tr)
      await admin.rpc('event_signup_report_transfer', { p_access_token: tr, p_last5: '12345' })
      expect(
        (await act(ctx.staffA.client, await signupId(tr), 'cancel', '助教取消')).data,
      ).toMatchObject({ refund_state: 'pending' })

      const unpaid = await signup(e.id, { waitlist: true })
      const r2 = await act(ctx.owner.client, await signupId(unpaid), 'cancel', '沒付錢')
      expect(r2.data).toMatchObject({ refund_state: null, freed_seats: 0 })
    })

    it('登記退款：已退款／不退款／改回待處理；沒有退款紀錄或還沒取消 → NOT_ALLOWED', async () => {
      const e = await makeTransferEvent(ctx)
      const t = await signup(e.id)
      const id = await signupId(t)
      expect((await act(ctx.owner.client, id, 'refund_refunded')).error?.message).toContain(
        'NOT_ALLOWED',
      )
      await setPaid(ctx.owner.client, id, true)
      await act(ctx.owner.client, id, 'cancel', '取消')
      expect((await act(ctx.staffA.client, id, 'refund_refunded')).data).toMatchObject({
        refund_state: 'refunded',
      })
      const r = await signupRow(t)
      expect(r.refund_marked_by).toBe(ctx.staffA.userId)
      expect(r.refund_marked_at).not.toBeNull()
      expect((await act(ctx.owner.client, id, 'refund_pending')).data).toMatchObject({
        refund_state: 'pending',
      })
      const r2 = await signupRow(t)
      expect([r2.refund_marked_at, r2.refund_marked_by]).toEqual([null, null])
      expect((await act(ctx.owner.client, id, 'refund_not_refunded')).data).toMatchObject({
        refund_state: 'not_refunded',
      })

      const u = await signup(e.id)
      const iu = await signupId(u)
      await act(ctx.owner.client, iu, 'cancel', '沒付錢')
      expect((await act(ctx.owner.client, iu, 'refund_refunded')).error?.message).toContain(
        'NOT_ALLOWED',
      )
      expect((await act(ctx.owner.client, iu, 'explode')).error?.message).toContain('NOT_ALLOWED')
    })
  })

  describe('取消活動 event_cancel', () => {
    it('所有報名一起取消；付過錢的進待處理退款；之後不可改回', async () => {
      const e = await makeTransferEvent(ctx, { capacity: 3, max_per_signup: 1 })
      const paid = await signup(e.id)
      await setPaid(ctx.owner.client, await signupId(paid), true)
      const reported = await signup(e.id)
      await admin.rpc('event_signup_report_transfer', {
        p_access_token: reported,
        p_last5: '12345',
      })
      const waiting = await signup(e.id)
      const wait = await signup(e.id, { waitlist: true })
      const gone = await signup(e.id, { waitlist: true })
      await admin.rpc('event_signup_cancel_self', { p_access_token: gone })

      expect((await cancelEvent(ctx.owner.client, e.id, '  ')).error?.message).toContain(
        'REASON_REQUIRED',
      )
      expect(
        (await cancelEvent(ctx.owner.client, e.id, '字'.repeat(201))).error?.message,
      ).toContain('REASON_REQUIRED')
      const r = await cancelEvent(ctx.staffA.client, e.id, '天候不佳')
      expect(r.data).toEqual({ cancelled_signups: 4, refund_pending: 2 })
      const ev = await eventRow(e.id)
      expect([ev.status, ev.cancel_reason]).toEqual(['cancelled', '天候不佳'])
      const rows = await Promise.all([paid, reported, waiting, wait, gone].map(signupRow))
      expect(rows.map((x) => x.refund_state)).toEqual(['pending', 'pending', null, null, null])
      expect(rows.map((x) => x.cancelled_by)).toEqual(['event', 'event', 'event', 'event', 'self'])

      expect((await cancelEvent(ctx.owner.client, e.id, '再取消')).error?.message).toContain(
        'NOT_ALLOWED',
      )
      const { error } = await ctx.owner.client
        .from('events')
        .update({ status: 'open', cancel_reason: null, cancelled_at: null })
        .eq('id', e.id)
      expect(error?.message).toContain('NOT_ALLOWED')
      await expect(signup(e.id)).rejects.toThrow('EVENT_NOT_OPEN')
    })

    it('草稿不能取消（草稿用刪除）', async () => {
      const d = await makeEvent(ctx, { status: 'draft' })
      expect((await cancelEvent(ctx.owner.client, d.id, '不辦了')).error?.message).toContain(
        'NOT_ALLOWED',
      )
    })
  })
})
