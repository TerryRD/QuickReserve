// @vitest-environment node
// 預約流程改版 v2 第 2 階段・任務 15：請假申請（P2 T15-1 ～ T15-21，另加併發）
// 對應 supabase/migrations/20261203100300_bfv2_p2_leave_functions.sql
//   （submit_leave_request、withdraw_leave_request、resolve_leave_request、expire_leave_requests、
//    leave_requests_due_reminder）、20261203100000（leave_requests 表與 RLS）、
//   20261203100200（void_pending_leave 在取消／關閉時段／代改期／簽到時讓申請失效）
//
// ★ 會寫入資料：連的是 .env.local 指向的共用正式庫，只建立與清掉自己的租戶（setupBfv2／teardownBfv2）。
// ★ 要等第 2 階段 SQL（20261203100000～20261203100300）執行後才能跑；之前跑會全紅。
// ★ 不可與其他整合測試或 e2e 同時跑（Supabase 登入有頻率上限；有併發案例）。
//   尤其 P2 T15-17、T15-18 會呼叫不分租戶的系統函式（expire_leave_requests、leave_requests_due_reminder）：
//   呼叫前會先查「本檔以外有沒有會被處理到的請假申請」，有就 skip 不呼叫（不碰真實學員的申請）。
//   正式庫的排程每分鐘也會呼叫這兩支，所以這兩個案例的「這一次有沒有回傳」只當參考（沒拿到會印警告），
//   斷言放在「最後狀態」與「只處理一次」上。
// 登入身分：owner、staffA、customer、otherCustomer、另一個租戶的 Owner（共 5 個）。
//
// 時間的做法：
//   「已過取消期限」＝時段在一週後、只把預約上存的取消期限改到 1 小時前（submit_leave_request 讀預約上的期限）。
//   需要「現在附近」的時段只有 4 個，分在不同成員，互不重疊：
//     助教 B：開課後（P2 T15-17，−10 分鐘）
//     助教 A：提醒提前量之內（P2 T15-18，團班，開課前「提前量 − 30 分鐘」）
//     Owner：20 分鐘後開課（P2 T15-19 簽到）
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import {
  activityFor,
  activityForSubject,
  admin,
  book,
  foreignLeaveExpiryCandidates,
  foreignLeaveReminderCandidates,
  getBooking,
  getLeave,
  getSlot,
  ledgerRows,
  makeExtraCustomer,
  makeOwnerOfNewTenant,
  makePurchase,
  makeSlot,
  moveSlot,
  platformSettingInt,
  purchaseInvariantViolations,
  setBookingDeadline,
  setPurchaseExpiry,
  setupBfv2,
  teardownBfv2,
  uniqueOffset,
  usedCount,
  type Bfv2Ctx,
} from './helpers/bfv2-fixture'

type DbClient = SupabaseClient<Database>

const WEEK_MIN = 7 * 24 * 60
const HOUR_MS = 3600_000

let ctx: Bfv2Ctx
let third: { userId: string }
let otherTenantOwner: DbClient
const p = {} as Record<'custSolo' | 'otherSolo' | 'custGroup' | 'otherGroup' | 'thirdGroup', string>

function slot(serviceId: string, memberId = ctx.owner.memberId) {
  return makeSlot(ctx, { memberId, serviceId, startOffsetMin: uniqueOffset(WEEK_MIN) })
}

/** 學員（預設 customer）在一對一時段預約；pastDeadline 時把預約上的取消期限改到 1 小時前 */
async function bookSolo(o: {
  memberId?: string
  pastDeadline?: boolean
  who?: 'customer' | 'otherCustomer'
  purchaseId?: string
}) {
  const slotId = await slot(ctx.soloServiceId, o.memberId ?? ctx.owner.memberId)
  const user = o.who === 'otherCustomer' ? ctx.otherCustomer : ctx.customer
  const { bookingId } = await book(user.client, {
    slotId,
    customerId: user.userId,
    purchaseId: o.purchaseId ?? (o.who === 'otherCustomer' ? p.otherSolo : p.custSolo),
  })
  if (o.pastDeadline) await setBookingDeadline(bookingId, new Date(Date.now() - HOUR_MS))
  return { slotId, bookingId }
}

/** 送出請假申請，成功回傳申請 id；失敗直接丟錯 */
async function submit(
  bookingId: string,
  reason = '家裡有事',
  requestedSlotId?: string,
  client: DbClient = ctx.customer.client,
) {
  const { data, error } = await client.rpc('submit_leave_request', {
    p_booking_id: bookingId,
    p_reason: reason,
    ...(requestedSlotId ? { p_requested_slot_id: requestedSlotId } : {}),
  })
  if (error) throw new Error(`submit_leave_request: ${error.message}`)
  return (data as unknown as { id: string }).id
}

async function leavesOfBooking(bookingId: string) {
  const { data, error } = await admin
    .from('leave_requests')
    .select('id, status')
    .eq('booking_id', bookingId)
    .order('created_at')
  if (error) throw new Error(`leavesOfBooking: ${error.message}`)
  return data
}

