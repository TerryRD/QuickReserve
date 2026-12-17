import { describe, expect, it } from 'vitest'
import {
  NO_SLOT_REASON,
  needsTakenCount,
  requestedSlotState,
  rescheduleChoice,
  toLeaveRequestView,
  voidCauseFromTimeline,
  type LeaveRequestRow,
  type RequestedSlotRow,
} from '@/app/(tenant)/bookings/[bookingId]/leave-request-view'

// 教練端明細頁請假區塊的純函式（示意圖 M8）：時段狀況、「同意改期」能不能選、資料庫列 → 顯示用資料

const NOW = new Date('2026-12-02T08:00:00.000Z')
// 12/05（六）14:00–15:00（台灣時間）
const SLOT_START = '2026-12-05T06:00:00.000Z'
const SLOT_END = '2026-12-05T07:00:00.000Z'

function slot(over: Partial<RequestedSlotRow> = {}): RequestedSlotRow {
  return {
    id: 'slot-req',
    start_at: SLOT_START,
    end_at: SLOT_END,
    member_id: 'm-owner',
    status: 'available',
    services: { max_capacity: 1 },
    ...over,
  }
}

function row(over: Partial<LeaveRequestRow> = {}): LeaveRequestRow {
  return {
    id: 'lr-1',
    status: 'pending',
    reason: '公司臨時要加班，趕不過去',
    requested_slot_id: 'slot-req',
    handled_at: null,
    handled_by: null,
    handle_note: null,
    handled_by_system: false,
    created_at: '2026-12-01T13:14:00.000Z',
    requested_slot: slot(),
    ...over,
  }
}

const CTX = {
  memberNameByUserId: new Map([
    ['u-owner', 'Owner'],
    ['u-staff', '阿明助教'],
  ]),
  memberNameById: new Map([
    ['m-owner', '王教練'],
    ['m-staff', '阿明助教'],
  ]),
}

describe('needsTakenCount：只有可預約、還沒開始的時段才查名額', () => {
  it.each([
    ['available', SLOT_START, true],
    ['pending', SLOT_START, true],
    ['booked', SLOT_START, false],
    ['cancelled', SLOT_START, false],
    ['available', NOW.toISOString(), false],
  ])('狀態 %s、開始 %s → %s', (status, start, expected) => {
    expect(needsTakenCount(slot({ status, start_at: start }), NOW)).toBe(expected)
  })
})

describe('requestedSlotState：想改去的時段現在的狀況', () => {
  it('還有名額（已佔 0／上限 1）', () => {
    expect(requestedSlotState(slot(), NOW, { takenCount: 0, maxCapacity: 1 })).toBe('available')
  })
  it('團班還差一位（已佔 3／上限 4）→ 還有名額；剛好滿（4／4）→ 額滿', () => {
    expect(
      requestedSlotState(slot({ status: 'pending' }), NOW, { takenCount: 3, maxCapacity: 4 }),
    ).toBe('available')
    expect(
      requestedSlotState(slot({ status: 'pending' }), NOW, { takenCount: 4, maxCapacity: 4 }),
    ).toBe('full')
  })
  it('時段狀態已是額滿（booked）→ 額滿，不需要名額', () => {
    expect(requestedSlotState(slot({ status: 'booked' }), NOW, null)).toBe('full')
  })
  it('已取消 → 已取消（就算時間也過了，先講已取消）', () => {
    expect(
      requestedSlotState(
        slot({ status: 'cancelled', start_at: '2026-12-01T00:00:00.000Z' }),
        NOW,
        null,
      ),
    ).toBe('cancelled')
  })
  it('開始時間剛好等於現在 → 已經過了（與資料庫 start_at <= now() 相同）', () => {
    expect(requestedSlotState(slot({ start_at: NOW.toISOString() }), NOW, null)).toBe('started')
  })
  it('不認得的時段狀態 → 無法預約', () => {
    expect(requestedSlotState(slot({ status: 'weird' }), NOW, null)).toBe('unavailable')
  })
  it('需要名額卻沒給 → 丟錯，不當成還有名額', () => {
    expect(() => requestedSlotState(slot(), NOW, null)).toThrow()
  })
})

