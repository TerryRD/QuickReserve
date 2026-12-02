// @vitest-environment node
// 預約流程改版 v2 第 2 階段・任務 12：預約、成班、名額（P2 T12-1 ～ T12-8，另加併發與函式權限）
// 對應 supabase/migrations/20261203100200_bfv2_p2_booking_functions.sql
//   （book_with_purchase、mark_slot_formed、refresh_slot_status、slot_formation_info、reschedule_booking）
// 與 20261203100100_bfv2_p2_cron_gates.sql（兩支排程判斷函式不開放給登入者）
//
// ★ 會寫入資料：連的是 .env.local 指向的共用正式庫，只建立與清掉自己的租戶（setupBfv2／teardownBfv2）。
// ★ 要等第 2 階段 SQL（20261203100000～20261203100300）執行後才能跑；之前跑會全紅。
// ★ 不可與其他整合測試或 e2e 同時跑（Supabase 登入有頻率上限；有併發案例）。
// 登入身分：owner、customer、otherCustomer（另外兩位學員不登入，改由 service role 代為預約）。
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
  purchaseInvariantViolations,
  readBookRow,
  setupBfv2,
  teardownBfv2,
  uniqueOffset,
  untypedRpc,
  usedCount,
  type Bfv2Ctx,
} from './helpers/bfv2-fixture'

const WEEK_MIN = 7 * 24 * 60

let ctx: Bfv2Ctx
let third: { userId: string }
let fourth: { userId: string }
const purchase: Record<'cust' | 'other' | 'third' | 'fourth' | 'custSolo' | 'otherSolo', string> =
  {} as never

function groupSlot(memberId = ctx.owner.memberId) {
  return makeSlot(ctx, {
    memberId,
    serviceId: ctx.groupServiceId,
    startOffsetMin: uniqueOffset(WEEK_MIN),
  })
}

function soloSlot(memberId = ctx.owner.memberId) {
  return makeSlot(ctx, {
    memberId,
    serviceId: ctx.soloServiceId,
    startOffsetMin: uniqueOffset(WEEK_MIN),
  })
}

/** 第三、四位學員沒有登入，由 service role 代為呼叫 book_with_purchase */
function bookAs(who: 'third' | 'fourth', slotId: string) {
  const user = who === 'third' ? third : fourth
  return book(admin, { slotId, customerId: user.userId, purchaseId: purchase[who] })
}

async function slotFormedEvents(slotId: string) {
  return (await activityForSubject('slot', slotId)).filter((a) => a.event === 'slot.formed')
}

async function slotBookingCount(slotId: string) {
  const { count, error } = await admin
    .from('bookings')
    .select('id', { count: 'exact', head: true })
    .eq('slot_id', slotId)
  if (error || count === null) throw new Error(`slotBookingCount: ${error?.message}`)
  return count
}

async function tenantActivityCount() {
  const { count, error } = await admin
    .from('activity_log')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', ctx.tenantId)
  if (error || count === null) throw new Error(`tenantActivityCount: ${error?.message}`)
  return count
}

