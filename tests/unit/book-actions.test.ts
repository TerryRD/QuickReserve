// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { publicSlotsTag } from '@/lib/cache-tags'

/**
 * 學員端的預約、改期、取消動作（計畫任務 18，第 2 階段的新回傳與新錯誤代碼）：
 *   createBookingAction：book_with_purchase 回 slot_formed 為 true 才發成班通知；改期只發一次改期通知
 *   cancelMyBookingAction：回傳的堂數結果以歷程為準（退不了不可顯示成「不退回」）
 */
const requireSession = vi.fn()
const createSupabaseServerClient = vi.fn()
const revalidatePath = vi.fn()
const revalidateTag = vi.fn()
const redirect = vi.fn()
const notifyBookingChange = vi.fn()
const notifySlotFormed = vi.fn()
const notifyRescheduled = vi.fn()

vi.mock('@/lib/auth/get-session', () => ({ requireSession: () => requireSession() }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => createSupabaseServerClient(),
  createSupabaseAdminClient: vi.fn(),
}))
vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
  revalidateTag: (...args: unknown[]) => revalidateTag(...args),
}))
vi.mock('next/navigation', () => ({ redirect: (...args: unknown[]) => redirect(...args) }))
vi.mock('@/lib/notify-booking', () => ({
  notifyBookingChange: (...args: unknown[]) => notifyBookingChange(...args),
  notifySlotFormed: (...args: unknown[]) => notifySlotFormed(...args),
  notifyRescheduled: (...args: unknown[]) => notifyRescheduled(...args),
}))
vi.mock('@/lib/notify-checkin', () => ({ notifyCheckinDone: vi.fn() }))

const SLOT_ID = '11111111-1111-4111-8111-111111111111'
const BOOKING_ID = '22222222-2222-4222-8222-222222222222'
const OLD_BOOKING_ID = '33333333-3333-4333-8333-333333333333'
const TENANT_ID = '44444444-4444-4444-8444-444444444444'
const PURCHASE_ID = '55555555-5555-4555-8555-555555555555'

type Result = { data: unknown; error: { message: string } | null }

/** 可串接的查詢：每個方法回傳自己，await 或 maybeSingle 時回 result */
function query(result: Result) {
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'in', 'order', 'limit', 'neq']) q[m] = vi.fn(() => q)
  q.maybeSingle = vi.fn(async () => result)
  q.then = (ok: (v: Result) => unknown, fail: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, fail)
  return q
}

function withDb(opts: { rpc: Result; tables?: Record<string, Result> }) {
  const rpc = vi.fn(async () => opts.rpc)
  const from = vi.fn((table: string) => query(opts.tables?.[table] ?? { data: null, error: null }))
  createSupabaseServerClient.mockResolvedValue({ rpc, from })
  return { rpc, from }
}

async function load() {
  return import('@/app/book/[slotId]/actions')
}