describe('rescheduleChoice：「同意改期」能不能選', () => {
  it('學員沒附時段 → 停用，原因照示意圖 M8 ②', () => {
    expect(rescheduleChoice(null, null)).toEqual({ allowed: false, reason: NO_SLOT_REASON })
    expect(NO_SLOT_REASON).toBe('學員沒有指定想改去的時段，無法直接同意改期')
  })
  it('還有名額 → 可以選，說明照示意圖 M8 ①', () => {
    expect(rescheduleChoice(slot(), 'available')).toEqual({
      allowed: true,
      hint: '改到學員選的 12/05（六）14:00，堂數跟著過去',
    })
  })
  it.each([
    ['full', '學員想改去的時段已經額滿，無法同意改期'],
    ['cancelled', '學員想改去的時段已取消，無法同意改期'],
    ['started', '學員想改去的時段已經過了，無法同意改期'],
    ['unavailable', '學員想改去的時段已經無法預約，無法同意改期'],
  ] as const)('時段%s → 停用並寫出原因', (state, reason) => {
    expect(rescheduleChoice(slot(), state)).toEqual({ allowed: false, reason })
  })
})

describe('voidCauseFromTimeline：用時間對回失效原因', () => {
  const handledAt = '2026-12-02T03:04:05.123+00:00'
  const entries = [
    {
      event: 'leave_request.voided',
      createdAt: '2026-11-30T00:00:00.000Z',
      detail: { cause: 'checked_in' },
    },
    { event: 'booking.cancelled', createdAt: '2026-12-02T03:04:05.123Z', detail: {} },
    {
      event: 'leave_request.voided',
      createdAt: '2026-12-02T03:04:05.123Z',
      detail: { cause: 'booking_cancelled' },
    },
  ]
  it('同一個時間的那筆 → 取它的原因（時間寫法不同也對得起來）', () => {
    expect(voidCauseFromTimeline({ status: 'void', handled_at: handledAt }, entries)).toBe(
      'booking_cancelled',
    )
  })
  it('對不回來 → null', () => {
    expect(
      voidCauseFromTimeline({ status: 'void', handled_at: '2026-12-03T00:00:00.000Z' }, entries),
    ).toBeNull()
  })
  it('不認得的原因 → null', () => {
    expect(
      voidCauseFromTimeline({ status: 'void', handled_at: handledAt }, [
        { event: 'leave_request.voided', createdAt: handledAt, detail: { cause: 'slot_closed' } },
      ]),
    ).toBeNull()
  })
  it('不是已失效的申請 → null', () => {
    expect(voidCauseFromTimeline({ status: 'rejected', handled_at: handledAt }, entries)).toBeNull()
  })
})