describe('bfv2 P2：預約、成班、名額', () => {
  beforeAll(async () => {
    ctx = await setupBfv2('p2form', ['owner', 'customer', 'otherCustomer'])
    third = await makeExtraCustomer(ctx, 'third')
    fourth = await makeExtraCustomer(ctx, 'fourth')
    purchase.cust = await makePurchase(ctx, {
      customerId: ctx.customer.userId,
      serviceId: ctx.groupServiceId,
      total: 30,
    })
    purchase.other = await makePurchase(ctx, {
      customerId: ctx.otherCustomer.userId,
      serviceId: ctx.groupServiceId,
      total: 30,
    })
    purchase.third = await makePurchase(ctx, {
      customerId: third.userId,
      serviceId: ctx.groupServiceId,
      total: 30,
    })
    purchase.fourth = await makePurchase(ctx, {
      customerId: fourth.userId,
      serviceId: ctx.groupServiceId,
      total: 30,
    })
    purchase.custSolo = await makePurchase(ctx, {
      customerId: ctx.customer.userId,
      serviceId: ctx.soloServiceId,
      total: 30,
    })
    purchase.otherSolo = await makePurchase(ctx, {
      customerId: ctx.otherCustomer.userId,
      serviceId: ctx.soloServiceId,
      total: 30,
    })
  }, 180_000)

  afterAll(async () => {
    await teardownBfv2(ctx)
  }, 120_000)

  it('P2 T12-1 一對一預約：直接已確認、slot_formed＝false；歷程只有 booking.created（status: confirmed）；時段額滿；一對一不記成班時間', async () => {
    const slotId = await soloSlot()
    const r = await book(ctx.customer.client, {
      slotId,
      customerId: ctx.customer.userId,
      purchaseId: purchase.custSolo,
    })
    expect(r).toMatchObject({ bookingStatus: 'confirmed', slotFormed: false })
    expect((await getBooking(r.bookingId)).status).toBe('confirmed')

    const log = await activityFor(r.bookingId)
    expect(log.map((a) => a.event)).toEqual(['booking.created'])
    expect(log[0]!.detail.status).toBe('confirmed')
    expect(log[0]!.actor_role).toBe('customer')

    const slot = await getSlot(slotId)
    expect(slot.status).toBe('booked')
    expect(slot.formed_at).toBeNull()
    expect(await slotFormedEvents(slotId)).toHaveLength(0)
  })

  describe('同一個團班時段（開班 2、上限 3）從 1 人到額滿', () => {
    let slotId: string
    let formedAt: string | null

    beforeAll(async () => {
      slotId = await groupSlot()
    })

    it('P2 T12-2 第一位：已確認、slot_formed＝false、formed_at 為空、時段 pending', async () => {
      const r = await book(ctx.customer.client, {
        slotId,
        customerId: ctx.customer.userId,
        purchaseId: purchase.cust,
      })
      expect(r).toMatchObject({ bookingStatus: 'confirmed', slotFormed: false })
      const slot = await getSlot(slotId)
      expect(slot.formed_at).toBeNull()
      expect(slot.status).toBe('pending')
      expect(await slotFormedEvents(slotId)).toHaveLength(0)
    })

    it('slot_formation_info：有預約的學員看得到「1／2、未成班」；沒有預約的學員拿到空結果；Owner 看得到', async () => {
      const { data: mine, error } = await ctx.customer.client.rpc('slot_formation_info', {
        p_slot_id: slotId,
      })
      expect(error).toBeNull()
      expect(mine).toEqual([{ active_count: 1, min_attendance: 2, formed_at: null }])

      const { data: stranger, error: e2 } = await ctx.otherCustomer.client.rpc(
        'slot_formation_info',
        { p_slot_id: slotId },
      )
      expect(e2).toBeNull()
      expect(stranger).toEqual([])

      const { data: owner, error: e3 } = await ctx.owner.client.rpc('slot_formation_info', {
        p_slot_id: slotId,
      })
      expect(e3).toBeNull()
      expect(owner).toHaveLength(1)
    })

    it('P2 T12-3 第二位：slot_formed＝true、formed_at 有值、歷程 slot.formed 一筆（system、2／2）', async () => {
      const r = await book(ctx.otherCustomer.client, {
        slotId,
        customerId: ctx.otherCustomer.userId,
        purchaseId: purchase.other,
      })
      expect(r).toMatchObject({ bookingStatus: 'confirmed', slotFormed: true })
      const slot = await getSlot(slotId)
      expect(slot.formed_at).not.toBeNull()
      expect(slot.status).toBe('pending')
      formedAt = slot.formed_at

      const ev = await slotFormedEvents(slotId)
      expect(ev).toHaveLength(1)
      expect(ev[0]!.actor_role).toBe('system')
      expect(ev[0]!.actor_user_id).toBeNull()
      expect(ev[0]!.detail).toMatchObject({ active_count: 2, min_attendance: 2 })
    })

    it('P2 T12-4 第三位：slot_formed＝false、formed_at 不變、時段額滿（booked）、slot.formed 仍只有一筆', async () => {
      const r = await bookAs('third', slotId)
      expect(r).toMatchObject({ bookingStatus: 'confirmed', slotFormed: false })
      const slot = await getSlot(slotId)
      expect(slot.formed_at).toBe(formedAt)
      expect(slot.status).toBe('booked')
      expect(await slotFormedEvents(slotId)).toHaveLength(1)
    })
  })

  it('P2 T12-5 成班後一位由教練取消（剩 1）：formed_at 不變；再有人預約不重複寫 slot.formed、slot_formed＝false', async () => {
    const slotId = await groupSlot()
    const a = await book(ctx.customer.client, {
      slotId,
      customerId: ctx.customer.userId,
      purchaseId: purchase.cust,
    })
    const b = await book(ctx.otherCustomer.client, {
      slotId,
      customerId: ctx.otherCustomer.userId,
      purchaseId: purchase.other,
    })
    expect(b.slotFormed).toBe(true)
    const formedAt = (await getSlot(slotId)).formed_at
    expect(formedAt).not.toBeNull()

    const { error } = await ctx.owner.client.rpc('cancel_booking', {
      p_booking_id: a.bookingId,
      p_reason: '教練取消這位學員',
    })
    expect(error).toBeNull()
    const afterCancel = await getSlot(slotId)
    expect(afterCancel.formed_at).toBe(formedAt)
    expect(afterCancel.status).toBe('pending')

    const c = await bookAs('third', slotId)
    expect(c.slotFormed).toBe(false)
    expect((await getSlot(slotId)).formed_at).toBe(formedAt)
    expect(await slotFormedEvents(slotId)).toHaveLength(1)
  })

  it('P2 T12-6 改期進入新時段剛好達開班人數：新時段成班（formed_at、slot.formed 一筆）；舊時段沒成過班', async () => {
    const from = await groupSlot()
    const to = await groupSlot()
    const mine = await book(ctx.customer.client, {
      slotId: from,
      customerId: ctx.customer.userId,
      purchaseId: purchase.cust,
    })
    await bookAs('third', to)
    expect((await getSlot(to)).formed_at).toBeNull()

    const { data, error } = await ctx.customer.client.rpc('reschedule_booking', {
      p_old_booking_id: mine.bookingId,
      p_new_slot_id: to,
    })
    expect(error).toBeNull()
    const nb = data as unknown as { id: string; status: string; slot_id: string }
    expect(nb.status).toBe('confirmed')
    expect(nb.slot_id).toBe(to)

    const toSlot = await getSlot(to)
    expect(toSlot.formed_at).not.toBeNull()
    expect(await slotFormedEvents(to)).toHaveLength(1)
    expect((await getSlot(from)).formed_at).toBeNull()
    expect(await slotFormedEvents(from)).toHaveLength(0)
  })

  it('P2 T12-7 同一學員重複預約同一時段：團班與一對一都回 ALREADY_BOOKED（一對一不是 SLOT_UNAVAILABLE）', async () => {
    const g = await groupSlot()
    await book(ctx.customer.client, {
      slotId: g,
      customerId: ctx.customer.userId,
      purchaseId: purchase.cust,
    })
    const { error: gErr } = await ctx.customer.client.rpc('book_with_purchase', {
      p_slot_id: g,
      p_customer_id: ctx.customer.userId,
      p_purchase_id: purchase.cust,
    })
    expect(gErr?.message).toContain('ALREADY_BOOKED')

    const s = await soloSlot()
    await book(ctx.customer.client, {
      slotId: s,
      customerId: ctx.customer.userId,
      purchaseId: purchase.custSolo,
    })
    const { error: sErr } = await ctx.customer.client.rpc('book_with_purchase', {
      p_slot_id: s,
      p_customer_id: ctx.customer.userId,
      p_purchase_id: purchase.custSolo,
    })
    expect(sErr?.message).toContain('ALREADY_BOOKED')
  })

  it('P2 T12-8 失敗的預約不留歷程與明細：ALREADY_BOOKED、NO_BALANCE、SLOT_UNAVAILABLE 之後預約筆數、歷程、明細、已用堂數都不變', async () => {
    const g = await groupSlot()
    await book(ctx.customer.client, {
      slotId: g,
      customerId: ctx.customer.userId,
      purchaseId: purchase.cust,
    })
    const full = await soloSlot()
    await book(ctx.otherCustomer.client, {
      slotId: full,
      customerId: ctx.otherCustomer.userId,
      purchaseId: purchase.otherSolo,
    })
    // 學員在「Other」服務沒有任何購買
    const noBalance = await makeSlot(ctx, {
      memberId: ctx.owner.memberId,
      serviceId: ctx.otherServiceId,
      startOffsetMin: uniqueOffset(WEEK_MIN),
    })

    const snapshot = async () => ({
      activity: await tenantActivityCount(),
      ledgerCust: (await ledgerRows(purchase.cust)).length,
      ledgerCustSolo: (await ledgerRows(purchase.custSolo)).length,
      usedCust: await usedCount(purchase.cust),
      usedCustSolo: await usedCount(purchase.custSolo),
      g: await slotBookingCount(g),
      full: await slotBookingCount(full),
      noBalance: await slotBookingCount(noBalance),
    })
    const before = await snapshot()

    const tries = {
      ALREADY_BOOKED: await ctx.customer.client.rpc('book_with_purchase', {
        p_slot_id: g,
        p_customer_id: ctx.customer.userId,
      }),
      NO_BALANCE: await ctx.customer.client.rpc('book_with_purchase', {
        p_slot_id: noBalance,
        p_customer_id: ctx.customer.userId,
      }),
      SLOT_UNAVAILABLE: await ctx.customer.client.rpc('book_with_purchase', {
        p_slot_id: full,
        p_customer_id: ctx.customer.userId,
        p_purchase_id: purchase.custSolo,
      }),
    }
    expect(
      Object.fromEntries(Object.entries(tries).map(([k, r]) => [k, r.error?.message ?? null])),
    ).toEqual({
      ALREADY_BOOKED: expect.stringContaining('ALREADY_BOOKED'),
      NO_BALANCE: expect.stringContaining('NO_BALANCE'),
      SLOT_UNAVAILABLE: expect.stringContaining('SLOT_UNAVAILABLE'),
    })
    expect(await snapshot()).toEqual(before)
  })

  describe('併發（兩個連線同時送，本機模擬庫測不到）', () => {
    it('兩位學員同時搶最後一個名額：只有一位成功，另一位 SLOT_UNAVAILABLE 或 SLOT_FULL；時段額滿、有效預約 3 筆、只扣成功那位的堂數', async () => {
      const slotId = await groupSlot()
      await bookAs('third', slotId)
      await bookAs('fourth', slotId)
      const usedBefore = {
        cust: await usedCount(purchase.cust),
        other: await usedCount(purchase.other),
      }

      const [ra, rb] = await Promise.all([
        ctx.customer.client.rpc('book_with_purchase', {
          p_slot_id: slotId,
          p_customer_id: ctx.customer.userId,
          p_purchase_id: purchase.cust,
        }),
        ctx.otherCustomer.client.rpc('book_with_purchase', {
          p_slot_id: slotId,
          p_customer_id: ctx.otherCustomer.userId,
          p_purchase_id: purchase.other,
        }),
      ])
      const results = [ra, rb]
      const ok = results.filter((r) => r.error === null)
      const failed = results.filter((r) => r.error !== null)
      expect(ok).toHaveLength(1)
      expect(failed).toHaveLength(1)
      expect(failed[0]!.error!.message).toMatch(/SLOT_UNAVAILABLE|SLOT_FULL/)
      expect(readBookRow(ok[0]!.data).bookingStatus).toBe('confirmed')

      const { data: active } = await admin
        .from('bookings')
        .select('customer_id')
        .eq('slot_id', slotId)
        .neq('status', 'cancelled')
      expect(active).toHaveLength(3)
      expect((await getSlot(slotId)).status).toBe('booked')

      const custWon = ra.error === null
      expect(await usedCount(purchase.cust)).toBe(usedBefore.cust + (custWon ? 1 : 0))
      expect(await usedCount(purchase.other)).toBe(usedBefore.other + (custWon ? 0 : 1))
    })

    it('空的團班兩位學員同時預約（同時達開班人數）：兩筆都成功、恰好一筆 slot_formed＝true、slot.formed 只有一筆', async () => {
      const slotId = await groupSlot()
      const [ra, rb] = await Promise.all([
        ctx.customer.client.rpc('book_with_purchase', {
          p_slot_id: slotId,
          p_customer_id: ctx.customer.userId,
          p_purchase_id: purchase.cust,
        }),
        ctx.otherCustomer.client.rpc('book_with_purchase', {
          p_slot_id: slotId,
          p_customer_id: ctx.otherCustomer.userId,
          p_purchase_id: purchase.other,
        }),
      ])
      expect([ra.error, rb.error]).toEqual([null, null])
      const formedFlags = [readBookRow(ra.data).slotFormed, readBookRow(rb.data).slotFormed]
      expect(formedFlags.filter(Boolean)).toHaveLength(1)
      expect((await getSlot(slotId)).formed_at).not.toBeNull()
      expect(await slotFormedEvents(slotId)).toHaveLength(1)
    })
  })

  it('第 2 階段的輔助函式與排程判斷函式：登入者直接呼叫一律權限錯誤（42501），且沒有副作用', async () => {
    // 只呼叫「萬一權限沒關，也只會動到本檔自己資料」或唯讀的函式。
    // auto_cancel_unformed_slots、expire_leave_requests、leave_requests_due_reminder 不分租戶，
    // 萬一權限沒關會直接處理到正式庫的真實資料，所以不在這裡以登入者呼叫（見回報）。
    const slotId = await groupSlot()
    const target = await groupSlot()
    const r = await book(ctx.customer.client, {
      slotId,
      customerId: ctx.customer.userId,
      purchaseId: purchase.cust,
    })
    const before = {
      booking: await getBooking(r.bookingId),
      slot: await getSlot(slotId),
      ledger: await ledgerRows(purchase.cust),
      activity: await activityFor(r.bookingId),
    }
    const rpc = untypedRpc(ctx.customer.client)
    const results = {
      slot_active_count: await rpc('slot_active_count', { p_slot_id: slotId }),
      refresh_slot_status: await rpc('refresh_slot_status', { p_slot_id: slotId }),
      mark_slot_formed: await rpc('mark_slot_formed', { p_slot_id: slotId }),
      platform_setting_int: await rpc('platform_setting_int', { p_key: 'makeup_grace_days' }),
      refund_class: await rpc('refund_class', {
        p_booking_id: r.bookingId,
        p_reason_code: 'cancel_refund',
        p_actor_user_id: ctx.customer.userId,
      }),
      void_pending_leave: await rpc('void_pending_leave', {
        p_booking_id: r.bookingId,
        p_cause: 'booking_cancelled',
      }),
      void_pending_substitution: await rpc('void_pending_substitution', {
        p_slot_id: slotId,
        p_booking_id: r.bookingId,
        p_cause: 'booking_cancelled',
      }),
      reschedule_booking_core: await rpc('reschedule_booking_core', {
        p_old_booking_id: r.bookingId,
        p_new_slot_id: target,
        p_actor_role: 'owner',
        p_reason: '繞過',
        p_customer_rules: false,
        p_via: 'direct',
      }),
      auto_cancel_group_slot: await rpc('auto_cancel_group_slot', { p_slot_id: slotId }),
      checkin_reminder_due: await rpc('checkin_reminder_due'),
      group_auto_cancel_due: await rpc('group_auto_cancel_due'),
    }
    const codes = Object.fromEntries(
      Object.entries(results).map(([fn, res]) => [fn, res.error?.code ?? null]),
    )
    expect(codes).toEqual(Object.fromEntries(Object.keys(results).map((k) => [k, '42501'])))

    expect(await getBooking(r.bookingId)).toEqual(before.booking)
    expect((await getSlot(slotId)).status).toBe(before.slot.status)
    expect((await getSlot(slotId)).formed_at).toBe(before.slot.formed_at)
    expect(await ledgerRows(purchase.cust)).toEqual(before.ledger)
    expect(await activityFor(r.bookingId)).toEqual(before.activity)
    expect(await slotBookingCount(target)).toBe(0)
  })

  // 放在最後：前面所有案例跑完後檢查
  it('不變式：本檔租戶內每一筆購買的已用堂數＝−明細加總', async () => {
    expect(await purchaseInvariantViolations(ctx)).toEqual([])
  })
})
