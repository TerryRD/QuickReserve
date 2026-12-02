import { describe, expect, it } from 'vitest'
import {
  LEAVE_RESCHEDULE_RANGE_DAYS,
  leaveSlotRange,
  toLeaveSlotOptions,
} from '@/app/(customer)/my-bookings/leave-slots'
import { toLeaveSubmitResult } from '@/app/(customer)/my-bookings/leave-action-result'
import {
  toLeaveRequestViews,
  type LeaveRequestRow,
} from '@/app/(customer)/my-bookings/[bookingId]/leave-request-views'

describe('請假對話框的時段範圍', () => {
  it('固定 14 天（terry 2026-11-30 決定），只定義一次', () => {
    expect(LEAVE_RESCHEDULE_RANGE_DAYS).toBe(14)
  })
  it('從現在起算 LEAVE_RESCHEDULE_RANGE_DAYS 天', () => {
    const now = new Date('2026-12-02T12:00:00.000Z')
    const { from, to } = leaveSlotRange(now)
    expect(from).toBe(now.toISOString())
    expect(new Date(to).getTime() - now.getTime()).toBe(
      LEAVE_RESCHEDULE_RANGE_DAYS * 24 * 3600 * 1000,
    )
  })
})

describe('toLeaveSlotOptions', () => {
  const row = (id: string, max: number, taken: number) => ({
    id,
    start_at: '2026-12-04T10:00:00Z',
    end_at: '2026-12-04T11:00:00Z',
    max_capacity: max,
    taken,
  })
  it('排除原時段與額滿的；一對一不顯示剩餘名額，團班顯示剩幾位', () => {
    expect(
      toLeaveSlotOptions(
        [row('orig', 1, 0), row('a', 1, 0), row('b', 4, 1), row('c', 2, 2)],
        'orig',
      ),
    ).toEqual([
      { id: 'a', startAt: '2026-12-04T10:00:00Z', endAt: '2026-12-04T11:00:00Z', remaining: null },
      { id: 'b', startAt: '2026-12-04T10:00:00Z', endAt: '2026-12-04T11:00:00Z', remaining: 3 },
    ])
  })
  it('資料列不完整 → 丟錯（由呼叫端當成讀取失敗，不當成沒有時段）', () => {
    expect(() => toLeaveSlotOptions([{ id: 'a' } as never], 'orig')).toThrow()
  })
})

describe('toLeaveSubmitResult（送出被擋時對話框顯示原因、內容保留）', () => {
  it('成功', () => {
    expect(toLeaveSubmitResult({ data: { ok: true } })).toEqual({ ok: true })
  })
  it('伺服器回白話訊息 → 原樣顯示', () => {
    expect(toLeaveSubmitResult({ serverError: { message: '這個時段名額已滿' } })).toEqual({
      ok: false,
      message: '這個時段名額已滿',
    })
  })
  it('輸入檢查沒過 → 請確認請假原因', () => {
    expect(toLeaveSubmitResult({ validationErrors: { reason: ['x'] } })).toEqual({
      ok: false,
      message: '請確認請假原因後再送出',
    })
  })
  it('沒有回應、或伺服器訊息是空的 → 通用訊息', () => {
    expect(toLeaveSubmitResult(undefined)).toEqual({ ok: false, message: '操作失敗，請稍後再試' })
    expect(toLeaveSubmitResult({ serverError: {} })).toEqual({
      ok: false,
      message: '操作失敗，請稍後再試',
    })
  })
})

describe('toLeaveRequestViews（明細頁的請假申請區塊）', () => {
  const base: LeaveRequestRow = {
    id: 'r1',
    status: 'pending',
    reason: '臨時要加班',
    requested_slot_id: 's1',
    handled_at: null,
    handle_note: null,
    handled_by_system: false,
    created_at: '2026-12-02T13:40:00Z',
    requested_slot: { id: 's1', start_at: '2026-12-06T06:00:00Z', end_at: '2026-12-06T07:00:00Z' },
  }
  it('新到舊；帶出想改去的時段；同意改期才帶新預約連結', () => {
    const views = toLeaveRequestViews(
      [
        { ...base, id: 'old', status: 'withdrawn', created_at: '2026-12-01T00:00:00Z' },
        { ...base, id: 'new', status: 'approved_reschedule', handled_at: '2026-12-02T14:05:00Z' },
      ],
      [],
      '/my-bookings/nb',
    )
    expect(views.map((v) => v.id)).toEqual(['new', 'old'])
    expect(views[0]!.newBookingHref).toBe('/my-bookings/nb')
    expect(views[1]!.newBookingHref).toBeNull()
    expect(views[0]!.requestedSlot).toEqual({
      id: 's1',
      startAt: '2026-12-06T06:00:00Z',
      endAt: '2026-12-06T07:00:00Z',
    })
  })
  it('失效原因取自歷程 leave_request.voided；不認得的原因不帶', () => {
    const [v] = toLeaveRequestViews(
      [{ ...base, status: 'void' }],
      [{ subjectId: 'r1', detail: { cause: 'booking_cancelled' } }],
      null,
    )
    expect(v!.voidCause).toBe('booking_cancelled')
    const [w] = toLeaveRequestViews(
      [{ ...base, status: 'void' }],
      [{ subjectId: 'r1', detail: { cause: 'xyz' } }],
      null,
    )
    expect(w!.voidCause).toBeNull()
  })
  it('不認得的狀態不顯示（不把代碼露出來）', () => {
    expect(toLeaveRequestViews([{ ...base, status: 'weird' }], [], null)).toEqual([])
  })
})

describe('請假送出失敗的訊息（改期口吻的代碼換成請假的說法）', () => {
  it('只覆寫語氣不合的 4 個代碼；其餘原樣（含代碼）', async () => {
    const { LEAVE_SUBMIT_ERROR_OVERRIDES, toLeaveSubmitError } =
      await import('@/app/(customer)/my-bookings/leave-error-messages')
    const { AppError } = await import('@/lib/errors')
    expect(Object.keys(LEAVE_SUBMIT_ERROR_OVERRIDES).sort()).toEqual(
      [
        'CROSS_TENANT',
        'LATE_CANCEL_NO_REBOOK',
        'PURCHASE_EXPIRES_BEFORE_CLASS',
        'SLOT_PAST',
      ].sort(),
    )
    const replaced = toLeaveSubmitError(new AppError('SLOT_PAST', '這個時段已經過了'))
    expect(replaced.code).toBe('SLOT_PAST')
    expect(replaced.message).toContain('不附時段直接送出')
    const kept = new AppError('SLOT_FULL', '這個時段名額已滿')
    expect(toLeaveSubmitError(kept)).toBe(kept)
    const unknown = new AppError('UNKNOWN', '操作失敗，請稍後再試')
    expect(toLeaveSubmitError(unknown).message).toBe('操作失敗，請稍後再試')
  })
  it('10 種「想改去的時段」代碼在 booking-rpc-errors 都有對照', async () => {
    const { BOOKING_RPC_ERROR_MESSAGE } = await import('@/lib/booking-rpc-errors')
    for (const code of [
      'SAME_SLOT',
      'SLOT_NOT_FOUND',
      'SLOT_UNAVAILABLE',
      'CROSS_TENANT',
      'SERVICE_MISMATCH',
      'SLOT_PAST',
      'SLOT_FULL',
      'ALREADY_BOOKED',
      'LATE_CANCEL_NO_REBOOK',
      'PURCHASE_EXPIRES_BEFORE_CLASS',
    ])
      expect(Object.hasOwn(BOOKING_RPC_ERROR_MESSAGE, code)).toBe(true)
  })
})
