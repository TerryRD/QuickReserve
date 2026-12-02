import { describe, expect, it } from 'vitest'
import {
  customerChangeOptions,
  isWithinCancelDeadline,
  willCustomerCancelRefund,
  type CustomerChangeInput,
} from '@/lib/cancel-deadline'

const start = '2026-06-13T12:00:00.000Z'

describe('isWithinCancelDeadline', () => {
  it('true well before the cutoff (24h deadline)', () => {
    // cutoff = start - 24h = 2026-06-12T12:00; now earlier => within
    expect(isWithinCancelDeadline(new Date('2026-06-12T08:00:00.000Z'), start, 24)).toBe(true)
  })
  it('true exactly at the cutoff', () => {
    expect(isWithinCancelDeadline(new Date('2026-06-12T12:00:00.000Z'), start, 24)).toBe(true)
  })
  it('false one second after the cutoff', () => {
    expect(isWithinCancelDeadline(new Date('2026-06-12T12:00:01.000Z'), start, 24)).toBe(false)
  })
  it('deadline 0 means refund allowed right up to start', () => {
    expect(isWithinCancelDeadline(new Date('2026-06-13T11:59:59.000Z'), start, 0)).toBe(true)
    expect(isWithinCancelDeadline(new Date('2026-06-13T12:00:01.000Z'), start, 0)).toBe(false)
  })
})

describe('willCustomerCancelRefund', () => {
  // 預約上存的取消期限：開課前 24 小時
  const deadline = '2026-06-12T12:00:00.000Z'

  it('待確認的預約即使已過取消期限也退回', () => {
    const now = new Date('2026-06-13T10:00:00.000Z')
    const b = { status: 'pending', cancelDeadlineAt: deadline, startAt: start, deadlineHours: 24 }
    expect(willCustomerCancelRefund(now, b)).toBe(true)
  })
  it('已確認且剛好等於取消期限 → 退回', () => {
    const b = { status: 'confirmed', cancelDeadlineAt: deadline, startAt: start, deadlineHours: 24 }
    expect(willCustomerCancelRefund(new Date(deadline), b)).toBe(true)
  })
  it('已確認且超過取消期限 1 毫秒 → 不退回', () => {
    const b = { status: 'confirmed', cancelDeadlineAt: deadline, startAt: start, deadlineHours: 24 }
    expect(willCustomerCancelRefund(new Date('2026-06-12T12:00:00.001Z'), b)).toBe(false)
  })
  it('以預約上存的期限為準，不受目前服務時數影響', () => {
    // 服務時數已改成 2 小時，但預約上存的期限仍是開課前 24 小時
    const b = { status: 'confirmed', cancelDeadlineAt: deadline, startAt: start, deadlineHours: 2 }
    expect(willCustomerCancelRefund(new Date('2026-06-13T08:00:00.000Z'), b)).toBe(false)
  })
  it('預約上沒有期限時，用開課時間減時數推算', () => {
    const b = { status: 'confirmed', cancelDeadlineAt: null, startAt: start, deadlineHours: 24 }
    expect(willCustomerCancelRefund(new Date('2026-06-12T12:00:00.000Z'), b)).toBe(true)
    expect(willCustomerCancelRefund(new Date('2026-06-12T12:00:00.001Z'), b)).toBe(false)
  })
})