async function leaveEvents(requestId: string, event: string) {
  return (await activityForSubject('leave_request', requestId)).filter((a) => a.event === event)
}

describe('bfv2 P2：請假申請', () => {
  beforeAll(async () => {
    ctx = await setupBfv2('p2leave', ['owner', 'staffA', 'customer', 'otherCustomer'])
    third = await makeExtraCustomer(ctx, 'third')
    otherTenantOwner = (await makeOwnerOfNewTenant(ctx, '-other')).owner.client
    p.custSolo = await makePurchase(ctx, {
      customerId: ctx.customer.userId,
      serviceId: ctx.soloServiceId,
      total: 80,
    })
    p.otherSolo = await makePurchase(ctx, {
      customerId: ctx.otherCustomer.userId,
      serviceId: ctx.soloServiceId,
      total: 20,
    })
    p.custGroup = await makePurchase(ctx, {
      customerId: ctx.customer.userId,
      serviceId: ctx.groupServiceId,
      total: 20,
    })
    p.otherGroup = await makePurchase(ctx, {
      customerId: ctx.otherCustomer.userId,
      serviceId: ctx.groupServiceId,
      total: 20,
    })
    p.thirdGroup = await makePurchase(ctx, {
      customerId: third.userId,
      serviceId: ctx.groupServiceId,
      total: 20,
    })
  }, 180_000)

  afterAll(async () => {
    await teardownBfv2(ctx)
  }, 120_000)

  describe('送出（submit_leave_request）', () => {
    it('P2 T15-1 取消期限前、非團班：LEAVE_NOT_NEEDED，沒有建立申請', async () => {
      const { bookingId } = await bookSolo({})
      const { error } = await ctx.customer.client.rpc('submit_leave_request', {
        p_booking_id: bookingId,
        p_reason: '家裡有事',
      })
      expect(error?.message).toContain('LEAVE_NOT_NEEDED')
      expect(await leavesOfBooking(bookingId)).toEqual([])
    })

    it('P2 T15-2 過期限：送出成功、審核中、原因去頭尾空白；歷程 leave_request.submitted 一筆（學員、past_deadline）', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true })
      const id = await submit(bookingId, '  家裡有事  ')
      const lr = await getLeave(id)
      expect(lr).toMatchObject({
        status: 'pending',
        reason: '家裡有事',
        booking_id: bookingId,
        customer_id: ctx.customer.userId,
        tenant_id: ctx.tenantId,
        requested_slot_id: null,
        handled_at: null,
        handled_by: null,
        handled_by_system: false,
      })
      const ev = await leaveEvents(id, 'leave_request.submitted')
      expect(ev).toHaveLength(1)
      expect(ev[0]!.actor_role).toBe('customer')
      expect(ev[0]!.actor_user_id).toBe(ctx.customer.userId)
      expect(ev[0]!.detail).toMatchObject({ past_deadline: true, group_locked: false })
      // 帶 booking_id，預約明細頁的歷程會一起列出
      expect((await activityFor(bookingId)).map((a) => a.event)).toContain(
        'leave_request.submitted',
      )
      expect((await getBooking(bookingId)).status).toBe('confirmed')
    })

    it('P2 T15-3 團班 2／2、期限前（被團班門檻擋下的情況）：送出成功（group_locked）', async () => {
      const g = await slot(ctx.groupServiceId)
      const mine = await book(ctx.customer.client, {
        slotId: g,
        customerId: ctx.customer.userId,
        purchaseId: p.custGroup,
      })
      await book(admin, { slotId: g, customerId: third.userId, purchaseId: p.thirdGroup })
      expect((await getSlot(g)).formed_at).not.toBeNull()

      const id = await submit(mine.bookingId)
      expect((await getLeave(id)).status).toBe('pending')
      expect((await leaveEvents(id, 'leave_request.submitted'))[0]!.detail).toMatchObject({
        past_deadline: false,
        group_locked: true,
      })
    })

    it('P2 T15-4 未填原因或只有空白（空字串、半形空白、全形空白）：REASON_REQUIRED，沒有建立申請', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true })
      for (const reason of ['', '   ', '　　']) {
        const { error } = await ctx.customer.client.rpc('submit_leave_request', {
          p_booking_id: bookingId,
          p_reason: reason,
        })
        expect(error?.message, JSON.stringify(reason)).toContain('REASON_REQUIRED')
      }
      expect(await leavesOfBooking(bookingId)).toEqual([])
    })

    it('P2 T15-5 已有審核中：LEAVE_ALREADY_PENDING', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true })
      await submit(bookingId)
      const { error } = await ctx.customer.client.rpc('submit_leave_request', {
        p_booking_id: bookingId,
        p_reason: '再送一次',
      })
      expect(error?.message).toContain('LEAVE_ALREADY_PENDING')
      expect(await leavesOfBooking(bookingId)).toHaveLength(1)
    })

    it('P2 T15-6 撤回 → 已撤回（處理人＝學員）、歷程 withdrawn；撤回後再送 → 成功', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true })
      const first = await submit(bookingId)
      const { data, error } = await ctx.customer.client.rpc('withdraw_leave_request', {
        p_request_id: first,
      })
      expect(error).toBeNull()
      expect((data as unknown as { status: string }).status).toBe('withdrawn')
      const lr = await getLeave(first)
      expect(lr.handled_by).toBe(ctx.customer.userId)
      expect(lr.handled_at).not.toBeNull()
      expect(await leaveEvents(first, 'leave_request.withdrawn')).toHaveLength(1)

      const second = await submit(bookingId, '改一下原因再送')
      expect(second).not.toBe(first)
      expect((await getLeave(second)).status).toBe('pending')
    })

    it('P2 T15-7 被不同意後再送：LEAVE_ALREADY_REJECTED', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true })
      const id = await submit(bookingId)
      const { error: rErr } = await ctx.owner.client.rpc('resolve_leave_request', {
        p_request_id: id,
        p_decision: 'reject',
        p_note: '這週人手不足',
      })
      expect(rErr).toBeNull()
      const { error } = await ctx.customer.client.rpc('submit_leave_request', {
        p_booking_id: bookingId,
        p_reason: '拜託',
      })
      expect(error?.message).toContain('LEAVE_ALREADY_REJECTED')
    })

    it('P2 T15-8 附的時段：不同服務／已滿／已過去／原時段／已關閉 → 都是 LEAVE_SLOT_INVALID，沒有建立申請', async () => {
      const { slotId: original, bookingId } = await bookSolo({ pastDeadline: true })
      const otherService = await slot(ctx.otherServiceId)
      const full = await slot(ctx.soloServiceId)
      await book(admin, {
        slotId: full,
        customerId: ctx.otherCustomer.userId,
        purchaseId: p.otherSolo,
      })
      const past = await makeSlot(ctx, {
        memberId: ctx.owner.memberId,
        serviceId: ctx.soloServiceId,
        startOffsetMin: uniqueOffset(-30 * 24 * 60),
      })
      const closed = await slot(ctx.soloServiceId)
      expect((await ctx.owner.client.rpc('close_slot', { p_slot_id: closed })).error).toBeNull()

      const results: Record<string, string | null> = {}
      for (const [name, target] of [
        ['不同服務', otherService],
        ['已滿', full],
        ['已過去', past],
        ['原時段', original],
        ['已關閉', closed],
      ] as const) {
        const { error } = await ctx.customer.client.rpc('submit_leave_request', {
          p_booking_id: bookingId,
          p_reason: '想改時間',
          p_requested_slot_id: target,
        })
        results[name] = error?.message ?? null
      }
      expect(results).toEqual({
        不同服務: expect.stringContaining('LEAVE_SLOT_INVALID'),
        已滿: expect.stringContaining('LEAVE_SLOT_INVALID'),
        已過去: expect.stringContaining('LEAVE_SLOT_INVALID'),
        原時段: expect.stringContaining('LEAVE_SLOT_INVALID'),
        已關閉: expect.stringContaining('LEAVE_SLOT_INVALID'),
      })
      expect(await leavesOfBooking(bookingId)).toEqual([])
    })
  })

  describe('教練處理（resolve_leave_request）', () => {
    it('P2 T15-9 同意退回（不填說明也可以）：預約已取消、類別請假、來源學員申請、原因＝申請原因、退回；申請「同意退回」', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true })
      const id = await submit(bookingId, '出差')
      const usedBefore = await usedCount(p.custSolo)

      const { data, error } = await ctx.owner.client.rpc('resolve_leave_request', {
        p_request_id: id,
        p_decision: 'approve_refund',
      })
      expect(error).toBeNull()
      expect(data).toMatchObject({
        status: 'approved_refund',
        handled_by: ctx.owner.userId,
        handle_note: null,
        handled_by_system: false,
      })

      expect(await getBooking(bookingId)).toMatchObject({
        status: 'cancelled',
        cancel_category: 'leave',
        leave_source: 'request',
        cancel_reason: '出差',
        class_disposition: 'refunded',
        cancel_actor_role: 'owner',
        cancelled_by: ctx.owner.userId,
      })
      expect(await usedCount(p.custSolo)).toBe(usedBefore - 1)
      const cancelled = (await activityFor(bookingId)).find((a) => a.event === 'booking.cancelled')!
      expect(cancelled.detail).toMatchObject({
        category: 'leave',
        leave_source: 'request',
        refund_result: 'returned',
        leave_request_id: id,
      })
      expect(await leaveEvents(id, 'leave_request.approved_refund')).toHaveLength(1)
    })

    it('P2 T15-10 同意改期：舊預約改期、新預約已確認且在學員附的時段；申請「同意改期」；歷程 via＝leave_request', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true })
      const wanted = await slot(ctx.soloServiceId)
      const id = await submit(bookingId, '想改下週', wanted)
      const usedBefore = await usedCount(p.custSolo)

      const { data, error } = await ctx.owner.client.rpc('resolve_leave_request', {
        p_request_id: id,
        p_decision: 'approve_reschedule',
        p_note: '好，幫你改',
      })
      expect(error).toBeNull()
      expect(data).toMatchObject({ status: 'approved_reschedule', handle_note: '好，幫你改' })

      const old = await getBooking(bookingId)
      expect(old).toMatchObject({
        status: 'cancelled',
        cancel_category: 'rescheduled',
        class_disposition: 'transferred',
        cancel_reason: '想改下週',
        cancel_actor_role: 'owner',
      })
      const { data: nb } = await admin
        .from('bookings')
        .select('id, status, slot_id')
        .eq('rescheduled_from_booking_id', bookingId)
        .single()
      expect(nb).toMatchObject({ status: 'confirmed', slot_id: wanted })
      expect(await usedCount(p.custSolo)).toBe(usedBefore)

      const into = (await activityFor(nb!.id)).find((a) => a.event === 'booking.rescheduled_in')!
      expect(into.detail.via).toBe('leave_request')
      const ev = await leaveEvents(id, 'leave_request.approved_reschedule')
      expect(ev).toHaveLength(1)
      expect(ev[0]!.detail.new_booking_id).toBe(nb!.id)
      // 申請已是「同意改期」，改期時不會被當成審核中而改成已失效
      expect((await getLeave(id)).status).toBe('approved_reschedule')
    })

    it('P2 T15-11 沒附時段卻同意改期：LEAVE_NO_SLOT，申請仍審核中', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true })
      const id = await submit(bookingId)
      const { error } = await ctx.owner.client.rpc('resolve_leave_request', {
        p_request_id: id,
        p_decision: 'approve_reschedule',
      })
      expect(error?.message).toContain('LEAVE_NO_SLOT')
      expect((await getLeave(id)).status).toBe('pending')
    })

    describe('P2 T15-12 同意改期時新時段已滿／已關閉／到期日不夠：回錯誤，整筆不變', () => {
      async function setup(purchaseId = p.custSolo) {
        const { bookingId } = await bookSolo({ pastDeadline: true, purchaseId })
        const wanted = await slot(ctx.soloServiceId)
        const id = await submit(bookingId, '想改時間', wanted)
        return { bookingId, wanted, id }
      }
      async function state(bookingId: string, id: string, purchaseId: string) {
        return {
          request: (await getLeave(id)).status,
          booking: (await getBooking(bookingId)).status,
          bookingActivity: (await activityFor(bookingId)).length,
          leaveActivity: (await activityForSubject('leave_request', id)).length,
          ledger: (await ledgerRows(purchaseId)).length,
          used: await usedCount(purchaseId),
        }
      }
      async function approve(id: string) {
        return (
          await ctx.owner.client.rpc('resolve_leave_request', {
            p_request_id: id,
            p_decision: 'approve_reschedule',
          })
        ).error?.message
      }

      it('新時段送出後被別人訂滿 → SLOT_UNAVAILABLE（或 SLOT_FULL）', async () => {
        const { bookingId, wanted, id } = await setup()
        await book(admin, {
          slotId: wanted,
          customerId: ctx.otherCustomer.userId,
          purchaseId: p.otherSolo,
        })
        const before = await state(bookingId, id, p.custSolo)
        expect(await approve(id)).toMatch(/SLOT_UNAVAILABLE|SLOT_FULL/)
        expect(await state(bookingId, id, p.custSolo)).toEqual(before)
        expect(before).toMatchObject({ request: 'pending', booking: 'confirmed' })
      })

      it('新時段送出後被關閉 → SLOT_UNAVAILABLE', async () => {
        const { bookingId, wanted, id } = await setup()
        expect((await ctx.owner.client.rpc('close_slot', { p_slot_id: wanted })).error).toBeNull()
        const before = await state(bookingId, id, p.custSolo)
        expect(await approve(id)).toContain('SLOT_UNAVAILABLE')
        expect(await state(bookingId, id, p.custSolo)).toEqual(before)
        expect(before).toMatchObject({ request: 'pending', booking: 'confirmed' })
      })

      it('購買的到期日早於新時段 → PURCHASE_EXPIRES_BEFORE_CLASS', async () => {
        const own = await makePurchase(ctx, {
          customerId: ctx.customer.userId,
          serviceId: ctx.soloServiceId,
          total: 5,
        })
        const { bookingId, wanted, id } = await setup(own)
        const wantedStart = new Date((await getSlot(wanted)).start_at)
        await setPurchaseExpiry(own, new Date(wantedStart.getTime() - 60_000))
        const before = await state(bookingId, id, own)
        expect(await approve(id)).toContain('PURCHASE_EXPIRES_BEFORE_CLASS')
        expect(await state(bookingId, id, own)).toEqual(before)
        expect(before).toMatchObject({ request: 'pending', booking: 'confirmed' })
      })
    })

    it('P2 T15-13 不同意（有填說明）→ 預約維持已確認、申請「不同意」；沒填或只有空白 → REASON_REQUIRED、仍審核中', async () => {
      const a = await bookSolo({ pastDeadline: true })
      const idA = await submit(a.bookingId)
      for (const note of [undefined, '', '   ', '　']) {
        const { error } = await ctx.owner.client.rpc('resolve_leave_request', {
          p_request_id: idA,
          p_decision: 'reject',
          ...(note === undefined ? {} : { p_note: note }),
        })
        expect(error?.message, JSON.stringify(note)).toContain('REASON_REQUIRED')
      }
      expect((await getLeave(idA)).status).toBe('pending')

      const { data, error } = await ctx.owner.client.rpc('resolve_leave_request', {
        p_request_id: idA,
        p_decision: 'reject',
        p_note: '這堂課無法改',
      })
      expect(error).toBeNull()
      expect(data).toMatchObject({ status: 'rejected', handle_note: '這堂課無法改' })
      expect((await getBooking(a.bookingId)).status).toBe('confirmed')
      expect(await leaveEvents(idA, 'leave_request.rejected')).toHaveLength(1)
    })

    it('P2 T15-14 助教處理別人時段的申請、學員自己呼叫處理、別的學員撤回：都是 FORBIDDEN，申請仍審核中', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true, memberId: ctx.owner.memberId })
      const id = await submit(bookingId)
      const results = {
        助教處理Owner時段: (
          await ctx.staffA.client.rpc('resolve_leave_request', {
            p_request_id: id,
            p_decision: 'approve_refund',
          })
        ).error?.message,
        學員自己處理: (
          await ctx.customer.client.rpc('resolve_leave_request', {
            p_request_id: id,
            p_decision: 'approve_refund',
          })
        ).error?.message,
        別的學員撤回: (
          await ctx.otherCustomer.client.rpc('withdraw_leave_request', { p_request_id: id })
        ).error?.message,
      }
      expect(results).toEqual({
        助教處理Owner時段: expect.stringContaining('FORBIDDEN'),
        學員自己處理: expect.stringContaining('FORBIDDEN'),
        別的學員撤回: expect.stringContaining('FORBIDDEN'),
      })
      expect((await getLeave(id)).status).toBe('pending')
      expect((await getBooking(bookingId)).status).toBe('confirmed')
    })

    it('P2 T15-15 助教同意改期到別的成員的時段：成功（權限看舊時段）', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true, memberId: ctx.staffA.memberId })
      const wanted = await slot(ctx.soloServiceId, ctx.owner.memberId)
      const id = await submit(bookingId, '想改時間', wanted)
      const { error } = await ctx.staffA.client.rpc('resolve_leave_request', {
        p_request_id: id,
        p_decision: 'approve_reschedule',
      })
      expect(error).toBeNull()
      expect((await getLeave(id)).status).toBe('approved_reschedule')
      expect((await getBooking(bookingId)).cancel_actor_role).toBe('staff')
      const { data: nb } = await admin
        .from('bookings')
        .select('slot_id, status')
        .eq('rescheduled_from_booking_id', bookingId)
        .single()
      expect(nb).toEqual({ slot_id: wanted, status: 'confirmed' })
    })

    it('P2 T15-16 已處理過的申請再處理、再撤回：INVALID_STATE', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true })
      const id = await submit(bookingId)
      const { error: first } = await ctx.owner.client.rpc('resolve_leave_request', {
        p_request_id: id,
        p_decision: 'reject',
        p_note: '不行',
      })
      expect(first).toBeNull()
      const again = await ctx.owner.client.rpc('resolve_leave_request', {
        p_request_id: id,
        p_decision: 'approve_refund',
      })
      const withdraw = await ctx.customer.client.rpc('withdraw_leave_request', {
        p_request_id: id,
      })
      expect([again.error?.message, withdraw.error?.message]).toEqual([
        expect.stringContaining('INVALID_STATE'),
        expect.stringContaining('INVALID_STATE'),
      ])
      expect((await getLeave(id)).status).toBe('rejected')
      expect((await getBooking(bookingId)).status).toBe('confirmed')
    })

    it('不認得的處理方式：INVALID_DECISION；不存在的申請：LEAVE_NOT_FOUND', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true })
      const id = await submit(bookingId)
      const { error: e1 } = await ctx.owner.client.rpc('resolve_leave_request', {
        p_request_id: id,
        p_decision: 'approve',
      })
      expect(e1?.message).toContain('INVALID_DECISION')
      const missing = '00000000-0000-4000-8000-000000000000'
      const { error: e2 } = await ctx.owner.client.rpc('resolve_leave_request', {
        p_request_id: missing,
        p_decision: 'reject',
        p_note: '不行',
      })
      const { error: e3 } = await ctx.customer.client.rpc('withdraw_leave_request', {
        p_request_id: missing,
      })
      expect([e2?.message, e3?.message]).toEqual([
        expect.stringContaining('LEAVE_NOT_FOUND'),
        expect.stringContaining('LEAVE_NOT_FOUND'),
      ])
      expect((await getLeave(id)).status).toBe('pending')
    })
  })

  describe('系統處理（排程呼叫的函式；不分租戶，呼叫前先做安全檢查）', () => {
    it('P2 T15-17 開課後 expire_leave_requests：改成不同意、系統處理、歷程 auto_rejected 一筆；重跑不重複', async ({
      skip,
    }) => {
      const { slotId, bookingId } = await bookSolo({
        pastDeadline: true,
        memberId: ctx.staffB.memberId,
      })
      const id = await submit(bookingId)
      await moveSlot(slotId, -10) // 已開課（助教 B 在本檔只有這一個時段落在現在附近）

      const foreign = await foreignLeaveExpiryCandidates(ctx)
      if (foreign.length > 0) {
        skip(`本檔以外有 ${foreign.length} 筆會被 expire_leave_requests 處理到的申請，不呼叫`)
      }
      const { data: first, error } = await admin.rpc('expire_leave_requests')
      expect(error).toBeNull()
      if (!(first ?? []).some((r) => r.request_id === id)) {
        console.warn('P2 T15-17：這次呼叫沒有回傳本檔的申請（可能已被正式庫的排程先處理）')
      }

      const lr = await getLeave(id)
      expect(lr).toMatchObject({ status: 'rejected', handled_by: null, handled_by_system: true })
      expect(lr.handled_at).not.toBeNull()
      const auto = await leaveEvents(id, 'leave_request.auto_rejected')
      expect(auto).toHaveLength(1)
      expect(auto[0]!.actor_role).toBe('system')

      const { data: second, error: e2 } = await admin.rpc('expire_leave_requests')
      expect(e2).toBeNull()
      expect((second ?? []).some((r) => r.request_id === id)).toBe(false)
      expect(await leaveEvents(id, 'leave_request.auto_rejected')).toHaveLength(1)
      expect((await getBooking(bookingId)).status).toBe('confirmed')

      // 開課後不能再送、也不能再處理
      const { error: again } = await ctx.customer.client.rpc('submit_leave_request', {
        p_booking_id: bookingId,
        p_reason: '再送',
      })
      expect(again?.message).toContain('SLOT_STARTED')
    })

    it('P2 T15-18 leave_requests_due_reminder：進入提醒時間內且較早送出的 → 回傳一次、寫 reminded；再呼叫不回傳；提醒時間內才送出的不回傳', async ({
      skip,
    }) => {
      const lead = await platformSettingInt('reminder_lead_hours')
      // 團班（兩人 → 已成班，不會被自動取消），開課時間在「提醒提前量 − 30 分鐘」之後；放在助教 A
      const startOffset = lead * 60 - 30
      if (startOffset < 5) skip(`提醒提前量 ${lead} 小時太短，無法安排時段`)
      const g = await makeSlot(ctx, {
        memberId: ctx.staffA.memberId,
        serviceId: ctx.groupServiceId,
        startOffsetMin: startOffset,
      })
      const early = await book(ctx.customer.client, {
        slotId: g,
        customerId: ctx.customer.userId,
        purchaseId: p.custGroup,
      })
      const late = await book(ctx.otherCustomer.client, {
        slotId: g,
        customerId: ctx.otherCustomer.userId,
        purchaseId: p.otherGroup,
      })
      // 預約上存的期限＝開課 − 24 小時，早就過了，兩位都可以送
      const earlyId = await submit(early.bookingId, '較早送出')
      const lateId = await submit(
        late.bookingId,
        '提醒時間內才送出',
        undefined,
        ctx.otherCustomer.client,
      )

      // 把較早那一筆的送出時間改到「開課 − 提醒提前量」之前（service role 直接改）
      const start = new Date((await getSlot(g)).start_at).getTime()
      const { error: upErr } = await admin
        .from('leave_requests')
        .update({ created_at: new Date(start - lead * HOUR_MS - 10 * 60_000).toISOString() })
        .eq('id', earlyId)
      expect(upErr).toBeNull()

      const foreign = await foreignLeaveReminderCandidates(ctx, lead)
      if (foreign.length > 0) {
        skip(
          `本檔以外有 ${foreign.length} 筆可能被 leave_requests_due_reminder 處理到的申請，不呼叫`,
        )
      }
      const { data: first, error } = await admin.rpc('leave_requests_due_reminder')
      expect(error).toBeNull()
      const firstIds = (first ?? []).map((r) => r.request_id)
      if (!firstIds.includes(earlyId)) {
        console.warn('P2 T15-18：這次呼叫沒有回傳較早的申請（可能已被正式庫的排程先處理）')
      }
      expect(firstIds).not.toContain(lateId)

      const { data: second, error: e2 } = await admin.rpc('leave_requests_due_reminder')
      expect(e2).toBeNull()
      const secondIds = (second ?? []).map((r) => r.request_id)
      expect(secondIds).not.toContain(earlyId)
      expect(secondIds).not.toContain(lateId)

      expect(await leaveEvents(earlyId, 'leave_request.reminded')).toHaveLength(1)
      expect(await leaveEvents(lateId, 'leave_request.reminded')).toHaveLength(0)
      expect((await getLeave(earlyId)).status).toBe('pending')
    })
  })

  describe('P2 T15-19 失效：審核中時預約被動到，申請變已失效（系統處理、歷程 voided 帶 cause）', () => {
    async function expectVoided(id: string, cause: string) {
      const lr = await getLeave(id)
      expect(lr).toMatchObject({ status: 'void', handled_by: null, handled_by_system: true })
      const ev = await leaveEvents(id, 'leave_request.voided')
      expect(ev).toHaveLength(1)
      expect(ev[0]!.actor_role).toBe('system')
      expect(ev[0]!.detail.cause).toBe(cause)
    }

    it('教練取消 → booking_cancelled', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true })
      const id = await submit(bookingId)
      expect(
        (
          await ctx.owner.client.rpc('cancel_booking', {
            p_booking_id: bookingId,
            p_reason: '教練取消',
          })
        ).error,
      ).toBeNull()
      await expectVoided(id, 'booking_cancelled')
    })

    it('關閉時段 → booking_cancelled', async () => {
      const { slotId, bookingId } = await bookSolo({ pastDeadline: true })
      const id = await submit(bookingId)
      expect(
        (await ctx.owner.client.rpc('close_slot', { p_slot_id: slotId, p_reason: '場地維修' }))
          .error,
      ).toBeNull()
      await expectVoided(id, 'booking_cancelled')
    })

    it('教練代改期 → booking_rescheduled', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true })
      const id = await submit(bookingId)
      const target = await slot(ctx.soloServiceId)
      expect(
        (
          await ctx.owner.client.rpc('reschedule_booking', {
            p_old_booking_id: bookingId,
            p_new_slot_id: target,
            p_reason: '教練幫忙改',
          })
        ).error,
      ).toBeNull()
      await expectVoided(id, 'booking_rescheduled')
    })

    it('Owner 登記學員臨時取消 → booking_cancelled', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true })
      const id = await submit(bookingId)
      expect(
        (
          await ctx.owner.client.rpc('late_cancel_booking', {
            p_booking_id: bookingId,
            p_reason: '學員當天說不來',
          })
        ).error,
      ).toBeNull()
      await expectVoided(id, 'booking_cancelled')
    })

    it('學員簽到 → checked_in', async () => {
      // 20 分鐘後開課（開課前 30 分鐘起可簽到），放在 Owner（Owner 在本檔只有這一個時段落在現在附近）
      const s = await makeSlot(ctx, {
        memberId: ctx.owner.memberId,
        serviceId: ctx.soloServiceId,
        startOffsetMin: 20,
      })
      const { bookingId } = await book(ctx.customer.client, {
        slotId: s,
        customerId: ctx.customer.userId,
        purchaseId: p.custSolo,
      })
      const id = await submit(bookingId) // 預約上存的期限＝開課 − 24 小時，已過
      expect(
        (await ctx.customer.client.rpc('checkin_booking', { p_booking_id: bookingId })).error,
      ).toBeNull()
      expect((await getBooking(bookingId)).status).toBe('completed')
      await expectVoided(id, 'checked_in')
    })
  })

  describe('存取規則（真實登入身分）', () => {
    let onStaffA: string // customer 在助教 A 時段的申請
    let onOwner: string // otherCustomer 在 Owner 時段的申請

    beforeAll(async () => {
      const a = await bookSolo({ pastDeadline: true, memberId: ctx.staffA.memberId })
      onStaffA = await submit(a.bookingId)
      const b = await bookSolo({ pastDeadline: true, who: 'otherCustomer' })
      onOwner = await submit(b.bookingId, '家裡有事', undefined, ctx.otherCustomer.client)
    }, 60_000)

    async function visible(client: DbClient) {
      const { data, error } = await client
        .from('leave_requests')
        .select('id')
        .in('id', [onStaffA, onOwner])
      expect(error).toBeNull()
      const ids = (data ?? []).map((r) => r.id)
      return { 學員在助教A時段: ids.includes(onStaffA), 別的學員在Owner時段: ids.includes(onOwner) }
    }

    it('P2 T15-20 讀取範圍：學員只看得到自己的；助教只看得到自己時段的；Owner 全部；別的租戶看不到', async () => {
      expect({
        學員: await visible(ctx.customer.client),
        別的學員: await visible(ctx.otherCustomer.client),
        助教A: await visible(ctx.staffA.client),
        Owner: await visible(ctx.owner.client),
        別的租戶Owner: await visible(otherTenantOwner),
      }).toEqual({
        學員: { 學員在助教A時段: true, 別的學員在Owner時段: false },
        別的學員: { 學員在助教A時段: false, 別的學員在Owner時段: true },
        助教A: { 學員在助教A時段: true, 別的學員在Owner時段: false },
        Owner: { 學員在助教A時段: true, 別的學員在Owner時段: true },
        別的租戶Owner: { 學員在助教A時段: false, 別的學員在Owner時段: false },
      })
    })

    it('P2 T15-21 直接 insert／update／delete leave_requests：學員、Owner 都被擋（錯誤或 0 列），資料不變', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true })
      const before = await getLeave(onStaffA)
      const blocked = (r: { data: unknown; error: unknown }) =>
        r.error !== null || (Array.isArray(r.data) && r.data.length === 0)

      const outcomes: Record<string, boolean> = {}
      for (const [who, client] of [
        ['學員', ctx.customer.client],
        ['Owner', ctx.owner.client],
      ] as const) {
        outcomes[`${who} insert`] = blocked(
          await client
            .from('leave_requests')
            .insert({
              tenant_id: ctx.tenantId,
              booking_id: bookingId,
              customer_id: ctx.customer.userId,
              reason: '直接寫表',
            })
            .select(),
        )
        outcomes[`${who} update 成同意退回`] = blocked(
          await client
            .from('leave_requests')
            .update({ status: 'approved_refund', handled_at: new Date().toISOString() })
            .eq('id', onStaffA)
            .select(),
        )
        outcomes[`${who} delete`] = blocked(
          await client.from('leave_requests').delete().eq('id', onStaffA).select(),
        )
      }
      expect(Object.entries(outcomes).filter(([, ok]) => !ok)).toEqual([])
      expect(await getLeave(onStaffA)).toEqual(before)
      expect(await leavesOfBooking(bookingId)).toEqual([])
    })
  })

  describe('併發（兩個連線同時送，本機模擬庫測不到）', () => {
    it('同一筆預約同時送兩次請假申請：只有一筆審核中，另一次 LEAVE_ALREADY_PENDING', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true })
      const call = () =>
        ctx.customer.client.rpc('submit_leave_request', {
          p_booking_id: bookingId,
          p_reason: '同時送',
        })
      const [a, b] = await Promise.all([call(), call()])
      const failed = [a, b].filter((r) => r.error !== null)
      expect(failed).toHaveLength(1)
      expect(failed[0]!.error!.message).toContain('LEAVE_ALREADY_PENDING')
      expect((await leavesOfBooking(bookingId)).filter((r) => r.status === 'pending')).toHaveLength(
        1,
      )
    })

    it('Owner 不同意與學員撤回同時送：只有一個成功，另一個 INVALID_STATE；最後狀態與勝出的一方一致', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true })
      const id = await submit(bookingId)
      const [reject, withdraw] = await Promise.all([
        ctx.owner.client.rpc('resolve_leave_request', {
          p_request_id: id,
          p_decision: 'reject',
          p_note: '不行',
        }),
        ctx.customer.client.rpc('withdraw_leave_request', { p_request_id: id }),
      ])
      expect([reject.error, withdraw.error].filter((e) => e === null)).toHaveLength(1)
      const final = (await getLeave(id)).status
      if (reject.error === null) {
        expect(withdraw.error?.message).toContain('INVALID_STATE')
        expect(final).toBe('rejected')
      } else {
        expect(reject.error.message).toContain('INVALID_STATE')
        expect(final).toBe('withdrawn')
      }
      expect((await getBooking(bookingId)).status).toBe('confirmed')
    })

    it('Owner 同意退回與學員撤回同時送：只有一個成功；同意退回勝出時預約已取消並退回，撤回勝出時預約不變', async () => {
      const { bookingId } = await bookSolo({ pastDeadline: true })
      const id = await submit(bookingId)
      const usedBefore = await usedCount(p.custSolo)
      const [refund, withdraw] = await Promise.all([
        ctx.owner.client.rpc('resolve_leave_request', {
          p_request_id: id,
          p_decision: 'approve_refund',
        }),
        ctx.customer.client.rpc('withdraw_leave_request', { p_request_id: id }),
      ])
      expect([refund.error, withdraw.error].filter((e) => e === null)).toHaveLength(1)
      const b = await getBooking(bookingId)
      if (refund.error === null) {
        expect((await getLeave(id)).status).toBe('approved_refund')
        expect(b.status).toBe('cancelled')
        expect(await usedCount(p.custSolo)).toBe(usedBefore - 1)
      } else {
        expect(refund.error.message).toContain('INVALID_STATE')
        expect((await getLeave(id)).status).toBe('withdrawn')
        expect(b.status).toBe('confirmed')
        expect(await usedCount(p.custSolo)).toBe(usedBefore)
      }
    })
  })

  // 放在最後：前面所有案例跑完後檢查
  it('不變式：本檔租戶內每一筆購買的已用堂數＝−明細加總', async () => {
    expect(await purchaseInvariantViolations(ctx)).toEqual([])
  })
})
