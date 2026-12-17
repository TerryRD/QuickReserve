// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  countActiveBySlot,
  detailPageActions,
  isFormationService,
  listCardActions,
  tenantBookingActions,
  type TenantBookingAction,
  type TenantBookingViewer,
} from '@/app/(tenant)/bookings/booking-display'
import {
  buildRescheduleDays,
  formatDayLabel,
  rescheduleBlockedReason,
} from '@/app/(tenant)/bookings/[bookingId]/reschedule/reschedule-options'

/**
 * 教練端預約管理的畫面規則（示意圖 M7、M8 ④、M10；terry 2026/11/30 決定 1、3）。
 * 按鈕本身的時間與身分規則已在 tenant-booking-actions.test.ts 測過，這裡測的是：
 *   清單卡片：最多「取消、代改期」＋「處理請假」，學員臨時取消不放清單
 *   明細頁：學員臨時取消在這裡；處理請假不出按鈕
 *   代改期畫面：不能代改時的說明、時段清單的排除與分組
 */

const ALL: TenantBookingAction[] = [
  'confirm',
  'reject',
  'cancel',
  'late_cancel',
  'reschedule',
  'handle_leave',
]

const OWNER: TenantBookingViewer = { role: 'tenant_owner', isOwnSlot: false }
const STAFF_OWN: TenantBookingViewer = { role: 'tenant_staff', isOwnSlot: true }
const STAFF_OTHER: TenantBookingViewer = { role: 'tenant_staff', isOwnSlot: false }

// 開課 2026-06-13 12:00（UTC），取消期限開課前 24 小時
const start = '2026-06-13T12:00:00.000Z'
const deadline = '2026-06-12T12:00:00.000Z'
const AFTER_DEADLINE = new Date('2026-06-13T08:00:00.000Z')
const BEFORE_DEADLINE = new Date('2026-06-12T08:00:00.000Z')
const AFTER_START = new Date('2026-06-13T12:30:00.000Z')

function booking(status: string, hasPendingLeave = false) {
  return { status, startAt: start, cancelDeadlineAt: deadline, deadlineHours: 24, hasPendingLeave }
}

describe('清單卡片 listCardActions', () => {
  it('學員臨時取消不放清單；處理請假排最前面', () => {
    expect(listCardActions(ALL)).toEqual([
      'handle_leave',
      'confirm',
      'reject',
      'cancel',
      'reschedule',
    ])
    expect(listCardActions(ALL)).not.toContain('late_cancel')
  })

  it('Owner、過了取消期限、有審核中請假：處理請假、取消、代改期（沒有學員臨時取消）', () => {
    const actions = listCardActions(
      tenantBookingActions(OWNER, booking('confirmed', true), AFTER_DEADLINE),
    )
    expect(actions).toEqual(['handle_leave', 'cancel', 'reschedule'])
  })

  it.each([
    ['取消期限前', BEFORE_DEADLINE],
    ['取消期限後', AFTER_DEADLINE],
  ])('Owner 已確認、%s、沒有請假：取消、代改期', (_label, now) => {
    expect(listCardActions(tenantBookingActions(OWNER, booking('confirmed'), now))).toEqual([
      'cancel',
      'reschedule',
    ])
  })

  it('助教自己的時段：與 Owner 相同的按鈕', () => {
    expect(
      listCardActions(tenantBookingActions(STAFF_OWN, booking('confirmed', true), AFTER_DEADLINE)),
    ).toEqual(['handle_leave', 'cancel', 'reschedule'])
  })

  it('助教看別人時段的預約：沒有任何按鈕（只剩明細連結）', () => {
    expect(
      listCardActions(
        tenantBookingActions(STAFF_OTHER, booking('confirmed', true), AFTER_DEADLINE),
      ),
    ).toEqual([])
  })

  it('已經開課：沒有任何按鈕（不再顯示取消）', () => {
    expect(
      listCardActions(tenantBookingActions(OWNER, booking('confirmed', true), AFTER_START)),
    ).toEqual([])
  })

  it('待確認：開課前「確認」「拒絕」；開課後只剩「確認」', () => {
    expect(
      listCardActions(tenantBookingActions(OWNER, booking('pending'), BEFORE_DEADLINE)),
    ).toEqual(['confirm', 'reject'])
    expect(listCardActions(tenantBookingActions(OWNER, booking('pending'), AFTER_START))).toEqual([
      'confirm',
    ])
  })

  it('最多三顆按鈕（不含明細連結）', () => {
    expect(listCardActions(ALL.filter((a) => a !== 'confirm' && a !== 'reject')).length).toBe(3)
  })
})