beforeEach(() => {
  for (const f of [
    requireSession,
    createSupabaseServerClient,
    revalidatePath,
    revalidateTag,
    redirect,
    notifyBookingChange,
    notifySlotFormed,
    notifyRescheduled,
  ])
    f.mockReset()
  requireSession.mockResolvedValue({ userId: 'cust-1' })
  // 與 Next.js 相同：redirect 會丟出導頁用的例外，後面的程式不會再執行
  redirect.mockImplementation((url: string) => {
    throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${url};307;` })
  })
})

/** 執行動作；導頁（redirect 丟出的例外）視為正常結束 */
async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn()
  } catch (e) {
    if ((e as { digest?: string }).digest?.startsWith('NEXT_REDIRECT')) return undefined
    throw e
  }
}

const slotRow = { availability_slots: { data: { tenant_id: TENANT_ID }, error: null } }

describe('預約 createBookingAction', () => {
  it('這次預約剛好成班（slot_formed = true）→ 發成班通知，並發預約成立通知', async () => {
    const { rpc } = withDb({
      rpc: {
        data: [{ booking_id: BOOKING_ID, booking_status: 'confirmed', slot_formed: true }],
        error: null,
      },
      tables: slotRow,
    })
    const { createBookingAction } = await load()
    await run(() => createBookingAction({ slotId: SLOT_ID, purchaseId: PURCHASE_ID }))
    expect(rpc).toHaveBeenCalledWith('book_with_purchase', {
      p_slot_id: SLOT_ID,
      p_customer_id: 'cust-1',
      p_customer_notes: undefined,
      p_purchase_id: PURCHASE_ID,
    })
    expect(notifySlotFormed).toHaveBeenCalledTimes(1)
    expect(notifySlotFormed).toHaveBeenCalledWith(SLOT_ID)
    expect(notifyBookingChange).toHaveBeenCalledWith(BOOKING_ID, 'created', 'cust-1')
    expect(revalidateTag).toHaveBeenCalledWith(publicSlotsTag(TENANT_ID))
    expect(redirect).toHaveBeenCalledWith(`/my-bookings?booked=${BOOKING_ID}`)
  })

  it.each([
    ['slot_formed = false（還沒成班，或早就成班過）', false],
    ['沒有 slot_formed 欄位（SQL 執行前的舊回傳）', undefined],
  ])('%s → 不發成班通知', async (_label, slotFormed) => {
    withDb({
      rpc: {
        data: [{ booking_id: BOOKING_ID, booking_status: 'confirmed', slot_formed: slotFormed }],
        error: null,
      },
      tables: slotRow,
    })
    const { createBookingAction } = await load()
    await run(() => createBookingAction({ slotId: SLOT_ID }))
    expect(notifySlotFormed).not.toHaveBeenCalled()
    expect(notifyBookingChange).toHaveBeenCalledWith(BOOKING_ID, 'created', 'cust-1')
  })

  it('堂數到期日早於上課時間被擋 → 白話訊息，不通知、不導頁', async () => {
    withDb({
      rpc: { data: null, error: { message: 'PURCHASE_EXPIRES_BEFORE_CLASS' } },
      tables: slotRow,
    })
    const { createBookingAction } = await load()
    const res = await createBookingAction({ slotId: SLOT_ID, purchaseId: PURCHASE_ID })
    expect(res?.serverError).toMatchObject({
      code: 'PURCHASE_EXPIRES_BEFORE_CLASS',
      message: '這堂課的上課時間晚於堂數的到期日，請選到期日之前的時段',
    })
    expect(res?.serverError?.message).not.toMatch(/[A-Z_]{4,}/)
    expect(notifySlotFormed).not.toHaveBeenCalled()
    expect(notifyBookingChange).not.toHaveBeenCalled()
    expect(redirect).not.toHaveBeenCalled()
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it('資料庫沒有回傳任何列 → 通用失敗訊息', async () => {
    withDb({ rpc: { data: [], error: null }, tables: slotRow })
    const { createBookingAction } = await load()
    const res = await createBookingAction({ slotId: SLOT_ID })
    expect(res?.serverError).toMatchObject({ message: '操作失敗，請稍後再試' })
    expect(redirect).not.toHaveBeenCalled()
  })

  it.each([
    ['時段不是 uuid', { slotId: 'abc' }],
    ['備註超過 500 字', { slotId: SLOT_ID, customerNotes: '字'.repeat(501) }],
    ['改期來源不是 uuid', { slotId: SLOT_ID, rescheduleFrom: 'x' }],
  ])('輸入檢查：%s → 擋下，不呼叫資料庫', async (_label, input) => {
    const { rpc } = withDb({ rpc: { data: null, error: null } })
    const { createBookingAction } = await load()
    const res = await createBookingAction(input as never)
    expect(res?.validationErrors).toBeDefined()
    expect(rpc).not.toHaveBeenCalled()
    expect(requireSession).not.toHaveBeenCalled()
  })
})

describe('改期（createBookingAction 帶 rescheduleFrom）', () => {
  it('成功 → 只發一次改期通知（不再拆成取消＋新預約兩則），導到我的預約', async () => {
    const { rpc } = withDb({ rpc: { data: { id: BOOKING_ID }, error: null }, tables: slotRow })
    const { createBookingAction } = await load()
    await run(() => createBookingAction({ slotId: SLOT_ID, rescheduleFrom: OLD_BOOKING_ID }))
    expect(rpc).toHaveBeenCalledWith('reschedule_booking', {
      p_old_booking_id: OLD_BOOKING_ID,
      p_new_slot_id: SLOT_ID,
    })
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(notifyRescheduled).toHaveBeenCalledTimes(1)
    expect(notifyRescheduled).toHaveBeenCalledWith(BOOKING_ID, 'customer')
    expect(notifyBookingChange).not.toHaveBeenCalled()
    expect(redirect).toHaveBeenCalledWith(`/my-bookings?rescheduled=${BOOKING_ID}`)
  })

  it.each([
    ['PAST_CANCEL_DEADLINE', '已過取消期限，無法自己取消或改期。請改送請假申請，由教練決定'],
    ['GROUP_MIN_LOCKED', '這堂課目前剛好達到開班人數，取消或改期需要教練同意。請改送請假申請'],
    ['PURCHASE_EXPIRES_BEFORE_CLASS', '這堂課的上課時間晚於堂數的到期日，請選到期日之前的時段'],
  ])('被擋（%s）→ 白話訊息，不通知', async (code, message) => {
    withDb({ rpc: { data: null, error: { message: code } }, tables: slotRow })
    const { createBookingAction } = await load()
    const res = await createBookingAction({ slotId: SLOT_ID, rescheduleFrom: OLD_BOOKING_ID })
    expect(res?.serverError).toMatchObject({ code, message })
    expect(notifyRescheduled).not.toHaveBeenCalled()
    expect(redirect).not.toHaveBeenCalled()
  })
})

describe('取消 cancelMyBookingAction', () => {
  const bookingRow = { data: { tenant_id: TENANT_ID }, error: null }

  it('一般退回 → 回傳已退回 1 堂', async () => {
    withDb({
      rpc: { data: { class_disposition: 'refunded', cancel_category: 'customer' }, error: null },
      tables: {
        bookings: bookingRow,
        activity_log: {
          data: [{ event: 'booking.cancelled', detail: { refund_result: 'returned' } }],
          error: null,
        },
      },
    })
    const { cancelMyBookingAction } = await load()
    const res = await cancelMyBookingAction({ bookingId: BOOKING_ID, reason: ' 生病 ' })
    expect(res?.data?.outcome).toEqual({ kind: 'refunded', text: '已退回 1 堂' })
    expect(notifyBookingChange).toHaveBeenCalledWith(BOOKING_ID, 'cancelled', 'cust-1')
  })

  it('退不了（不退回＋歷程有 booking.refund_failed）→ 回傳要聯絡教練的那一句', async () => {
    withDb({
      rpc: { data: { class_disposition: 'forfeited', cancel_category: 'customer' }, error: null },
      tables: {
        bookings: bookingRow,
        activity_log: { data: [{ event: 'booking.refund_failed', detail: {} }], error: null },
      },
    })
    const { cancelMyBookingAction } = await load()
    const res = await cancelMyBookingAction({ bookingId: BOOKING_ID, reason: '生病' })
    expect(res?.data?.outcome).toEqual({
      kind: 'refund_failed',
      text: '這堂課的堂數沒有退回，請聯絡教練。',
    })
  })

  it('讀不到歷程 → 堂數結果是 unknown（不當成已退回或不退回）', async () => {
    withDb({
      rpc: { data: { class_disposition: 'refunded', cancel_category: 'customer' }, error: null },
      tables: { bookings: bookingRow, activity_log: { data: null, error: { message: 'boom' } } },
    })
    const { cancelMyBookingAction } = await load()
    const res = await cancelMyBookingAction({ bookingId: BOOKING_ID, reason: '生病' })
    expect(res?.data?.outcome.kind).toBe('unknown')
  })

  it('過了取消期限（開著舊畫面）→ 白話訊息請改送請假申請，不通知', async () => {
    withDb({
      rpc: { data: null, error: { message: 'PAST_CANCEL_DEADLINE' } },
      tables: { bookings: bookingRow },
    })
    const { cancelMyBookingAction } = await load()
    const res = await cancelMyBookingAction({ bookingId: BOOKING_ID, reason: '生病' })
    expect(res?.serverError?.message).toContain('請改送請假申請')
    expect(notifyBookingChange).not.toHaveBeenCalled()
  })
})
