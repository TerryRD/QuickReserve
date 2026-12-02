// @vitest-environment node
// 預約流程改版 v2 第 2 階段・任務 16：到期與補堂（P2 T16-1 ～ T16-8）
// 對應 supabase/migrations/20261203100200_bfv2_p2_booking_functions.sql
//   （book_with_purchase 的到期檢查、reschedule_booking_core 的到期檢查、refund_class 發補堂、
//    platform_setting_int、auto_cancel_group_slot）與 20261203100000（customer_purchases.source_booking_id）
//
// ★ 會寫入資料：連的是 .env.local 指向的共用正式庫，只建立與清掉自己的租戶（setupBfv2／teardownBfv2）。
// ★ 要等第 2 階段 SQL（20261203100000～20261203100300）執行後才能跑；之前跑會全紅。
// ★ 不可與其他整合測試或 e2e 同時跑（Supabase 登入有頻率上限）。
// ★ P2 T16-7 會暫時把共用的平台設定 makeup_grace_days 移走（全站的退回都會失敗），預設 skip；
//   只有在確認沒有任何人同時使用系統與跑測試時，設環境變數 BFV2_ALLOW_SETTING_MUTATION=1 才會執行，測完一定還原。
// 登入身分：customer（只有這一個）。
//
// 每個案例用自己的服務（makeService），讓「自動選購買」只會在該案例自己的購買之間挑選。
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  activityFor,
  activityForSubject,
  admin,
  book,
  dbClockSkewMs,
  getBooking,
  getSlot,
  ledgerRows,
  makePurchaseWithExpiry,
  makeService,
  makeSlot,
  platformSettingInt,
  purchaseInvariantViolations,
  setPurchaseExpiry,
  setupBfv2,
  teardownBfv2,
  uniqueOffset,
  usedCount,
  type Bfv2Ctx,
} from './helpers/bfv2-fixture'

const WEEK_MIN = 7 * 24 * 60
const DAY_MS = 24 * 3600_000

let ctx: Bfv2Ctx
let svcSeq = 0

function newService(o: { group?: boolean } = {}) {
  svcSeq++
  return makeService(ctx, {
    name: `Expiry ${svcSeq}`,
    maxCapacity: o.group ? 3 : 1,
    minAttendance: o.group ? 2 : 1,
    cancelDeadlineHours: 24,
  })
}

function slotOn(serviceId: string, baseMin = WEEK_MIN) {
  return makeSlot(ctx, {
    memberId: ctx.owner.memberId,
    serviceId,
    startOffsetMin: uniqueOffset(baseMin),
  })
}

async function slotStart(slotId: string) {
  return new Date((await getSlot(slotId)).start_at)
}

function purchaseFor(serviceId: string, expiresAt: Date | null, total = 5) {
  return makePurchaseWithExpiry(ctx, {
    customerId: ctx.customer.userId,
    serviceId,
    total,
    expiresAt,
  })
}

async function makeupOf(bookingId: string) {
  const { data, error } = await admin
    .from('customer_purchases')
    .select('*')
    .eq('source_booking_id', bookingId)
  if (error) throw new Error(`makeupOf: ${error.message}`)
  return data
}