describe('明細頁按鈕組 detailPageActions', () => {
  it('順序：取消、代改期、學員臨時取消；處理請假不出按鈕', () => {
    expect(detailPageActions(ALL)).toEqual([
      'confirm',
      'reject',
      'cancel',
      'reschedule',
      'late_cancel',
    ])
    expect(detailPageActions(ALL)).not.toContain('handle_leave')
  })

  it('Owner、過了取消期限、有請假：取消、代改期、學員臨時取消', () => {
    expect(
      detailPageActions(tenantBookingActions(OWNER, booking('confirmed', true), AFTER_DEADLINE)),
    ).toEqual(['cancel', 'reschedule', 'late_cancel'])
  })

  it('助教自己的時段、過了取消期限：沒有學員臨時取消', () => {
    expect(
      detailPageActions(tenantBookingActions(STAFF_OWN, booking('confirmed'), AFTER_DEADLINE)),
    ).toEqual(['cancel', 'reschedule'])
  })

  it('Owner、取消期限前：沒有學員臨時取消', () => {
    expect(
      detailPageActions(tenantBookingActions(OWNER, booking('confirmed'), BEFORE_DEADLINE)),
    ).toEqual(['cancel', 'reschedule'])
  })

  it('開課後整列不顯示', () => {
    expect(
      detailPageActions(tenantBookingActions(OWNER, booking('confirmed', true), AFTER_START)),
    ).toEqual([])
  })
})

describe('成班資訊', () => {
  it('開班人數 2 以上才算團班（與資料庫的成班判定相同）', () => {
    expect(isFormationService(2)).toBe(true)
    expect(isFormationService(5)).toBe(true)
    expect(isFormationService(1)).toBe(false)
    expect(isFormationService(null)).toBe(false)
    expect(isFormationService(undefined)).toBe(false)
  })

  it('有效人數只算待確認與已確認（與 slot_active_count 相同）', () => {
    const counts = countActiveBySlot([
      { slot_id: 'a', status: 'confirmed' },
      { slot_id: 'a', status: 'pending' },
      { slot_id: 'a', status: 'cancelled' },
      { slot_id: 'a', status: 'completed' },
      { slot_id: 'b', status: 'confirmed' },
      { slot_id: 'c', status: 'no_show' },
    ])
    expect(counts.get('a')).toBe(2)
    expect(counts.get('b')).toBe(1)
    expect(counts.has('c')).toBe(false)
  })
})

describe('代改期：不能代改時的說明 rescheduleBlockedReason', () => {
  it('可以代改（已確認、開課前）→ null，取消期限後也可以', () => {
    expect(rescheduleBlockedReason(OWNER, booking('confirmed'), BEFORE_DEADLINE)).toBeNull()
    expect(rescheduleBlockedReason(OWNER, booking('confirmed'), AFTER_DEADLINE)).toBeNull()
    expect(rescheduleBlockedReason(STAFF_OWN, booking('confirmed'), AFTER_DEADLINE)).toBeNull()
  })

  it('助教看別人時段 → 只有這個時段的教練或 Owner 可以代改期', () => {
    expect(rescheduleBlockedReason(STAFF_OTHER, booking('confirmed'), BEFORE_DEADLINE)).toBe(
      '只有這個時段的教練或 Owner 可以代改期',
    )
  })

  it('待確認 → 要先確認才能改期', () => {
    expect(rescheduleBlockedReason(OWNER, booking('pending'), BEFORE_DEADLINE)).toBe(
      '這筆預約還在待確認，要先確認才能改期',
    )
  })

  it('已開課（開課時間一到就算）→ 這堂課已經開始', () => {
    expect(rescheduleBlockedReason(OWNER, booking('confirmed'), new Date(start))).toBe(
      '這堂課已經開始，無法再改期。',
    )
  })

  it('已取消、已出席、未出席 → 對應的說明', () => {
    expect(rescheduleBlockedReason(OWNER, booking('cancelled'), BEFORE_DEADLINE)).toBe(
      '這筆預約已經取消，無法改期',
    )
    expect(rescheduleBlockedReason(OWNER, booking('completed'), AFTER_START)).toBe(
      '這堂課已經結束，無法改期',
    )
    expect(rescheduleBlockedReason(OWNER, booking('no_show'), AFTER_START)).toBe(
      '這堂課已經結束，無法改期',
    )
  })
})

