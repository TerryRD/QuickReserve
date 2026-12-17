// @vitest-environment node
// 預約流程改版 v2 第 2 階段・任務 17：未成班自動取消（P2 T17-1 ～ T17-6），另加排程判斷函式在真實資料下的回傳
// 對應 supabase/migrations/20261203100200_bfv2_p2_booking_functions.sql
//   （auto_cancel_unformed_slots、auto_cancel_group_slot 的「成過班就不取消」）
// 與 20261203100100_bfv2_p2_cron_gates.sql（group_auto_cancel_due、checkin_reminder_due）
//
// ★ 會寫入資料：連的是 .env.local 指向的共用正式庫，只建立與清掉自己的租戶（setupBfv2／teardownBfv2）。
// ★ 要等第 2 階段 SQL（20261203100000～20261203100300）執行後才能跑；之前跑會全紅。
// ★ 不可與其他整合測試或 e2e 同時跑——尤其這一檔：
//   auto_cancel_unformed_slots 不分租戶，會把整個資料庫「到了取消期限仍未成班」的團班時段都取消，而且不發通知
//   （通知是排程路由發的）。所以呼叫前先查本檔以外有沒有任何會被處理到的時段（含同時在跑的其他測試檔建立的），
//   有就整組 skip、不呼叫。建議單獨跑這一檔：npx vitest run tests/integration/bfv2-p2-auto-cancel.test.ts
// ★ 不觸發、不修改真實的排程工作；正式庫的排程每 5 分鐘也會呼叫同一支函式，
//   所以「這一次呼叫有沒有回傳本檔的時段」只當參考（沒拿到會印警告），斷言放在時段與預約的最後狀態。
// 登入身分：owner（只有這一個；學員不登入，由 service role 代為預約）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  activityForSubject,
  admin,
  book,
  foreignAutoCancelCandidates,
  getBooking,
  getSlot,
  ledgerRows,
  makeExtraCustomer,
  makePurchase,
  makeService,
  makeSlot,
  moveSlot,
  nearOffset,
  purchaseInvariantViolations,
  setupBfv2,
  teardownBfv2,
  uniqueOffset,
  untypedRpc,
  usedCount,
  type Bfv2Ctx,
} from './helpers/bfv2-fixture'

const WEEK_MIN = 7 * 24 * 60

let ctx: Bfv2Ctx
let a: { userId: string }
let b: { userId: string }
const p = {} as Record<'aGroup' | 'bGroup' | 'aSolo' | 'a72', string>
let service72: string

type Case = { slotId: string; bookingId: string }
const cases = {} as Record<
  'unformedDue' | 'formedThenDropped' | 'notYetDue' | 'solo' | 'deadline72',
  Case
>

/** 本檔呼叫 auto_cancel_unformed_slots 的結果；skipReason 有值代表沒有呼叫 */
let firstRun: Array<{ slot_id: string; affected_customer_id: string }> = []
let skipReason: string | null = null
let gateBefore: { group: unknown; checkin: unknown } = { group: null, checkin: null }

function weekSlot(serviceId: string) {
  return makeSlot(ctx, {
    memberId: ctx.owner.memberId,
    serviceId,
    startOffsetMin: uniqueOffset(WEEK_MIN),
  })
}

async function slotClosedEvents(slotId: string) {
  return (await activityForSubject('slot', slotId)).filter((x) => x.event === 'slot.closed')
}

