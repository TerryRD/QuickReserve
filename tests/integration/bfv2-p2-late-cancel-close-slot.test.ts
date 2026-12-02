// @vitest-environment node
// 預約流程改版 v2 第 2 階段・任務 14：學員臨時取消（教練代登）與關閉時段（P2 T14-1 ～ T14-11，另加併發）
// 對應 supabase/migrations/20261203100200_bfv2_p2_booking_functions.sql
//   （late_cancel_booking、close_slot、book_with_purchase／reschedule_booking 的 LATE_CANCEL_NO_REBOOK、
//    slot_taken_count（20261126110000）、public_bookable_slots）
//
// ★ 會寫入資料：連的是 .env.local 指向的共用正式庫，只建立與清掉自己的租戶（setupBfv2／teardownBfv2）。
// ★ 要等第 2 階段 SQL（20261203100000～20261203100300）執行後才能跑；之前跑會全紅。
// ★ 不可與其他整合測試或 e2e 同時跑（Supabase 登入有頻率上限；有併發案例）。
// 登入身分：owner、staffA、customer、platformAdmin（otherCustomer、third 不登入，由 service role 代為預約）。
//
// 時間的做法：「已過取消期限、尚未開課」＝時段在一週後、只把預約上存的取消期限改到 1 小時前
//   （late_cancel_booking 讀預約上的期限），避免碰到正式庫排程。
//   「開課後」「已有人簽到」才把時段放到現在附近，每位成員最多一個，不會互相重疊。
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  activityFor,
  activityForSubject,
  admin,
  book,
  getBooking,
  getSlot,
  ledgerRows,
  makeExtraCustomer,
  makePurchase,
  makeSlot,
  moveSlot,
  purchaseInvariantViolations,
  setBookingDeadline,
  setupBfv2,
  teardownBfv2,
  uniqueOffset,
  usedCount,
  type Bfv2Ctx,
} from './helpers/bfv2-fixture'

const WEEK_MIN = 7 * 24 * 60
const HOUR_MS = 3600_000

let ctx: Bfv2Ctx
let third: { userId: string }
const p = {} as Record<'custSolo' | 'otherSolo' | 'custGroup' | 'otherGroup' | 'thirdGroup', string>

function slot(serviceId: string, memberId = ctx.owner.memberId) {
  return makeSlot(ctx, { memberId, serviceId, startOffsetMin: uniqueOffset(WEEK_MIN) })
}

async function bookSolo(memberId = ctx.owner.memberId) {
  const slotId = await slot(ctx.soloServiceId, memberId)
  const { bookingId } = await book(ctx.customer.client, {
    slotId,
    customerId: ctx.customer.userId,
    purchaseId: p.custSolo,
  })
  return { slotId, bookingId }
}

/** 已確認、取消期限已過（預約上存的期限改到 1 小時前）、尚未開課 */
async function bookSoloInLateWindow(memberId = ctx.owner.memberId) {
  const r = await bookSolo(memberId)
  await setBookingDeadline(r.bookingId, new Date(Date.now() - HOUR_MS))
  return r
}

async function takenCount(slotId: string) {
  const { data, error } = await ctx.customer.client.rpc('slot_taken_count', { p_slot_id: slotId })
  if (error) throw new Error(`slot_taken_count: ${error.message}`)
  return data
}

async function bookableIds(serviceId: string) {
  const now = Date.now()
  const { data, error } = await ctx.customer.client.rpc('public_bookable_slots', {
    p_tenant_id: ctx.tenantId,
    p_service_id: serviceId,
    p_from: new Date(now).toISOString(),
    p_to: new Date(now + 60 * 24 * HOUR_MS).toISOString(),
  })
  if (error) throw new Error(`public_bookable_slots: ${error.message}`)
  return data.map((r) => r.id)
}

async function slotClosedEvents(slotId: string) {
  return (await activityForSubject('slot', slotId)).filter((a) => a.event === 'slot.closed')
}

