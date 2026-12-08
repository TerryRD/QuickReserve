// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LEAVE_RESCHEDULE_RANGE_DAYS } from '@/app/(customer)/my-bookings/leave-slots'

/**
 * 學員的請假申請動作（計畫任務 18 Step 4）：
 *   submitLeaveRequestAction：送出成功才發通知；被擋時回白話訊息、不發通知
 *   withdrawLeaveRequestAction：撤回
 *   listLeaveSlotOptionsAction：想改去的時段；讀取失敗回錯誤（不是空陣列）
 */
const requireSession = vi.fn()
const createSupabaseServerClient = vi.fn()
const revalidatePath = vi.fn()
const notifyLeaveSubmitted = vi.fn()

vi.mock('@/lib/auth/get-session', () => ({ requireSession: () => requireSession() }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => createSupabaseServerClient(),
  createSupabaseAdminClient: vi.fn(),
}))
vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
  revalidateTag: vi.fn(),
}))
vi.mock('@/lib/notify-leave', () => ({
  notifyLeaveSubmitted: (...args: unknown[]) => notifyLeaveSubmitted(...args),
}))

const BOOKING_ID = '11111111-1111-4111-8111-111111111111'
const SLOT_ID = '22222222-2222-4222-8222-222222222222'
const OTHER_SLOT_ID = '33333333-3333-4333-8333-333333333333'
const REQUEST_ID = '44444444-4444-4444-8444-444444444444'
const TENANT_ID = '55555555-5555-4555-8555-555555555555'
const SERVICE_ID = '66666666-6666-4666-8666-666666666666'

type Result = { data: unknown; error: { message: string } | null }

function query(result: Result) {
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'in', 'order', 'limit']) q[m] = vi.fn(() => q)
  q.maybeSingle = vi.fn(async () => result)
  return q
}

function withDb(opts: { rpc?: Result; booking?: Result }) {
  const rpc = vi.fn(async () => opts.rpc ?? { data: null, error: null })
  const from = vi.fn(() => query(opts.booking ?? { data: null, error: null }))
  createSupabaseServerClient.mockResolvedValue({ rpc, from })
  return { rpc, from }
}

async function load() {
  return import('@/app/(customer)/my-bookings/leave-actions')
}

beforeEach(() => {
  for (const f of [
    requireSession,
    createSupabaseServerClient,
    revalidatePath,
    notifyLeaveSubmitted,
  ])
    f.mockReset()
  requireSession.mockResolvedValue({ userId: 'cust-1' })
})