describe('bfv2 P2：未成班自動取消', () => {
  beforeAll(async () => {
    ctx = await setupBfv2('p2auto', ['owner'])
    a = await makeExtraCustomer(ctx, 'stu-a')
    b = await makeExtraCustomer(ctx, 'stu-b')
    service72 = await makeService(ctx, {
      name: 'Group 72h',
      maxCapacity: 3,
      minAttendance: 2,
      cancelDeadlineHours: 72,
    })
    p.aGroup = await makePurchase(ctx, { customerId: a.userId, serviceId: ctx.groupServiceId })
    p.bGroup = await makePurchase(ctx, { customerId: b.userId, serviceId: ctx.groupServiceId })
    p.aSolo = await makePurchase(ctx, { customerId: a.userId, serviceId: ctx.soloServiceId })
    p.a72 = await makePurchase(ctx, { customerId: a.userId, serviceId: service72 })

    // 先在一週後建好時段與預約（這時都還沒到取消期限），最後一刻才搬到「已到期限」的時間，縮短被正式庫排程搶先的空窗
    const s1 = await weekSlot(ctx.groupServiceId)
    cases.unformedDue = {
      slotId: s1,
      bookingId: (await book(admin, { slotId: s1, customerId: a.userId, purchaseId: p.aGroup }))
        .bookingId,
    }

    const s2 = await weekSlot(ctx.groupServiceId)
    const s2a = await book(admin, { slotId: s2, customerId: a.userId, purchaseId: p.aGroup })
    const s2b = await book(admin, { slotId: s2, customerId: b.userId, purchaseId: p.bGroup })
    expect(s2b.slotFormed).toBe(true)
    const { error: cancelErr } = await ctx.owner.client.rpc('cancel_booking', {
      p_booking_id: s2b.bookingId,
      p_reason: '教練取消一位，剩 1 人',
    })
    expect(cancelErr).toBeNull()
    cases.formedThenDropped = { slotId: s2, bookingId: s2a.bookingId }

    const s3 = await weekSlot(ctx.groupServiceId)
    cases.notYetDue = {
      slotId: s3,
      bookingId: (await book(admin, { slotId: s3, customerId: a.userId, purchaseId: p.aGroup }))
        .bookingId,
    }

    const s4 = await weekSlot(ctx.soloServiceId)
    cases.solo = {
      slotId: s4,
      bookingId: (await book(admin, { slotId: s4, customerId: a.userId, purchaseId: p.aSolo }))
        .bookingId,
    }

    const s5 = await weekSlot(service72)
    cases.deadline72 = {
      slotId: s5,
      bookingId: (await book(admin, { slotId: s5, customerId: a.userId, purchaseId: p.a72 }))
        .bookingId,
    }

    // 簽到提醒判斷用：1 小時後開課、已確認、未簽到的預約（Owner 的時段，與下面的時段不重疊）
    const soon = await makeSlot(ctx, {
      memberId: ctx.owner.memberId,
      serviceId: ctx.soloServiceId,
      startOffsetMin: 60,
    })
    await book(admin, {
      slotId: soon,
      customerId: b.userId,
      purchaseId: await makePurchase(ctx, { customerId: b.userId, serviceId: ctx.soloServiceId }),
    })

    // 搬到「已到取消期限、尚未開課」
    await moveSlot(cases.unformedDue.slotId, nearOffset()) // 開課前 12 小時左右，24 小時期限已過
    await moveSlot(cases.formedThenDropped.slotId, nearOffset())
    await moveSlot(cases.solo.slotId, nearOffset())
    await moveSlot(cases.deadline72.slotId, 60 * 60) // 開課前 60 小時，72 小時期限已過（舊排程只掃 48 小時內）

    const gate = untypedRpc(admin)
    gateBefore = {
      group: (await gate('group_auto_cancel_due')).data,
      checkin: (await gate('checkin_reminder_due')).data,
    }

    const foreign = await foreignAutoCancelCandidates(ctx)
    if (foreign.length > 0) {
      skipReason = `本檔以外有 ${foreign.length} 個會被 auto_cancel_unformed_slots 處理到的時段，不呼叫（建議單獨跑這一檔）`
      return
    }
    const { data, error } = await admin.rpc('auto_cancel_unformed_slots')
    if (error) throw new Error(`auto_cancel_unformed_slots: ${error.message}`)
    firstRun = data ?? []
  }, 240_000)

  afterAll(async () => {
    await teardownBfv2(ctx)
  }, 120_000)

  function returnedSlots() {
    return new Set(firstRun.map((r) => r.slot_id))
  }

  it('排程判斷函式（真實資料下）：有「到期未成班」與「3 小時內開課的已確認預約」時，group_auto_cancel_due、checkin_reminder_due 都回 true', () => {
    // 本檔剛建立的時段一定符合條件，所以不論正式庫其他資料如何都必須是 true（只會多、不會少）
    expect(gateBefore).toEqual({ group: true, checkin: true })
  })

  it('P2 T17-1 未成班（1／2）到了取消期限：被取消、退回、時段關閉、歷程 slot.closed（cause: under_min）', async ({
    skip,
  }) => {
    if (skipReason) skip(skipReason)
    const { slotId, bookingId } = cases.unformedDue
    if (!returnedSlots().has(slotId)) {
      console.warn('P2 T17-1：這次呼叫沒有回傳本檔的時段（可能已被正式庫的排程先處理）')
    }
    expect((await getSlot(slotId)).status).toBe('cancelled')
    expect(await getBooking(bookingId)).toMatchObject({
      status: 'cancelled',
      cancel_category: 'under_min',
      cancel_actor_role: 'system',
      class_disposition: 'refunded',
      cancelled_by: null,
    })
    const closed = await slotClosedEvents(slotId)
    expect(closed).toHaveLength(1)
    expect(closed[0]!.detail).toMatchObject({ cause: 'under_min', cancelled_bookings: 1 })
  })

  it('P2 T17-2 已成班後掉到 1／2、到了取消期限：不取消（成班只判一次）', async ({ skip }) => {
    if (skipReason) skip(skipReason)
    const { slotId, bookingId } = cases.formedThenDropped
    expect(returnedSlots().has(slotId)).toBe(false)
    const s = await getSlot(slotId)
    expect(s.status).not.toBe('cancelled')
    expect(s.formed_at).not.toBeNull()
    expect((await getBooking(bookingId)).status).toBe('confirmed')
    expect(await slotClosedEvents(slotId)).toHaveLength(0)

    // 直接對這個時段呼叫 auto_cancel_group_slot 也不會取消
    const { data, error } = await admin.rpc('auto_cancel_group_slot', { p_slot_id: slotId })
    expect(error).toBeNull()
    expect(data ?? []).toEqual([])
    expect((await getSlot(slotId)).status).not.toBe('cancelled')
    expect((await getBooking(bookingId)).status).toBe('confirmed')
  })

  it('P2 T17-3 還沒到取消期限的未成班時段：不取消', async ({ skip }) => {
    if (skipReason) skip(skipReason)
    const { slotId, bookingId } = cases.notYetDue
    expect(returnedSlots().has(slotId)).toBe(false)
    expect((await getSlot(slotId)).status).not.toBe('cancelled')
    expect((await getBooking(bookingId)).status).toBe('confirmed')
  })

  it('P2 T17-4 一對一時段：不處理', async ({ skip }) => {
    if (skipReason) skip(skipReason)
    const { slotId, bookingId } = cases.solo
    expect(returnedSlots().has(slotId)).toBe(false)
    expect((await getSlot(slotId)).status).toBe('booked')
    expect((await getBooking(bookingId)).status).toBe('confirmed')
  })

  it('P2 T17-5 取消期限 72 小時的服務、開課前 60 小時：會被取消（舊排程 48 小時的掃描範圍會漏）', async ({
    skip,
  }) => {
    if (skipReason) skip(skipReason)
    const { slotId, bookingId } = cases.deadline72
    if (!returnedSlots().has(slotId)) {
      console.warn('P2 T17-5：這次呼叫沒有回傳本檔的時段（可能已被正式庫的排程先處理）')
    }
    expect((await getSlot(slotId)).status).toBe('cancelled')
    expect(await getBooking(bookingId)).toMatchObject({
      status: 'cancelled',
      cancel_category: 'under_min',
      class_disposition: 'refunded',
    })
  })

  it('P2 T17-6 重跑不重複取消：不再回傳本檔的時段、slot.closed 仍各一筆、明細與已用堂數不變', async ({
    skip,
  }) => {
    if (skipReason) skip(skipReason)
    const ledgerBefore = {
      aGroup: await ledgerRows(p.aGroup),
      a72: await ledgerRows(p.a72),
    }
    const usedBefore = { aGroup: await usedCount(p.aGroup), a72: await usedCount(p.a72) }

    const foreign = await foreignAutoCancelCandidates(ctx)
    if (foreign.length > 0) skip(`本檔以外有 ${foreign.length} 個會被處理到的時段，不再呼叫`)
    const { data, error } = await admin.rpc('auto_cancel_unformed_slots')
    expect(error).toBeNull()
    const ours = new Set(Object.values(cases).map((c) => c.slotId))
    expect((data ?? []).filter((r) => ours.has(r.slot_id))).toEqual([])

    expect(await slotClosedEvents(cases.unformedDue.slotId)).toHaveLength(1)
    expect(await slotClosedEvents(cases.deadline72.slotId)).toHaveLength(1)
    expect(await ledgerRows(p.aGroup)).toEqual(ledgerBefore.aGroup)
    expect(await ledgerRows(p.a72)).toEqual(ledgerBefore.a72)
    expect({ aGroup: await usedCount(p.aGroup), a72: await usedCount(p.a72) }).toEqual(usedBefore)
  })

  // 放在最後：前面所有案例跑完後檢查
  it('不變式：本檔租戶內每一筆購買的已用堂數＝−明細加總', async () => {
    expect(await purchaseInvariantViolations(ctx)).toEqual([])
  })
})
