// @vitest-environment node
// 預約流程改版 v2 第 2 階段・任務 13：取消與改期規則（P2 T13-1 ～ T13-13，另加併發）
// 對應 supabase/migrations/20261203100200_bfv2_p2_booking_functions.sql
//   （cancel_booking、reschedule_booking、reschedule_booking_core）與 20261203100300（submit_leave_request、void）
//
// ★ 會寫入資料：連的是 .env.local 指向的共用正式庫，只建立與清掉自己的租戶（setupBfv2／teardownBfv2）。
// ★ 要等第 2 階段 SQL（20261203100000～20261203100300）執行後才能跑；之前跑會全紅。
// ★ 不可與其他整合測試或 e2e 同時跑（Supabase 登入有頻率上限；有併發案例）。
// 登入身分：owner、staffA、customer、otherCustomer（第三位學員不登入，由 service role 代為預約）。
//
// 時間的做法：
//   「已過取消期限」一律只把預約上存的期限（cancel_deadline_at）改到過去，時段仍在一週後。
//   cancel_booking／reschedule_booking 讀的是預約上的期限，而且時段離開課很遠，不會被正式庫的排程
//   （未成班自動取消、請假逾時）處理到。
//   「剛好等於期限」在正式庫無法精準製造（now() 是交易當下的時間），改成「期限在資料庫時間幾秒之後 → 可取消」
//   與「期限在資料庫時間 1 秒之前 → 被擋」兩邊夾住；精準相等的情況由 tests/db 的本機模擬庫檢查。
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  activityFor,
  activityForSubject,
  admin,
  book,
  dbClockSkewMs,
  getBooking,
  getLeave,
  getSlot,
  ledgerRows,
  makeExtraCustomer,
  makePendingBooking,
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

/** 學員的已確認預約，預約上存的取消期限改到 1 小時前（時段仍在一週後） */
async function bookSoloPastDeadline(memberId = ctx.owner.memberId) {
  const r = await bookSolo(memberId)
  await setBookingDeadline(r.bookingId, new Date(Date.now() - HOUR_MS))
  return r
}

/** 團班：customer（登入）＋ otherCustomer／third（依 who 決定）預約；回傳 customer 那筆 */
async function groupWith(others: Array<'other' | 'third'>) {
  const slotId = await slot(ctx.groupServiceId)
  const mine = await book(ctx.customer.client, {
    slotId,
    customerId: ctx.customer.userId,
    purchaseId: p.custGroup,
  })
  const ids: Record<string, string> = { customer: mine.bookingId }
  for (const w of others) {
    const r =
      w === 'other'
        ? await book(ctx.otherCustomer.client, {
            slotId,
            customerId: ctx.otherCustomer.userId,
            purchaseId: p.otherGroup,
          })
        : await book(admin, { slotId, customerId: third.userId, purchaseId: p.thirdGroup })
    ids[w] = r.bookingId
  }
  return { slotId, ids }
}

/** 預約、明細、已用堂數、歷程的快照（驗「被擋下後全部不變」） */
async function snapshot(bookingId: string, purchaseId: string) {
  return {
    booking: await getBooking(bookingId),
    ledger: (await ledgerRows(purchaseId)).length,
    used: await usedCount(purchaseId),
    activity: (await activityFor(bookingId)).length,
  }
}