describe('bfv2 P2：到期與補堂', () => {
  beforeAll(async () => {
    ctx = await setupBfv2('p2exp', ['customer'])
  }, 180_000)

  afterAll(async () => {
    await teardownBfv2(ctx)
  }, 120_000)

  it('P2 T16-1 指定的購買：到期日早於上課時間 1 秒 → PURCHASE_EXPIRES_BEFORE_CLASS；到期日剛好等於上課時間 → 成功', async () => {
    const svc = await newService()
    const s = await slotOn(svc)
    const start = await slotStart(s)
    const tooEarly = await purchaseFor(svc, new Date(start.getTime() - 1_000))
    const exact = await purchaseFor(svc, new Date(start.getTime()))

    const { error } = await ctx.customer.client.rpc('book_with_purchase', {
      p_slot_id: s,
      p_customer_id: ctx.customer.userId,
      p_purchase_id: tooEarly,
    })
    expect(error?.message).toContain('PURCHASE_EXPIRES_BEFORE_CLASS')
    expect(await usedCount(tooEarly)).toBe(0)
    expect((await getSlot(s)).status).toBe('available')

    const r = await book(ctx.customer.client, {
      slotId: s,
      customerId: ctx.customer.userId,
      purchaseId: exact,
    })
    expect(r.bookingStatus).toBe('confirmed')
    expect((await getBooking(r.bookingId)).purchase_id).toBe(exact)
  })

  it('P2 T16-2 自動選購買：跳過到期日不夠的那筆、用夠的那筆；都不夠 → PURCHASE_EXPIRES_BEFORE_CLASS；完全沒有 → NO_BALANCE', async () => {
    const svc = await newService()
    const s = await slotOn(svc)
    const start = await slotStart(s)
    const short = await purchaseFor(svc, new Date(start.getTime() - 3600_000)) // 還沒過期，但早於上課時間
    const long = await purchaseFor(svc, new Date(start.getTime() + 30 * DAY_MS))
    const r = await book(ctx.customer.client, { slotId: s, customerId: ctx.customer.userId })
    expect((await getBooking(r.bookingId)).purchase_id).toBe(long)
    expect(await usedCount(short)).toBe(0)
    expect(await usedCount(long)).toBe(1)

    const svc2 = await newService()
    const s2 = await slotOn(svc2)
    const start2 = await slotStart(s2)
    await purchaseFor(svc2, new Date(start2.getTime() - 3600_000))
    const { error: e2 } = await ctx.customer.client.rpc('book_with_purchase', {
      p_slot_id: s2,
      p_customer_id: ctx.customer.userId,
    })
    expect(e2?.message).toContain('PURCHASE_EXPIRES_BEFORE_CLASS')

    const svc3 = await newService()
    const s3 = await slotOn(svc3)
    const { error: e3 } = await ctx.customer.client.rpc('book_with_purchase', {
      p_slot_id: s3,
      p_customer_id: ctx.customer.userId,
    })
    expect(e3?.message).toContain('NO_BALANCE')
    expect((await getSlot(s2)).status).toBe('available')
    expect((await getSlot(s3)).status).toBe('available')
  })

  it('P2 T16-3 改期到晚於到期日的時段：PURCHASE_EXPIRES_BEFORE_CLASS，原預約與目標時段不變', async () => {
    const svc = await newService()
    const s1 = await slotOn(svc)
    const start1 = await slotStart(s1)
    const pid = await purchaseFor(svc, new Date(start1.getTime() + DAY_MS))
    const r = await book(ctx.customer.client, {
      slotId: s1,
      customerId: ctx.customer.userId,
      purchaseId: pid,
    })
    const s2 = await slotOn(svc, WEEK_MIN + 3 * 24 * 60) // 晚於到期日
    expect((await slotStart(s2)).getTime()).toBeGreaterThan(start1.getTime() + DAY_MS)
    const ledgerBefore = await ledgerRows(pid)

    const { error } = await ctx.customer.client.rpc('reschedule_booking', {
      p_old_booking_id: r.bookingId,
      p_new_slot_id: s2,
    })
    expect(error?.message).toContain('PURCHASE_EXPIRES_BEFORE_CLASS')
    expect((await getBooking(r.bookingId)).status).toBe('confirmed')
    expect((await getSlot(s2)).status).toBe('available')
    expect(await ledgerRows(pid)).toEqual(ledgerBefore)
  })

  it('P2 T16-4 沒有到期日的購買不受限：兩個月後的時段可以預約', async () => {
    const svc = await newService()
    const s = await slotOn(svc, 60 * 24 * 60)
    const pid = await purchaseFor(svc, null)
    const r = await book(ctx.customer.client, {
      slotId: s,
      customerId: ctx.customer.userId,
      purchaseId: pid,
    })
    expect(r.bookingStatus).toBe('confirmed')
  })

  describe('補堂', () => {
    let svc: string
    let original: string
    let bookingId: string
    let makeupId: string

    it('P2 T16-5 退回時原購買已過期：新增 1 筆補堂（1 堂、同服務、來源預約、到期日＝當下＋平台設定天數）；原購買已用堂數不變、沒有新明細；歷程 purchase.makeup_issued', async () => {
      const graceDays = await platformSettingInt('makeup_grace_days')
      svc = await newService()
      const s = await slotOn(svc)
      const start = await slotStart(s)
      original = await purchaseFor(svc, new Date(start.getTime() + 30 * DAY_MS))
      bookingId = (
        await book(ctx.customer.client, {
          slotId: s,
          customerId: ctx.customer.userId,
          purchaseId: original,
        })
      ).bookingId
      await setPurchaseExpiry(original, new Date(Date.now() - 60_000)) // 以 service role 把到期日改到過去
      const usedBefore = await usedCount(original)
      const ledgerBefore = await ledgerRows(original)
      const skew = await dbClockSkewMs(s)

      const { error } = await ctx.customer.client.rpc('cancel_booking', {
        p_booking_id: bookingId,
        p_reason: '生病',
      })
      const dbNow = Date.now() + skew
      expect(error).toBeNull()

      expect(await getBooking(bookingId)).toMatchObject({
        status: 'cancelled',
        cancel_category: 'customer',
        class_disposition: 'refunded',
      })
      expect(await usedCount(original)).toBe(usedBefore)
      expect(await ledgerRows(original)).toEqual(ledgerBefore)

      const makeups = await makeupOf(bookingId)
      expect(makeups).toHaveLength(1)
      const m = makeups[0]!
      makeupId = m.id
      expect(m).toMatchObject({
        origin: 'makeup',
        classes_total: 1,
        classes_used: 0,
        service_id: svc,
        customer_id: ctx.customer.userId,
        tenant_id: ctx.tenantId,
        approval_status: 'confirmed',
        source_booking_id: bookingId,
      })
      const expires = new Date(m.expires_at!).getTime()
      expect(Math.abs(expires - (dbNow + graceDays * DAY_MS))).toBeLessThan(5 * 60_000)

      const cancelled = (await activityFor(bookingId)).find((a) => a.event === 'booking.cancelled')!
      expect(cancelled.detail).toMatchObject({ refund_result: 'makeup', class_returned: false })
      const issued = await activityForSubject('purchase', makeupId)
      expect(issued.map((a) => a.event)).toEqual(['purchase.makeup_issued'])
      expect(issued[0]!.actor_role).toBe('system')
      expect(issued[0]!.detail).toMatchObject({
        source_purchase_id: original,
        source_booking_id: bookingId,
      })
      expect(new Date(issued[0]!.detail.expires_at as string).getTime()).toBe(expires)
    })

    it('P2 T16-6 補堂可以拿來預約；扣堂後兩筆購買都滿足「已用堂數＝−明細加總」', async () => {
      expect(makeupId).toBeTruthy()
      const s = await slotOn(svc)
      const r = await book(ctx.customer.client, {
        slotId: s,
        customerId: ctx.customer.userId,
        purchaseId: makeupId,
      })
      expect(r.bookingStatus).toBe('confirmed')
      expect(await usedCount(makeupId)).toBe(1)
      const bad = (await purchaseInvariantViolations(ctx)).filter(
        (v) => v.id === makeupId || v.id === original,
      )
      expect(bad).toEqual([])
    })
  })

  it('P2 T16-7 平台設定 makeup_grace_days 暫時移走：要發補堂的取消回 SETTING_MISSING、整筆不變（測完還原）', async ({
    skip,
  }) => {
    if (process.env.BFV2_ALLOW_SETTING_MUTATION !== '1') {
      skip(
        '會暫時移走全站共用的平台設定；確認沒有人同時使用系統時，設 BFV2_ALLOW_SETTING_MUTATION=1 再跑',
      )
    }
    const svc = await newService()
    const s = await slotOn(svc)
    const start = await slotStart(s)
    const pid = await purchaseFor(svc, new Date(start.getTime() + 30 * DAY_MS))
    const { bookingId } = await book(ctx.customer.client, {
      slotId: s,
      customerId: ctx.customer.userId,
      purchaseId: pid,
    })
    await setPurchaseExpiry(pid, new Date(Date.now() - 60_000))
    const before = {
      booking: await getBooking(bookingId),
      used: await usedCount(pid),
      ledger: await ledgerRows(pid),
      activity: await activityFor(bookingId),
    }

    const { data: setting, error: readErr } = await admin
      .from('platform_settings')
      .select('value')
      .eq('key', 'makeup_grace_days')
      .single()
    expect(readErr).toBeNull()
    const movedKey = `makeup_grace_days__moved_by_bfv2_test_${ctx.ts}`
    const { error: moveErr } = await admin
      .from('platform_settings')
      .update({ key: movedKey })
      .eq('key', 'makeup_grace_days')
    expect(moveErr).toBeNull()
    try {
      const { error } = await ctx.customer.client.rpc('cancel_booking', {
        p_booking_id: bookingId,
        p_reason: '生病',
      })
      expect(error?.message).toContain('SETTING_MISSING')
    } finally {
      const { error: backErr } = await admin
        .from('platform_settings')
        .update({ key: 'makeup_grace_days' })
        .eq('key', movedKey)
      if (backErr)
        throw new Error(`還原 makeup_grace_days 失敗，請立刻手動處理：${backErr.message}`)
    }
    const { data: restored } = await admin
      .from('platform_settings')
      .select('value')
      .eq('key', 'makeup_grace_days')
      .single()
    expect(restored?.value).toEqual(setting!.value)

    expect(await getBooking(bookingId)).toEqual(before.booking)
    expect(await usedCount(pid)).toBe(before.used)
    expect(await ledgerRows(pid)).toEqual(before.ledger)
    expect(await activityFor(bookingId)).toEqual(before.activity)
    expect(await makeupOf(bookingId)).toEqual([])
  })

  it('P2 T16-8 人數不足自動取消時原購買已過期：一樣發補堂（refund_result＝makeup）', async () => {
    const svc = await newService({ group: true })
    const s = await slotOn(svc)
    const start = await slotStart(s)
    const pid = await purchaseFor(svc, new Date(start.getTime() + 30 * DAY_MS))
    const { bookingId } = await book(ctx.customer.client, {
      slotId: s,
      customerId: ctx.customer.userId,
      purchaseId: pid,
    })
    await setPurchaseExpiry(pid, new Date(Date.now() - 60_000))
    const usedBefore = await usedCount(pid)

    // 只處理這一個時段（不呼叫不分租戶的 auto_cancel_unformed_slots）
    const { data, error } = await admin.rpc('auto_cancel_group_slot', { p_slot_id: s })
    expect(error).toBeNull()
    expect((data ?? []).map((r) => r.affected_customer_id)).toEqual([ctx.customer.userId])

    expect(await getBooking(bookingId)).toMatchObject({
      status: 'cancelled',
      cancel_category: 'under_min',
      class_disposition: 'refunded',
    })
    expect(await usedCount(pid)).toBe(usedBefore)
    const makeups = await makeupOf(bookingId)
    expect(makeups).toHaveLength(1)
    expect(makeups[0]).toMatchObject({ origin: 'makeup', classes_total: 1, service_id: svc })
    const cancelled = (await activityFor(bookingId)).find((a) => a.event === 'booking.cancelled')!
    expect(cancelled.detail).toMatchObject({ refund_result: 'makeup', class_returned: false })
    expect((await activityForSubject('purchase', makeups[0]!.id)).map((a) => a.event)).toEqual([
      'purchase.makeup_issued',
    ])
  })

  // 放在最後：前面所有案例跑完後檢查
  it('不變式：本檔租戶內每一筆購買（含補堂）的已用堂數＝−明細加總', async () => {
    expect(await purchaseInvariantViolations(ctx)).toEqual([])
  })
})