describe('customerChangeOptions（學員能不能自己取消／改期、要不要改送請假申請）', () => {
  // 開課 2026-06-13 12:00，預約上存的取消期限是開課前 24 小時
  const deadline = '2026-06-12T12:00:00.000Z'
  const before = new Date('2026-06-12T08:00:00.000Z')
  const atDeadline = new Date(deadline)
  const justAfter = new Date('2026-06-12T12:00:00.001Z')
  const atStart = new Date(start)

  // 一對一、已確認
  const solo: CustomerChangeInput = {
    status: 'confirmed',
    cancelDeadlineAt: deadline,
    startAt: start,
    deadlineHours: 24,
    minAttendance: 1,
    formedAt: null,
    activeCount: 1,
  }
  // 團班（開班人數 2）、已成班
  const group: CustomerChangeInput = {
    ...solo,
    minAttendance: 2,
    formedAt: '2026-06-01T00:00:00.000Z',
    activeCount: 2,
  }

  const FREE = { canCancel: true, canReschedule: true, mustUseLeave: false, leaveReason: null }
  const NONE = { canCancel: false, canReschedule: false, mustUseLeave: false, leaveReason: null }
  const LEAVE_DEADLINE = {
    canCancel: false,
    canReschedule: false,
    mustUseLeave: true,
    leaveReason: 'past_deadline',
  }
  const LEAVE_GROUP = { ...LEAVE_DEADLINE, leaveReason: 'group_min' }

  it('取消期限之前可以自己取消、改期', () => {
    expect(customerChangeOptions(before, solo)).toEqual(FREE)
  })
  it('剛好等於取消期限仍算期限內', () => {
    expect(customerChangeOptions(atDeadline, solo)).toEqual(FREE)
  })
  it('超過取消期限 1 毫秒 → 改送請假申請（原因：已過取消期限）', () => {
    expect(customerChangeOptions(justAfter, solo)).toEqual(LEAVE_DEADLINE)
  })
  it('開課時間一到（剛好等於）什麼都不能做，也不能送請假申請', () => {
    expect(customerChangeOptions(atStart, solo)).toEqual(NONE)
    expect(customerChangeOptions(new Date('2026-06-13T13:00:00.000Z'), solo)).toEqual(NONE)
  })
  it('開課前 1 毫秒、已過期限 → 仍可送請假申請', () => {
    expect(customerChangeOptions(new Date('2026-06-13T11:59:59.999Z'), solo)).toEqual(
      LEAVE_DEADLINE,
    )
  })

  it('團班 2/2 已成班：自己走了會低於開班人數 → 改送請假申請（原因：團班門檻）', () => {
    expect(customerChangeOptions(before, group)).toEqual(LEAVE_GROUP)
  })
  it('團班 3/2 已成班：走一位還有 2 人 → 可以自己取消、改期', () => {
    expect(customerChangeOptions(before, { ...group, activeCount: 3 })).toEqual(FREE)
  })
  it('團班未成班（1/2）可以自由取消、改期', () => {
    expect(customerChangeOptions(before, { ...group, formedAt: null, activeCount: 1 })).toEqual(
      FREE,
    )
  })
  it('成過班後人數掉到 1/2 仍受門檻限制（成班不撤銷）', () => {
    expect(customerChangeOptions(before, { ...group, activeCount: 1 })).toEqual(LEAVE_GROUP)
  })
  it('一對一（開班人數 1）不套用團班門檻', () => {
    expect(
      customerChangeOptions(before, { ...solo, formedAt: '2026-06-01T00:00:00.000Z' }),
    ).toEqual(FREE)
  })
  it('已過期限且團班門檻也成立時回「已過取消期限」（資料庫先檢查取消期限）', () => {
    expect(customerChangeOptions(justAfter, group)).toEqual(LEAVE_DEADLINE)
  })

  it('待確認：期限前後都可以取消、不能改期、不送請假申請', () => {
    const pending = { ...group, status: 'pending' }
    const expected = {
      canCancel: true,
      canReschedule: false,
      mustUseLeave: false,
      leaveReason: null,
    }
    expect(customerChangeOptions(before, pending)).toEqual(expected)
    expect(customerChangeOptions(justAfter, pending)).toEqual(expected)
    expect(customerChangeOptions(atStart, pending)).toEqual(NONE)
  })

  it.each(['cancelled', 'completed', 'no_show', 'weird'])('狀態 %s 什麼都不能做', (status) => {
    expect(customerChangeOptions(before, { ...solo, status })).toEqual(NONE)
  })

  it('預約上沒有取消期限時，用開課時間減時數推算（等於推算的期限仍算期限內）', () => {
    const legacy = { ...solo, cancelDeadlineAt: null, deadlineHours: 24 }
    expect(customerChangeOptions(atDeadline, legacy)).toEqual(FREE)
    expect(customerChangeOptions(justAfter, legacy)).toEqual(LEAVE_DEADLINE)
  })

  it('以預約上存的期限為準，不受目前服務時數影響', () => {
    expect(
      customerChangeOptions(new Date('2026-06-13T08:00:00.000Z'), { ...solo, deadlineHours: 2 }),
    ).toEqual(LEAVE_DEADLINE)
  })
})
