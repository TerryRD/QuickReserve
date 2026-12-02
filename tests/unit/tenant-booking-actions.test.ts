// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  tenantBookingActions,
  type TenantBookingAction,
  type TenantBookingViewer,
} from '@/app/(tenant)/bookings/booking-display'

// 開課 2026-06-13 12:00，預約上存的取消期限是開課前 24 小時
const start = '2026-06-13T12:00:00.000Z'
const deadline = '2026-06-12T12:00:00.000Z'

const OWNER: TenantBookingViewer = { role: 'tenant_owner', isOwnSlot: false }
const STAFF_OWN: TenantBookingViewer = { role: 'tenant_staff', isOwnSlot: true }
const STAFF_OTHER: TenantBookingViewer = { role: 'tenant_staff', isOwnSlot: false }

const TIMES = {
  beforeDeadline: new Date('2026-06-12T08:00:00.000Z'),
  atDeadline: new Date(deadline),
  afterDeadline: new Date('2026-06-12T12:00:00.001Z'),
  justBeforeStart: new Date('2026-06-13T11:59:59.999Z'),
  atStart: new Date(start),
  afterStart: new Date('2026-06-13T13:00:00.000Z'),
} as const
type TimeKey = keyof typeof TIMES

function actions(
  viewer: TenantBookingViewer,
  status: string,
  time: TimeKey,
  hasPendingLeave = false,
  cancelDeadlineAt: string | null = deadline,
): TenantBookingAction[] {
  return tenantBookingActions(
    viewer,
    { status, startAt: start, cancelDeadlineAt, deadlineHours: 24, hasPendingLeave },
    TIMES[time],
  )
}

// 身分 × 時間 × 狀態（沒有審核中的請假申請）的期望
const MATRIX: [string, TenantBookingViewer, string, TimeKey, TenantBookingAction[]][] = [
  // Owner
  ['Owner', OWNER, 'pending', 'beforeDeadline', ['confirm', 'reject']],
  ['Owner', OWNER, 'pending', 'atDeadline', ['confirm', 'reject']],
  ['Owner', OWNER, 'pending', 'afterDeadline', ['confirm', 'reject']],
  ['Owner', OWNER, 'pending', 'atStart', ['confirm']],
  ['Owner', OWNER, 'pending', 'afterStart', ['confirm']],
  ['Owner', OWNER, 'confirmed', 'beforeDeadline', ['cancel', 'reschedule']],
  ['Owner', OWNER, 'confirmed', 'atDeadline', ['cancel', 'reschedule']],
  ['Owner', OWNER, 'confirmed', 'afterDeadline', ['cancel', 'late_cancel', 'reschedule']],
  ['Owner', OWNER, 'confirmed', 'justBeforeStart', ['cancel', 'late_cancel', 'reschedule']],
  ['Owner', OWNER, 'confirmed', 'atStart', []],
  ['Owner', OWNER, 'confirmed', 'afterStart', []],
  ['Owner', OWNER, 'cancelled', 'beforeDeadline', []],
  ['Owner', OWNER, 'cancelled', 'afterDeadline', []],
  ['Owner', OWNER, 'cancelled', 'afterStart', []],
  // 助教自己的時段：沒有「學員臨時取消」
  ['助教自己的時段', STAFF_OWN, 'pending', 'beforeDeadline', ['confirm', 'reject']],
  ['助教自己的時段', STAFF_OWN, 'pending', 'afterDeadline', ['confirm', 'reject']],
  ['助教自己的時段', STAFF_OWN, 'pending', 'afterStart', ['confirm']],
  ['助教自己的時段', STAFF_OWN, 'confirmed', 'beforeDeadline', ['cancel', 'reschedule']],
  ['助教自己的時段', STAFF_OWN, 'confirmed', 'atDeadline', ['cancel', 'reschedule']],
  ['助教自己的時段', STAFF_OWN, 'confirmed', 'afterDeadline', ['cancel', 'reschedule']],
  ['助教自己的時段', STAFF_OWN, 'confirmed', 'atStart', []],
  ['助教自己的時段', STAFF_OWN, 'confirmed', 'afterStart', []],
  ['助教自己的時段', STAFF_OWN, 'cancelled', 'beforeDeadline', []],
  ['助教自己的時段', STAFF_OWN, 'cancelled', 'afterStart', []],
]

describe('tenantBookingActions（教練端預約要顯示哪些動作）', () => {
  it.each(
    MATRIX.map(([who, viewer, status, time, expected]) => ({
      who,
      viewer,
      status,
      time,
      expected,
    })),
  )('$who・$status・$time → $expected', ({ viewer, status, time, expected }) => {
    expect(actions(viewer, status, time)).toEqual(expected)
  })

  it('Owner 看別人時段的預約也照常顯示（isOwnSlot 不影響 Owner）', () => {
    expect(
      actions({ role: 'tenant_owner', isOwnSlot: true }, 'confirmed', 'afterDeadline'),
    ).toEqual(['cancel', 'late_cancel', 'reschedule'])
  })

  it('助教看別人時段的預約：任何狀態、任何時間都不顯示', () => {
    for (const status of ['pending', 'confirmed', 'cancelled', 'completed', 'no_show'])
      for (const time of Object.keys(TIMES) as TimeKey[])
        for (const leave of [false, true])
          expect(actions(STAFF_OTHER, status, time, leave)).toEqual([])
  })

  it('有審核中的請假申請：已確認、開課前多「處理請假」', () => {
    expect(actions(OWNER, 'confirmed', 'afterDeadline', true)).toEqual([
      'cancel',
      'late_cancel',
      'reschedule',
      'handle_leave',
    ])
    expect(actions(OWNER, 'confirmed', 'beforeDeadline', true)).toEqual([
      'cancel',
      'reschedule',
      'handle_leave',
    ])
    expect(actions(STAFF_OWN, 'confirmed', 'afterDeadline', true)).toEqual([
      'cancel',
      'reschedule',
      'handle_leave',
    ])
  })

  it('有審核中的請假申請但已開課：不再顯示「處理請假」（資料庫開課後不能處理）', () => {
    expect(actions(OWNER, 'confirmed', 'atStart', true)).toEqual([])
    expect(actions(STAFF_OWN, 'confirmed', 'afterStart', true)).toEqual([])
  })

  it('預約已取消時，即使資料殘留審核中也不顯示「處理請假」', () => {
    expect(actions(OWNER, 'cancelled', 'beforeDeadline', true)).toEqual([])
  })

  it.each(['completed', 'no_show'])('狀態 %s 不顯示任何動作', (status) => {
    expect(actions(OWNER, status, 'beforeDeadline')).toEqual([])
    expect(actions(STAFF_OWN, status, 'beforeDeadline')).toEqual([])
  })

  it('預約上沒有取消期限時，用開課時間減時數推算（等於推算的期限還不能臨時取消）', () => {
    expect(actions(OWNER, 'confirmed', 'atDeadline', false, null)).toEqual(['cancel', 'reschedule'])
    expect(actions(OWNER, 'confirmed', 'afterDeadline', false, null)).toEqual([
      'cancel',
      'late_cancel',
      'reschedule',
    ])
  })
})