describe('bfv2 P2：取消與改期規則', () => {
  beforeAll(async () => {
    ctx = await setupBfv2('p2cr', ['owner', 'staffA', 'customer', 'otherCustomer'])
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

  it('P2 T13-1 學員取消已確認、期限在資料庫時間幾秒之後（期限前）：成功、退回、明細 +1 cancel_refund', async () => {
    const { slotId, bookingId } = await bookSolo()
    const skew = await dbClockSkewMs(slotId)
    await setBookingDeadline(bookingId, new Date(Date.now() + skew + 5_000))
    const usedBefore = await usedCount(p.custSolo)

    const { error } = await ctx.customer.client.rpc('cancel_booking', {
      p_booking_id: bookingId,
      p_reason: '生病',
    })
    expect(error).toBeNull()
    const b = await getBooking(bookingId)
    expect(b).toMatchObject({
      status: 'cancelled',
      cancel_category: 'customer',
      class_disposition: 'refunded',
    })
    expect(await usedCount(p.custSolo)).toBe(usedBefore - 1)
    const cancelled = (await activityFor(bookingId)).find((a) => a.event === 'booking.cancelled')!
    expect(cancelled.detail).toMatchObject({ refund_result: 'returned', class_returned: true })
  })

  it('P2 T13-2 期限在資料庫時間 1 秒之前（過期限）：取消與改期都回 PAST_CANCEL_DEADLINE，預約、明細、歷程都不變', async () => {
    const { slotId, bookingId } = await bookSolo()
    const target = await slot(ctx.soloServiceId)
    const skew = await dbClockSkewMs(slotId)
    await setBookingDeadline(bookingId, new Date(Date.now() + skew - 1_000))
    const before = await snapshot(bookingId, p.custSolo)

    const { error: cErr } = await ctx.customer.client.rpc('cancel_booking', {
      p_booking_id: bookingId,
      p_reason: '工作',
    })
    const { error: rErr } = await ctx.customer.client.rpc('reschedule_booking', {
      p_old_booking_id: bookingId,
      p_new_slot_id: target,
    })
    expect([cErr?.message, rErr?.message]).toEqual([
      expect.stringContaining('PAST_CANCEL_DEADLINE'),
      expect.stringContaining('PAST_CANCEL_DEADLINE'),
    ])
    expect(await snapshot(bookingId, p.custSolo)).toEqual(before)
    expect((await getSlot(target)).status).toBe('available')
  })

  it('P2 T13-3 學員取消待確認（fixture 建立）且已過期限：成功、退回', async () => {
    const slotId = await slot(ctx.soloServiceId)
    const bookingId = await makePendingBooking({
      tenantId: ctx.tenantId,
      slotId,
      customerId: ctx.customer.userId,
      purchaseId: p.custSolo,
    })
    await setBookingDeadline(bookingId, new Date(Date.now() - HOUR_MS))
    const usedBefore = await usedCount(p.custSolo)

    const { error } = await ctx.customer.client.rpc('cancel_booking', {
      p_booking_id: bookingId,
      p_reason: '交通',
    })
    expect(error).toBeNull()
    expect(await getBooking(bookingId)).toMatchObject({
      status: 'cancelled',
      cancel_category: 'customer',
      class_disposition: 'refunded',
    })
    expect(await usedCount(p.custSolo)).toBe(usedBefore - 1)
  })

  it('P2 T13-4 團班已成班 2／2，學員取消：GROUP_MIN_LOCKED，預約不變', async () => {
    const { ids } = await groupWith(['third'])
    const before = await snapshot(ids.customer!, p.custGroup)
    const { error } = await ctx.customer.client.rpc('cancel_booking', {
      p_booking_id: ids.customer!,
      p_reason: '生病',
    })
    expect(error?.message).toContain('GROUP_MIN_LOCKED')
    expect(await snapshot(ids.customer!, p.custGroup)).toEqual(before)
  })

  it('P2 T13-5 團班已成班 2／2，學員改期：GROUP_MIN_LOCKED，預約與目標時段不變', async () => {
    const { ids } = await groupWith(['third'])
    const target = await slot(ctx.groupServiceId)
    const before = await snapshot(ids.customer!, p.custGroup)
    const { error } = await ctx.customer.client.rpc('reschedule_booking', {
      p_old_booking_id: ids.customer!,
      p_new_slot_id: target,
    })
    expect(error?.message).toContain('GROUP_MIN_LOCKED')
    expect(await snapshot(ids.customer!, p.custGroup)).toEqual(before)
    expect((await getSlot(target)).status).toBe('available')
  })

  it('P2 T13-6 團班 3／2：學員取消成功（剩 2）、下一位再取消被擋（GROUP_MIN_LOCKED）；未成班 1／2 可自由取消', async () => {
    const { ids } = await groupWith(['other', 'third'])
    const { error: first } = await ctx.customer.client.rpc('cancel_booking', {
      p_booking_id: ids.customer!,
      p_reason: '生病',
    })
    expect(first).toBeNull()
    const { error: second } = await ctx.otherCustomer.client.rpc('cancel_booking', {
      p_booking_id: ids.other!,
      p_reason: '生病',
    })
    expect(second?.message).toContain('GROUP_MIN_LOCKED')
    expect((await getBooking(ids.other!)).status).toBe('confirmed')

    const { ids: alone } = await groupWith([])
    const { error: unformed } = await ctx.customer.client.rpc('cancel_booking', {
      p_booking_id: alone.customer!,
      p_reason: '生病',
    })
    expect(unformed).toBeNull()
    expect((await getBooking(alone.customer!)).status).toBe('cancelled')
  })

  it('P2 T13-7 學員改期成功：新預約已確認、舊預約「改期／轉到新預約」、明細一對、歷程互相連結（via: direct）', async () => {
    const { bookingId: oldId } = await bookSolo()
    const target = await slot(ctx.soloServiceId)
    const usedBefore = await usedCount(p.custSolo)

    const { data, error } = await ctx.customer.client.rpc('reschedule_booking', {
      p_old_booking_id: oldId,
      p_new_slot_id: target,
    })
    expect(error).toBeNull()
    const nb = data as unknown as { id: string; status: string; slot_id: string }
    expect(nb.status).toBe('confirmed')
    expect(nb.slot_id).toBe(target)

    expect(await getBooking(oldId)).toMatchObject({
      status: 'cancelled',
      cancel_category: 'rescheduled',
      class_disposition: 'transferred',
      cancel_actor_role: 'customer',
    })
    expect((await getBooking(nb.id)).rescheduled_from_booking_id).toBe(oldId)

    // 一退一扣在同一個 insert 寫入，created_at 相同、先後不固定，所以比對時不看順序
    const ledger = (await ledgerRows(p.custSolo))
      .filter((r) => r.booking_id === oldId || r.booking_id === nb.id)
      .map((r) => `${r.booking_id === oldId ? 'old' : 'new'} ${r.delta} ${r.reason_code}`)
      .sort()
    expect(ledger).toEqual(['new -1 reschedule_in', 'old -1 booking', 'old 1 reschedule_out'])
    expect(await usedCount(p.custSolo)).toBe(usedBefore)

    const out = (await activityFor(oldId)).find((a) => a.event === 'booking.rescheduled_out')!
    const into = (await activityFor(nb.id)).find((a) => a.event === 'booking.rescheduled_in')!
    expect(out.detail).toMatchObject({ to_booking_id: nb.id, to_slot_id: target, via: 'direct' })
    expect(into.detail).toMatchObject({
      from_booking_id: oldId,
      status: 'confirmed',
      via: 'direct',
    })
    expect((await getSlot(target)).status).toBe('booked')
  })

  it('P2 T13-8 待確認的預約改期（學員、教練）：PENDING_CANNOT_RESCHEDULE，預約不變', async () => {
    const slotId = await slot(ctx.soloServiceId)
    const target = await slot(ctx.soloServiceId)
    const bookingId = await makePendingBooking({
      tenantId: ctx.tenantId,
      slotId,
      customerId: ctx.customer.userId,
      purchaseId: p.custSolo,
    })
    const before = await snapshot(bookingId, p.custSolo)
    const { error: cErr } = await ctx.customer.client.rpc('reschedule_booking', {
      p_old_booking_id: bookingId,
      p_new_slot_id: target,
    })
    const { error: oErr } = await ctx.owner.client.rpc('reschedule_booking', {
      p_old_booking_id: bookingId,
      p_new_slot_id: target,
      p_reason: '幫學員改時間',
    })
    expect([cErr?.message, oErr?.message]).toEqual([
      expect.stringContaining('PENDING_CANNOT_RESCHEDULE'),
      expect.stringContaining('PENDING_CANNOT_RESCHEDULE'),
    ])
    expect(await snapshot(bookingId, p.custSolo)).toEqual(before)
  })

  it('P2 T13-9 開課後 Owner 取消：SLOT_STARTED，預約不變', async () => {
    const { slotId, bookingId } = await bookSolo(ctx.owner.memberId)
    await moveSlot(slotId, -10) // 10 分鐘前開課（本檔 Owner 只有這一個時段落在現在附近）
    const { error } = await ctx.owner.client.rpc('cancel_booking', {
      p_booking_id: bookingId,
      p_reason: '教練臨時有事',
    })
    expect(error?.message).toContain('SLOT_STARTED')
    expect((await getBooking(bookingId)).status).toBe('confirmed')
  })

  it('P2 T13-10 Owner 代改期：已過取消期限仍成功；團班 2／2 仍成功（不受門檻限制）；未填原因 → REASON_REQUIRED', async () => {
    // 已過取消期限
    const late = await bookSoloPastDeadline()
    const t1 = await slot(ctx.soloServiceId)
    const { data: d1, error: e1 } = await ctx.owner.client.rpc('reschedule_booking', {
      p_old_booking_id: late.bookingId,
      p_new_slot_id: t1,
      p_reason: '學員來電請教練改',
    })
    expect(e1).toBeNull()
    expect((d1 as unknown as { status: string }).status).toBe('confirmed')
    expect(await getBooking(late.bookingId)).toMatchObject({
      cancel_category: 'rescheduled',
      cancel_actor_role: 'owner',
      cancel_reason: '學員來電請教練改',
    })

    // 團班已成班 2／2
    const { slotId: g, ids } = await groupWith(['third'])
    const formedAt = (await getSlot(g)).formed_at
    expect(formedAt).not.toBeNull()
    const t2 = await slot(ctx.groupServiceId)
    const { error: e2 } = await ctx.owner.client.rpc('reschedule_booking', {
      p_old_booking_id: ids.customer!,
      p_new_slot_id: t2,
      p_reason: '學員想換時間',
    })
    expect(e2).toBeNull()
    expect((await getBooking(ids.customer!)).cancel_category).toBe('rescheduled')
    expect((await getSlot(g)).formed_at).toBe(formedAt) // 舊時段掉到 1／2，成班時間不撤銷

    // 未填原因（省略、空白）
    const r3 = await bookSolo()
    const t3 = await slot(ctx.soloServiceId)
    for (const reason of [undefined, '   ', '　']) {
      const { error } = await ctx.owner.client.rpc('reschedule_booking', {
        p_old_booking_id: r3.bookingId,
        p_new_slot_id: t3,
        ...(reason === undefined ? {} : { p_reason: reason }),
      })
      expect(error?.message, `原因：${JSON.stringify(reason)}`).toContain('REASON_REQUIRED')
    }
    expect((await getBooking(r3.bookingId)).status).toBe('confirmed')
  })

  it('P2 T13-11 助教代改自己時段的預約到別的成員的時段：成功（取消人身分 staff）；代改別人時段的預約：FORBIDDEN', async () => {
    const own = await bookSolo(ctx.staffA.memberId)
    const toOwner = await slot(ctx.soloServiceId, ctx.owner.memberId)
    const { data, error } = await ctx.staffA.client.rpc('reschedule_booking', {
      p_old_booking_id: own.bookingId,
      p_new_slot_id: toOwner,
      p_reason: '幫學員改時間',
    })
    expect(error).toBeNull()
    expect((data as unknown as { slot_id: string }).slot_id).toBe(toOwner)
    expect((await getBooking(own.bookingId)).cancel_actor_role).toBe('staff')

    const others = await bookSolo(ctx.owner.memberId)
    const toA = await slot(ctx.soloServiceId, ctx.staffA.memberId)
    const { error: forbidden } = await ctx.staffA.client.rpc('reschedule_booking', {
      p_old_booking_id: others.bookingId,
      p_new_slot_id: toA,
      p_reason: '幫學員改時間',
    })
    expect(forbidden?.message).toContain('FORBIDDEN')
    expect((await getBooking(others.bookingId)).status).toBe('confirmed')
  })

  it('P2 T13-12 開課後代改期（Owner）與學員改期：SLOT_STARTED，預約不變', async () => {
    const { slotId, bookingId } = await bookSolo(ctx.staffA.memberId)
    await moveSlot(slotId, -10) // 助教 A 只有這一個時段落在現在附近
    const target = await slot(ctx.soloServiceId)
    const { error: oErr } = await ctx.owner.client.rpc('reschedule_booking', {
      p_old_booking_id: bookingId,
      p_new_slot_id: target,
      p_reason: '補救',
    })
    const { error: cErr } = await ctx.customer.client.rpc('reschedule_booking', {
      p_old_booking_id: bookingId,
      p_new_slot_id: target,
    })
    expect([oErr?.message, cErr?.message]).toEqual([
      expect.stringContaining('SLOT_STARTED'),
      expect.stringContaining('SLOT_STARTED'),
    ])
    expect((await getBooking(bookingId)).status).toBe('confirmed')
  })

  it('P2 T13-13 教練取消有審核中請假申請的預約：申請變已失效（系統處理、歷程 leave_request.voided cause＝booking_cancelled）', async () => {
    const { bookingId } = await bookSoloPastDeadline()
    const { data: req, error: sErr } = await ctx.customer.client.rpc('submit_leave_request', {
      p_booking_id: bookingId,
      p_reason: '家裡有事',
    })
    expect(sErr).toBeNull()
    const requestId = (req as unknown as { id: string }).id

    const { error } = await ctx.owner.client.rpc('cancel_booking', {
      p_booking_id: bookingId,
      p_reason: '教練取消',
    })
    expect(error).toBeNull()
    const lr = await getLeave(requestId)
    expect(lr).toMatchObject({ status: 'void', handled_by: null, handled_by_system: true })
    expect(lr.handled_at).not.toBeNull()
    const voided = (await activityForSubject('leave_request', requestId)).filter(
      (a) => a.event === 'leave_request.voided',
    )
    expect(voided).toHaveLength(1)
    expect(voided[0]!.detail.cause).toBe('booking_cancelled')
  })

  describe('併發（兩個連線同時送，本機模擬庫測不到）', () => {
    it('學員取消與 Owner 代改期同時送同一筆預約：只有一個成功，另一個 INVALID_STATE；資料與勝出的動作一致', async () => {
      const { bookingId } = await bookSolo()
      const target = await slot(ctx.soloServiceId)
      const usedBefore = await usedCount(p.custSolo)

      const [cancel, resched] = await Promise.all([
        ctx.customer.client.rpc('cancel_booking', { p_booking_id: bookingId, p_reason: '生病' }),
        ctx.owner.client.rpc('reschedule_booking', {
          p_old_booking_id: bookingId,
          p_new_slot_id: target,
          p_reason: '幫學員改時間',
        }),
      ])
      const okCount = [cancel.error, resched.error].filter((e) => e === null).length
      expect(okCount).toBe(1)

      const b = await getBooking(bookingId)
      const { data: atTarget } = await admin
        .from('bookings')
        .select('id, status, rescheduled_from_booking_id')
        .eq('slot_id', target)
      if (cancel.error === null) {
        expect(resched.error?.message).toContain('INVALID_STATE')
        expect(b).toMatchObject({ status: 'cancelled', cancel_category: 'customer' })
        expect(atTarget).toEqual([])
        expect(await usedCount(p.custSolo)).toBe(usedBefore - 1)
        expect((await getSlot(target)).status).toBe('available')
      } else {
        expect(cancel.error?.message).toContain('INVALID_STATE')
        expect(b).toMatchObject({ status: 'cancelled', cancel_category: 'rescheduled' })
        expect(atTarget).toEqual([
          { id: expect.any(String), status: 'confirmed', rescheduled_from_booking_id: bookingId },
        ])
        expect(await usedCount(p.custSolo)).toBe(usedBefore)
      }
      expect(await purchaseInvariantViolations(ctx)).toEqual([])
    })

    it('兩位學員同時改期到同一個一對一時段（只剩一個名額）：只有一位成功，另一位 SLOT_UNAVAILABLE 或 SLOT_FULL、原預約不變', async () => {
      const mine = await bookSolo()
      const otherSlot = await slot(ctx.soloServiceId)
      const { bookingId: theirs } = await book(ctx.otherCustomer.client, {
        slotId: otherSlot,
        customerId: ctx.otherCustomer.userId,
        purchaseId: p.otherSolo,
      })
      const target = await slot(ctx.soloServiceId)

      const [a, b] = await Promise.all([
        ctx.customer.client.rpc('reschedule_booking', {
          p_old_booking_id: mine.bookingId,
          p_new_slot_id: target,
        }),
        ctx.otherCustomer.client.rpc('reschedule_booking', {
          p_old_booking_id: theirs,
          p_new_slot_id: target,
        }),
      ])
      const failed = [a, b].filter((r) => r.error !== null)
      expect(failed).toHaveLength(1)
      expect(failed[0]!.error!.message).toMatch(/SLOT_UNAVAILABLE|SLOT_FULL/)
      const loserId = a.error ? mine.bookingId : theirs
      expect((await getBooking(loserId)).status).toBe('confirmed')

      const { data: atTarget } = await admin
        .from('bookings')
        .select('id')
        .eq('slot_id', target)
        .neq('status', 'cancelled')
      expect(atTarget).toHaveLength(1)
      expect((await getSlot(target)).status).toBe('booked')
    })
  })

  // 放在最後：前面所有案例跑完後檢查
  it('不變式：本檔租戶內每一筆購買的已用堂數＝−明細加總', async () => {
    expect(await purchaseInvariantViolations(ctx)).toEqual([])
  })
})