describe('代改期：時段清單 buildRescheduleDays', () => {
  // 台灣時間 12/04（五）19:00、12/05（六）10:00 與 14:00、12/08（二）19:00
  const slots = [
    {
      id: 's1',
      start_at: '2026-12-04T11:00:00.000Z',
      end_at: '2026-12-04T12:00:00.000Z',
      member_id: 'wang',
    },
    {
      id: 's2',
      start_at: '2026-12-05T02:00:00.000Z',
      end_at: '2026-12-05T03:00:00.000Z',
      member_id: 'ming',
    },
    {
      id: 's3',
      start_at: '2026-12-05T06:00:00.000Z',
      end_at: '2026-12-05T07:00:00.000Z',
      member_id: 'wang',
    },
    {
      id: 's4',
      start_at: '2026-12-08T11:00:00.000Z',
      end_at: '2026-12-08T12:00:00.000Z',
      member_id: 'gone',
    },
  ]
  const memberNames = new Map([
    ['wang', '王教練'],
    ['ming', '阿明助教'],
  ])

  it('一對一：依日期分組、時間與負責成員；查不到成員時名稱為 null；不顯示人數', () => {
    const days = buildRescheduleDays(slots, [], { customerId: 'c1', maxCapacity: 1, memberNames })
    expect(days.map((d) => d.label)).toEqual(['12/04（五）', '12/05（六）', '12/08（二）'])
    expect(days[1]!.slots).toEqual([
      { id: 's2', timeLabel: '10:00–11:00', memberName: '阿明助教', seatsLabel: null },
      { id: 's3', timeLabel: '14:00–15:00', memberName: '王教練', seatsLabel: null },
    ])
    expect(days[2]!.slots[0]!.memberName).toBeNull()
  })

  it('一對一已有人佔名額（含學員臨時取消的佔位）→ 排除', () => {
    const days = buildRescheduleDays(slots, [{ slot_id: 's1', customer_id: 'other' }], {
      customerId: 'c1',
      maxCapacity: 1,
      memberNames,
    })
    expect(days.flatMap((d) => d.slots.map((s) => s.id))).toEqual(['s2', 's3', 's4'])
  })

  it('團班：顯示「已佔/名額 人」，額滿的排除；這位學員已在的時段排除', () => {
    const taken = [
      { slot_id: 's1', customer_id: 'a' },
      { slot_id: 's1', customer_id: 'b' },
      { slot_id: 's2', customer_id: 'a' },
      { slot_id: 's2', customer_id: 'b' },
      { slot_id: 's2', customer_id: 'd' },
      { slot_id: 's2', customer_id: 'e' },
      { slot_id: 's3', customer_id: 'c1' },
    ]
    const days = buildRescheduleDays(slots, taken, {
      customerId: 'c1',
      maxCapacity: 4,
      memberNames,
    })
    const all = days.flatMap((d) => d.slots)
    expect(all.map((s) => s.id)).toEqual(['s1', 's4'])
    expect(all[0]!.seatsLabel).toBe('2/4 人')
    expect(all[1]!.seatsLabel).toBe('0/4 人')
  })

  it('沒有可改的時段 → 空清單', () => {
    expect(buildRescheduleDays([], [], { customerId: 'c1', maxCapacity: 1, memberNames })).toEqual(
      [],
    )
  })

  it('日期標題：台灣時間跨日（UTC 16:00 是台灣隔天 00:00）', () => {
    expect(formatDayLabel('2026-12-03T16:00:00.000Z')).toBe('12/04（五）')
  })
})