describe('bfv2 P2：學員臨時取消與關閉時段', () => {
  beforeAll(async () => {
    ctx = await setupBfv2('p2late', ['owner', 'staffA', 'customer', 'platformAdmin'])
    third = await makeExtraCustomer(ctx, 'third')
    p.custSolo = await makePurchase(ctx, {
      customerId: ctx.customer.userId,
      serviceId: ctx.soloServiceId,
      total: 40,
    })
    p.otherSolo = await makePurchase(ctx, {
      customerId: ctx.otherCustomer.userId,
      serviceId: ctx.soloServiceId,
      total: 10,
    })
    p.custGroup = await makePurchase(ctx, {
      customerId: ctx.customer.userId,
      serviceId: ctx.groupServiceId,
      total: 20,
    })
    p.otherGroup = await makePurchase(ctx, {
      customerId: ctx.otherCustomer.userId,
      serviceId: ctx.groupServiceId,
      total: 10,
    })
    p.thirdGroup = await makePurchase(ctx, {
      customerId: third.userId,
      serviceId: ctx.groupServiceId,
      total: 10,
    })
  }, 180_000)

  afterAll(async () => {
    await teardownBfv2(ctx)
  }, 120_000)

  describe('學員臨時取消（late_cancel_booking）', () => {
    it('P2 T14-1 Owner 在取消期限後、開課前登記：已取消、類別學員臨時取消、不退回、已用堂數不變、沒有新明細、歷程一筆', async () => {
      const { bookingId } = await bookSoloInLateWindow()
      const usedBefore = await usedCount(p.custSolo)
      const ledgerBefore = await ledgerRows(p.custSolo)

      const { data, error } = await ctx.owner.client.rpc('late_cancel_booking', {
        p_booking_id: bookingId,
        p_reason: '  學員當天說不來  ',
      })
      expect(error).toBeNull()
      expect((data as unknown as { status: string }).status).toBe('cancelled')

      expect(await getBooking(bookingId)).toMatchObject({
        status: 'cancelled',
        cancel_category: 'late_cancel',
        class_disposition: 'forfeited',
        cancel_actor_role: 'owner',
        cancelled_by: ctx.owner.userId,
        cancel_reason: '學員當天說不來',
      })
      expect(await usedCount(p.custSolo)).toBe(usedBefore)
      expect(await ledgerRows(p.custSolo)).toEqual(ledgerBefore)

      const cancelled = (await activityFor(bookingId)).filter(
        (a) => a.event === 'booking.cancelled',
      )
      expect(cancelled).toHaveLength(1)
      expect(cancelled[0]!.actor_role).toBe('owner')
      expect(cancelled[0]!.detail).toMatchObject({
        category: 'late_cancel',
        disposition: 'forfeited',
        class_returned: false,
      })
    })

    it('P2 T14-2 取消期限之前 → NOT_IN_LATE_WINDOW；開課後 → NOT_IN_LATE_WINDOW；預約不變', async () => {
      const early = await bookSolo()
      const { error: e1 } = await ctx.owner.client.rpc('late_cancel_booking', {
        p_booking_id: early.bookingId,
        p_reason: '學員說不來',
      })
      expect(e1?.message).toContain('NOT_IN_LATE_WINDOW')
      expect((await getBooking(early.bookingId)).status).toBe('confirmed')

      const started = await bookSolo(ctx.owner.memberId)
      await moveSlot(started.slotId, -10) // Owner 在本檔只有這一個時段落在現在附近
      const { error: e2 } = await ctx.owner.client.rpc('late_cancel_booking', {
        p_booking_id: started.bookingId,
        p_reason: '學員說不來',
      })
      expect(e2?.message).toContain('NOT_IN_LATE_WINDOW')
      expect((await getBooking(started.bookingId)).status).toBe('confirmed')
    })

    it('P2 T14-3 助教（自己的時段）、平台管理員、學員：FORBIDDEN，預約不變', async () => {
      const { bookingId } = await bookSoloInLateWindow(ctx.staffA.memberId)
      const call = (c: typeof ctx.owner.client) =>
        c.rpc('late_cancel_booking', { p_booking_id: bookingId, p_reason: '學員說不來' })
      const results = {
        助教: (await call(ctx.staffA.client)).error?.message ?? null,
        平台管理員: (await call(ctx.platformAdmin.client)).error?.message ?? null,
        學員本人: (await call(ctx.customer.client)).error?.message ?? null,
      }
      expect(results).toEqual({
        助教: expect.stringContaining('FORBIDDEN'),
        平台管理員: expect.stringContaining('FORBIDDEN'),
        學員本人: expect.stringContaining('FORBIDDEN'),
      })
      expect((await getBooking(bookingId)).status).toBe('confirmed')
    })

    it('P2 T14-4 未填原因（空字串、空白、全形空白、換行）：REASON_REQUIRED，預約不變、沒有歷程', async () => {
      const { bookingId } = await bookSoloInLateWindow()
      const activityBefore = await activityFor(bookingId)
      for (const reason of ['', '   ', '　', '\n\t']) {
        const { error } = await ctx.owner.client.rpc('late_cancel_booking', {
          p_booking_id: bookingId,
          p_reason: reason,
        })
        expect(error?.message, JSON.stringify(reason)).toContain('REASON_REQUIRED')
      }
      expect((await getBooking(bookingId)).status).toBe('confirmed')
      expect(await activityFor(bookingId)).toEqual(activityBefore)
    })

    it('P2 T14-5 一對一被記臨時取消後：時段仍額滿（booked）、public_bookable_slots 不回傳、slot_taken_count＝1；別的學員訂不到', async () => {
      const { slotId, bookingId } = await bookSoloInLateWindow()
      const { error } = await ctx.owner.client.rpc('late_cancel_booking', {
        p_booking_id: bookingId,
        p_reason: '學員說不來',
      })
      expect(error).toBeNull()
      expect((await getSlot(slotId)).status).toBe('booked')
      expect(await bookableIds(ctx.soloServiceId)).not.toContain(slotId)
      expect(await takenCount(slotId)).toBe(1)

      const { error: other } = await admin.rpc('book_with_purchase', {
        p_slot_id: slotId,
        p_customer_id: ctx.otherCustomer.userId,
        p_purchase_id: p.otherSolo,
      })
      expect(other?.message ?? '').toMatch(/SLOT_UNAVAILABLE|SLOT_FULL/)
    })

    it('P2 T14-6 團班被記後：佔用的名額不釋出、別的學員可訂剩餘名額；同一學員再訂 → LATE_CANCEL_NO_REBOOK；改期進來也被擋', async () => {
      const g = await slot(ctx.groupServiceId)
      const mine = await book(ctx.customer.client, {
        slotId: g,
        customerId: ctx.customer.userId,
        purchaseId: p.custGroup,
      })
      await book(admin, {
        slotId: g,
        customerId: ctx.otherCustomer.userId,
        purchaseId: p.otherGroup,
      })
      await setBookingDeadline(mine.bookingId, new Date(Date.now() - HOUR_MS))
      const { error } = await ctx.owner.client.rpc('late_cancel_booking', {
        p_booking_id: mine.bookingId,
        p_reason: '學員說不來',
      })
      expect(error).toBeNull()
      expect(await takenCount(g)).toBe(2)
      expect((await getSlot(g)).status).toBe('pending')

      // 同一學員再訂（一般預約）
      const { error: rebook } = await ctx.customer.client.rpc('book_with_purchase', {
        p_slot_id: g,
        p_customer_id: ctx.customer.userId,
        p_purchase_id: p.custGroup,
      })
      expect(rebook?.message).toContain('LATE_CANCEL_NO_REBOOK')

      // 同一學員從另一個團班時段改期進來
      const h = await slot(ctx.groupServiceId)
      const other = await book(ctx.customer.client, {
        slotId: h,
        customerId: ctx.customer.userId,
        purchaseId: p.custGroup,
      })
      const { error: resched } = await ctx.customer.client.rpc('reschedule_booking', {
        p_old_booking_id: other.bookingId,
        p_new_slot_id: g,
      })
      expect(resched?.message).toContain('LATE_CANCEL_NO_REBOOK')
      expect((await getBooking(other.bookingId)).status).toBe('confirmed')

      // 別的學員訂剩下的一個名額 → 成功、時段額滿（含臨時取消佔用的一個）
      const r = await book(admin, { slotId: g, customerId: third.userId, purchaseId: p.thirdGroup })
      expect(r.bookingStatus).toBe('confirmed')
      expect(await takenCount(g)).toBe(3)
      expect((await getSlot(g)).status).toBe('booked')
    })

    it('P2 T14-7 第 1 階段過渡紀錄（學員取消＋不退回，以 service role 造資料）不佔名額：slot_taken_count＝0、同一學員可以再訂', async () => {
      const s = await slot(ctx.soloServiceId)
      const { error: insErr } = await admin.from('bookings').insert({
        tenant_id: ctx.tenantId,
        slot_id: s,
        customer_id: ctx.customer.userId,
        service_id: ctx.soloServiceId,
        purchase_id: p.custSolo,
        status: 'cancelled',
        cancelled_at: new Date().toISOString(),
        cancel_category: 'customer',
        cancel_actor_role: 'customer',
        class_disposition: 'forfeited',
        cancel_reason: '第 1 階段過渡期的逾期取消',
      })
      expect(insErr).toBeNull()
      expect(await takenCount(s)).toBe(0)
      expect(await bookableIds(ctx.soloServiceId)).toContain(s)

      const r = await book(ctx.customer.client, {
        slotId: s,
        customerId: ctx.customer.userId,
        purchaseId: p.custSolo,
      })
      expect(r.bookingStatus).toBe('confirmed')
      expect(await takenCount(s)).toBe(1)
    })
  })

  describe('關閉時段（close_slot）', () => {
    it('P2 T14-8 兩筆已確認：兩筆都教練取消、退回、同一原因；時段關閉；歷程 slot.closed（cause: coach、2 筆）', async () => {
      const g = await slot(ctx.groupServiceId)
      const a = await book(ctx.customer.client, {
        slotId: g,
        customerId: ctx.customer.userId,
        purchaseId: p.custGroup,
      })
      const b = await book(admin, {
        slotId: g,
        customerId: ctx.otherCustomer.userId,
        purchaseId: p.otherGroup,
      })
      const usedBefore = { a: await usedCount(p.custGroup), b: await usedCount(p.otherGroup) }

      const { data, error } = await ctx.owner.client.rpc('close_slot', {
        p_slot_id: g,
        p_reason: '場地維修',
      })
      expect(error).toBeNull()
      expect((data ?? []).map((r) => r.cancelled_booking_id).sort()).toEqual(
        [a.bookingId, b.bookingId].sort(),
      )

      for (const id of [a.bookingId, b.bookingId]) {
        expect(await getBooking(id)).toMatchObject({
          status: 'cancelled',
          cancel_category: 'coach_cancelled',
          class_disposition: 'refunded',
          cancel_reason: '場地維修',
          cancel_actor_role: 'owner',
        })
        const ev = (await activityFor(id)).find((x) => x.event === 'booking.cancelled')!
        expect(ev.detail).toMatchObject({ via: 'slot_closed', refund_result: 'returned' })
      }
      expect(await usedCount(p.custGroup)).toBe(usedBefore.a - 1)
      expect(await usedCount(p.otherGroup)).toBe(usedBefore.b - 1)

      expect((await getSlot(g)).status).toBe('cancelled')
      const closed = await slotClosedEvents(g)
      expect(closed).toHaveLength(1)
      expect(closed[0]!.actor_role).toBe('owner')
      expect(closed[0]!.reason).toBe('場地維修')
      expect(closed[0]!.detail).toMatchObject({ cause: 'coach', cancelled_bookings: 2 })
    })

    it('P2 T14-9 有預約卻未填原因：REASON_REQUIRED、全部不變；沒有預約的時段不填原因可以關', async () => {
      const { slotId, bookingId } = await bookSolo()
      const { error } = await ctx.owner.client.rpc('close_slot', { p_slot_id: slotId })
      expect(error?.message).toContain('REASON_REQUIRED')
      expect((await getBooking(bookingId)).status).toBe('confirmed')
      expect((await getSlot(slotId)).status).toBe('booked')
      expect(await slotClosedEvents(slotId)).toHaveLength(0)

      const empty = await slot(ctx.soloServiceId)
      const { data, error: e2 } = await ctx.owner.client.rpc('close_slot', { p_slot_id: empty })
      expect(e2).toBeNull()
      expect(data).toEqual([])
      expect((await getSlot(empty)).status).toBe('cancelled')
      expect((await slotClosedEvents(empty))[0]!.detail).toMatchObject({
        cause: 'coach',
        cancelled_bookings: 0,
      })
    })

    it('P2 T14-10 助教關別人的時段：FORBIDDEN、時段不變；關自己的時段：成功', async () => {
      const ownerSlot = await slot(ctx.soloServiceId, ctx.owner.memberId)
      const { error } = await ctx.staffA.client.rpc('close_slot', {
        p_slot_id: ownerSlot,
        p_reason: '試試看',
      })
      expect(error?.message).toContain('FORBIDDEN')
      expect((await getSlot(ownerSlot)).status).toBe('available')

      const own = await slot(ctx.soloServiceId, ctx.staffA.memberId)
      const { error: e2 } = await ctx.staffA.client.rpc('close_slot', {
        p_slot_id: own,
        p_reason: '助教請假',
      })
      expect(e2).toBeNull()
      expect((await getSlot(own)).status).toBe('cancelled')
      expect((await slotClosedEvents(own))[0]!.actor_role).toBe('staff')
    })

    it('P2 T14-11 開課後 → SLOT_STARTED；已關閉 → SLOT_ALREADY_CLOSED；已有人簽到 → SLOT_HAS_ATTENDANCE', async () => {
      // 開課後：放在助教 B 的時段（本檔助教 B 只有這一個時段）
      const started = await slot(ctx.soloServiceId, ctx.staffB.memberId)
      const sb = await book(ctx.customer.client, {
        slotId: started,
        customerId: ctx.customer.userId,
        purchaseId: p.custSolo,
      })
      await moveSlot(started, -10)
      const { error: e1 } = await ctx.owner.client.rpc('close_slot', {
        p_slot_id: started,
        p_reason: '補關',
      })
      expect(e1?.message).toContain('SLOT_STARTED')
      expect((await getBooking(sb.bookingId)).status).toBe('confirmed')

      // 已關閉
      const closed = await slot(ctx.soloServiceId)
      expect((await ctx.owner.client.rpc('close_slot', { p_slot_id: closed })).error).toBeNull()
      const { error: e2 } = await ctx.owner.client.rpc('close_slot', {
        p_slot_id: closed,
        p_reason: '再關一次',
      })
      expect(e2?.message).toContain('SLOT_ALREADY_CLOSED')

      // 已有人簽到：時段 20 分鐘後開課（開課前 30 分鐘起可簽到），放在助教 A 的時段
      const soon = await slot(ctx.soloServiceId, ctx.staffA.memberId)
      const sbook = await book(ctx.customer.client, {
        slotId: soon,
        customerId: ctx.customer.userId,
        purchaseId: p.custSolo,
      })
      await moveSlot(soon, 20)
      const { error: ciErr } = await ctx.customer.client.rpc('checkin_booking', {
        p_booking_id: sbook.bookingId,
      })
      expect(ciErr).toBeNull()
      const { error: e3 } = await ctx.owner.client.rpc('close_slot', {
        p_slot_id: soon,
        p_reason: '臨時不開',
      })
      expect(e3?.message).toContain('SLOT_HAS_ATTENDANCE')
      expect((await getBooking(sbook.bookingId)).status).toBe('completed')
      expect((await getSlot(soon)).status).not.toBe('cancelled')
    })
  })

  describe('併發（兩個連線同時送，本機模擬庫測不到）', () => {
    it('Owner 關閉時段與學員預約同一時段同時送：不論誰先，最後時段已關閉、沒有有效預約、堂數與明細一致', async () => {
      const g = await slot(ctx.groupServiceId)
      const usedBefore = await usedCount(p.custGroup)
      const [closeRes, bookRes] = await Promise.all([
        ctx.owner.client.rpc('close_slot', { p_slot_id: g, p_reason: '臨時不開' }),
        ctx.customer.client.rpc('book_with_purchase', {
          p_slot_id: g,
          p_customer_id: ctx.customer.userId,
          p_purchase_id: p.custGroup,
        }),
      ])
      expect(closeRes.error).toBeNull()
      if (bookRes.error) {
        // 關閉在先：預約被擋
        expect(bookRes.error.message).toContain('SLOT_UNAVAILABLE')
        expect(closeRes.data).toEqual([])
      } else {
        // 預約在先：關閉時把它取消並退回
        expect(closeRes.data).toHaveLength(1)
      }
      expect((await getSlot(g)).status).toBe('cancelled')
      const { data: active } = await admin
        .from('bookings')
        .select('id')
        .eq('slot_id', g)
        .neq('status', 'cancelled')
      expect(active).toEqual([])
      expect(await usedCount(p.custGroup)).toBe(usedBefore)
      expect(await purchaseInvariantViolations(ctx)).toEqual([])
    })
  })

  // 放在最後：前面所有案例跑完後檢查
  it('不變式：本檔租戶內每一筆購買的已用堂數＝−明細加總', async () => {
    expect(await purchaseInvariantViolations(ctx)).toEqual([])
  })
})