describe('toLeaveRequestView：資料庫列 → 顯示用資料', () => {
  it('審核中、還有名額：想改去寫「王教練的時段（還有名額）」，沒有處理人', () => {
    const view = toLeaveRequestView(row(), { ...CTX, pendingSlotState: 'available' })
    expect(view).toEqual({
      id: 'lr-1',
      status: 'pending',
      reason: '公司臨時要加班，趕不過去',
      requestedSlot: {
        id: 'slot-req',
        startAt: SLOT_START,
        endAt: SLOT_END,
        note: '王教練的時段（還有名額）',
      },
      handledAt: null,
      handleNote: null,
      handledBySystem: false,
      createdAt: '2026-12-01T13:14:00.000Z',
      voidCause: null,
      newBookingHref: null,
      handledByLabel: null,
    })
  })

  it.each([
    ['full', '王教練的時段（已額滿）'],
    ['cancelled', '王教練的時段（已取消）'],
  ] as const)('審核中、時段%s：想改去寫出來', (state, note) => {
    expect(
      toLeaveRequestView(row(), { ...CTX, pendingSlotState: state })?.requestedSlot?.note,
    ).toBe(note)
  })

  it('查不到時段的負責成員：只寫狀況', () => {
    const view = toLeaveRequestView(row({ requested_slot: slot({ member_id: 'm-gone' }) }), {
      ...CTX,
      pendingSlotState: 'available',
    })
    expect(view?.requestedSlot?.note).toBe('還有名額')
  })

  it('學員沒附時段 → requestedSlot 為 null', () => {
    const view = toLeaveRequestView(row({ requested_slot_id: null, requested_slot: null }), CTX)
    expect(view?.requestedSlot).toBeNull()
  })

  it('同意改期：處理人用成員名稱、新預約的明細頁連結；已處理的時段不寫名額', () => {
    const view = toLeaveRequestView(
      row({
        status: 'approved_reschedule',
        handled_at: '2026-12-01T14:03:00.000Z',
        handled_by: 'u-owner',
        handle_note: '沒問題，週六見',
      }),
      { ...CTX, rescheduledToBookingId: 'b-new', pendingSlotState: 'full' },
    )
    expect(view).toMatchObject({
      status: 'approved_reschedule',
      handledByLabel: 'Owner',
      newBookingHref: '/bookings/b-new',
      handleNote: '沒問題，週六見',
      requestedSlot: { note: '王教練的時段' },
    })
  })

  it('同意改期但找不到新預約 → 不傳連結', () => {
    const view = toLeaveRequestView(
      row({
        status: 'approved_reschedule',
        handled_at: '2026-12-01T14:03:00.000Z',
        handled_by: 'u-owner',
      }),
      CTX,
    )
    expect(view?.newBookingHref).toBeNull()
  })

  it('不是同意改期 → 就算這筆預約有改期後的新預約，也不傳連結', () => {
    const view = toLeaveRequestView(
      row({
        status: 'rejected',
        handled_at: '2026-12-01T14:03:00.000Z',
        handled_by: 'u-staff',
        handle_note: '不行',
      }),
      { ...CTX, rescheduledToBookingId: 'b-new' },
    )
    expect(view).toMatchObject({ newBookingHref: null, handledByLabel: '阿明助教' })
  })

  it('系統自動不同意、學員撤回、查不到成員 → 不傳處理人', () => {
    const auto = toLeaveRequestView(
      row({ status: 'rejected', handled_at: '2026-12-05T06:00:00.000Z', handled_by_system: true }),
      CTX,
    )
    expect(auto?.handledByLabel).toBeNull()
    const withdrawn = toLeaveRequestView(
      row({ status: 'withdrawn', handled_at: '2026-12-01T15:00:00.000Z', handled_by: 'u-owner' }),
      CTX,
    )
    expect(withdrawn?.handledByLabel).toBeNull()
    const unknown = toLeaveRequestView(
      row({
        status: 'approved_refund',
        handled_at: '2026-12-01T15:00:00.000Z',
        handled_by: 'u-gone',
      }),
      CTX,
    )
    expect(unknown?.handledByLabel).toBeNull()
  })

  it('已失效：從歷程對回原因；沒有歷程時不傳', () => {
    const voided = row({
      status: 'void',
      handled_at: '2026-12-02T03:04:05.000Z',
      handled_by_system: true,
    })
    const timeline = [
      {
        event: 'leave_request.voided',
        createdAt: '2026-12-02T03:04:05.000Z',
        detail: { cause: 'booking_rescheduled' },
      },
    ]
    expect(toLeaveRequestView(voided, { ...CTX, timeline })?.voidCause).toBe('booking_rescheduled')
    expect(toLeaveRequestView(voided, { ...CTX, timeline: null })?.voidCause).toBeNull()
  })

  it('不認得的狀態 → null（呼叫端略過，不露出代碼）', () => {
    expect(toLeaveRequestView(row({ status: 'mystery' }), CTX)).toBeNull()
  })
})