describe('送出請假申請 submitLeaveRequestAction', () => {
  it('成功 → 呼叫 submit_leave_request（原因去頭尾空白、附時段），發通知、更新我的預約', async () => {
    const { rpc } = withDb({ rpc: { data: { id: REQUEST_ID, status: 'pending' }, error: null } })
    const { submitLeaveRequestAction } = await load()
    const res = await submitLeaveRequestAction({
      bookingId: BOOKING_ID,
      reason: '　臨時要加班 \n',
      requestedSlotId: OTHER_SLOT_ID,
    })
    expect(res?.data).toEqual({ ok: true })
    expect(rpc).toHaveBeenCalledWith('submit_leave_request', {
      p_booking_id: BOOKING_ID,
      p_reason: '臨時要加班',
      p_requested_slot_id: OTHER_SLOT_ID,
    })
    expect(notifyLeaveSubmitted).toHaveBeenCalledWith(REQUEST_ID)
    expect(revalidatePath).toHaveBeenCalledWith('/my-bookings', 'layout')
  })

  it('不附時段 → 不帶 p_requested_slot_id', async () => {
    const { rpc } = withDb({ rpc: { data: { id: REQUEST_ID }, error: null } })
    const { submitLeaveRequestAction } = await load()
    await submitLeaveRequestAction({ bookingId: BOOKING_ID, reason: '發燒', requestedSlotId: null })
    expect(rpc).toHaveBeenCalledWith('submit_leave_request', {
      p_booking_id: BOOKING_ID,
      p_reason: '發燒',
      p_requested_slot_id: undefined,
    })
  })

  // 送出時資料庫會再檢查想改去的時段（之後會多回改期既有的代碼），每一種都經 booking-rpc-errors 轉成白話
  it.each([
    ['LEAVE_SLOT_INVALID', '想改去的時段已經無法預約，請重新選擇或不附時段'],
    // 想改去的時段被擋的 10 種代碼：全部換成請假對話框的說法（2026-12-02 起其餘 6 種也覆寫）
    ['SAME_SLOT', '想改去的時段跟原本的是同一個，請改選別的時段，或不附時段直接送出'],
    ['SLOT_NOT_FOUND', '找不到想改去的時段，請改選別的時段，或不附時段直接送出'],
    ['SLOT_UNAVAILABLE', '想改去的時段已經額滿或關閉，請改選別的時段，或不附時段直接送出'],
    ['SERVICE_MISMATCH', '想改去的時段是不同的課程，請改選別的時段，或不附時段直接送出'],
    ['SLOT_FULL', '想改去的時段名額已滿，請改選別的時段，或不附時段直接送出'],
    ['ALREADY_BOOKED', '您已經預約了想改去的時段，請改選別的時段，或不附時段直接送出'],
    ['SLOT_PAST', '想改去的時段已經開始或過了，請改選別的時段，或不附時段直接送出'],
    ['CROSS_TENANT', '想改去的時段不是這位教練的，請改選別的時段，或不附時段直接送出'],
    [
      'LATE_CANCEL_NO_REBOOK',
      '您在想改去的時段有臨時取消的紀錄，不能再約這個時段，請改選別的時段，或不附時段直接送出',
    ],
    [
      'PURCHASE_EXPIRES_BEFORE_CLASS',
      '想改去的時段在您的堂數到期日之後，請改選到期日之前的時段，或不附時段直接送出',
    ],
    ['LEAVE_ALREADY_PENDING', '這筆預約已經有一筆審核中的請假申請'],
    ['LEAVE_ALREADY_REJECTED', '教練已回覆不同意，這筆預約無法再送請假申請'],
    ['LEAVE_NOT_NEEDED', '這筆預約目前可以直接取消或改期，不需要送請假申請'],
  ])('被擋（%s）→ 白話訊息，不發通知、不更新畫面', async (code, message) => {
    withDb({ rpc: { data: null, error: { message: code } } })
    const { submitLeaveRequestAction } = await load()
    const res = await submitLeaveRequestAction({
      bookingId: BOOKING_ID,
      reason: '臨時要加班',
      requestedSlotId: OTHER_SLOT_ID,
    })
    expect(res?.data).toBeUndefined()
    expect(res?.serverError).toMatchObject({ code, message })
    expect(notifyLeaveSubmitted).not.toHaveBeenCalled()
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it('對照不到的新代碼 → 通用訊息（不顯示代碼）', async () => {
    withDb({ rpc: { data: null, error: { message: 'SOME_FUTURE_CODE' } } })
    const { submitLeaveRequestAction } = await load()
    const res = await submitLeaveRequestAction({ bookingId: BOOKING_ID, reason: '有事' })
    expect(res?.serverError?.message).toBe('操作失敗，請稍後再試')
    expect(notifyLeaveSubmitted).not.toHaveBeenCalled()
  })

  it.each([
    ['空白', '   '],
    ['只有全形空白與換行', '　\n　'],
    ['超過 500 字', '假'.repeat(501)],
  ])('原因%s → 擋下，不呼叫資料庫', async (_label, reason) => {
    const { rpc } = withDb({})
    const { submitLeaveRequestAction } = await load()
    const res = await submitLeaveRequestAction({ bookingId: BOOKING_ID, reason })
    expect(res?.validationErrors).toBeDefined()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('原因剛好 500 字 → 可以送', async () => {
    const { rpc } = withDb({ rpc: { data: { id: REQUEST_ID }, error: null } })
    const { submitLeaveRequestAction } = await load()
    const res = await submitLeaveRequestAction({ bookingId: BOOKING_ID, reason: '假'.repeat(500) })
    expect(res?.data).toEqual({ ok: true })
    expect(rpc).toHaveBeenCalledTimes(1)
  })
})

describe('撤回請假申請 withdrawLeaveRequestAction', () => {
  it('成功 → 呼叫 withdraw_leave_request、更新我的預約', async () => {
    const { rpc } = withDb({ rpc: { data: { id: REQUEST_ID, status: 'withdrawn' }, error: null } })
    const { withdrawLeaveRequestAction } = await load()
    const res = await withdrawLeaveRequestAction({ requestId: REQUEST_ID })
    expect(res?.data).toEqual({ ok: true })
    expect(rpc).toHaveBeenCalledWith('withdraw_leave_request', { p_request_id: REQUEST_ID })
    expect(revalidatePath).toHaveBeenCalledWith('/my-bookings', 'layout')
  })

  it('教練已經處理（不在審核中）→ 白話訊息，不更新畫面', async () => {
    withDb({ rpc: { data: null, error: { message: 'INVALID_STATE' } } })
    const { withdrawLeaveRequestAction } = await load()
    const res = await withdrawLeaveRequestAction({ requestId: REQUEST_ID })
    expect(res?.serverError?.message).toBe('這筆預約目前的狀態無法進行這個操作')
    expect(revalidatePath).not.toHaveBeenCalled()
  })
})

describe('想改去的時段 listLeaveSlotOptionsAction', () => {
  const booking = {
    data: { id: BOOKING_ID, tenant_id: TENANT_ID, service_id: SERVICE_ID, slot_id: SLOT_ID },
    error: null,
  }

  it(`查同一位教練、同一個服務、接下來 ${LEAVE_RESCHEDULE_RANGE_DAYS} 天的時段，排除原時段`, async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-02T12:00:00.000Z'))
    try {
      const { rpc } = withDb({
        booking,
        rpc: {
          data: [
            {
              id: SLOT_ID,
              start_at: '2026-12-03T11:00:00Z',
              end_at: '2026-12-03T12:00:00Z',
              max_capacity: 1,
              taken: 0,
            },
            {
              id: OTHER_SLOT_ID,
              start_at: '2026-12-04T10:00:00Z',
              end_at: '2026-12-04T11:00:00Z',
              max_capacity: 4,
              taken: 1,
            },
          ],
          error: null,
        },
      })
      const { listLeaveSlotOptionsAction } = await load()
      const res = await listLeaveSlotOptionsAction({ bookingId: BOOKING_ID })
      expect(rpc).toHaveBeenCalledWith('public_bookable_slots', {
        p_tenant_id: TENANT_ID,
        p_service_id: SERVICE_ID,
        p_from: '2026-12-02T12:00:00.000Z',
        p_to: '2026-12-16T12:00:00.000Z',
      })
      expect(res?.data?.slots).toEqual([
        {
          id: OTHER_SLOT_ID,
          startAt: '2026-12-04T10:00:00Z',
          endAt: '2026-12-04T11:00:00Z',
          remaining: 3,
        },
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('查到 0 個時段 → 回空陣列（合法結果）', async () => {
    withDb({ booking, rpc: { data: [], error: null } })
    const { listLeaveSlotOptionsAction } = await load()
    const res = await listLeaveSlotOptionsAction({ bookingId: BOOKING_ID })
    expect(res?.data?.slots).toEqual([])
  })

  it.each([
    ['時段查詢失敗', { booking, rpc: { data: null, error: { message: 'boom' } } }],
    ['時段資料不完整', { booking, rpc: { data: [{ id: OTHER_SLOT_ID }], error: null } }],
    ['讀不到預約', { booking: { data: null, error: { message: 'boom' } } }],
  ])('%s → 回錯誤，不是空陣列', async (_label, db) => {
    withDb(db as never)
    const { listLeaveSlotOptionsAction } = await load()
    const res = await listLeaveSlotOptionsAction({ bookingId: BOOKING_ID })
    expect(res?.data).toBeUndefined()
    expect(res?.serverError?.message).toBe('目前無法取得可以改去的時段，請稍後再試')
  })

  it('不是自己的預約 → 找不到這筆預約', async () => {
    const { rpc } = withDb({ booking: { data: null, error: null } })
    const { listLeaveSlotOptionsAction } = await load()
    const res = await listLeaveSlotOptionsAction({ bookingId: BOOKING_ID })
    expect(res?.serverError?.message).toBe('找不到這筆預約')
    expect(rpc).not.toHaveBeenCalled()
  })
})
