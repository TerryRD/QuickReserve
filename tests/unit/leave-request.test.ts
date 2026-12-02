import { describe, expect, it } from 'vitest'
import { canSubmitLeave, leaveStatusForViewer } from '@/lib/leave-request'
import type { CustomerChangeInput } from '@/lib/cancel-deadline'
import { FORBIDDEN_TERMS, type Viewer } from '@/lib/booking-terms'

// 開課 2026-06-13 12:00，取消期限開課前 24 小時
const start = '2026-06-13T12:00:00.000Z'
const deadline = '2026-06-12T12:00:00.000Z'
const before = new Date('2026-06-12T08:00:00.000Z')
const pastDeadline = new Date('2026-06-12T12:00:00.001Z')

const solo: CustomerChangeInput = {
  status: 'confirmed',
  cancelDeadlineAt: deadline,
  startAt: start,
  deadlineHours: 24,
  minAttendance: 1,
  formedAt: null,
  activeCount: 1,
}
const lockedGroup: CustomerChangeInput = {
  ...solo,
  minAttendance: 2,
  formedAt: '2026-06-01T00:00:00.000Z',
  activeCount: 2,
}

describe('canSubmitLeave（能不能送出請假申請）', () => {
  it('已過取消期限、沒有任何申請 → 可以送', () => {
    expect(canSubmitLeave(pastDeadline, solo, [])).toBe(true)
  })
  it('期限內但團班門檻擋下 → 可以送', () => {
    expect(canSubmitLeave(before, lockedGroup, [])).toBe(true)
  })
  it('還可以自己取消或改期 → 不需要送', () => {
    expect(canSubmitLeave(before, solo, [])).toBe(false)
    expect(canSubmitLeave(new Date(deadline), solo, [])).toBe(false)
  })
  it('已經有審核中的申請 → 不能再送', () => {
    expect(canSubmitLeave(pastDeadline, solo, [{ status: 'pending' }])).toBe(false)
  })
  it('被不同意過（含系統自動不同意）→ 不能再送', () => {
    expect(canSubmitLeave(pastDeadline, solo, [{ status: 'rejected' }])).toBe(false)
    expect(
      canSubmitLeave(pastDeadline, solo, [{ status: 'withdrawn' }, { status: 'rejected' }]),
    ).toBe(false)
  })
  it('撤回或失效後可以再送', () => {
    expect(canSubmitLeave(pastDeadline, solo, [{ status: 'withdrawn' }])).toBe(true)
    expect(canSubmitLeave(pastDeadline, solo, [{ status: 'void' }])).toBe(true)
  })
  it('開課時間一到（剛好等於）就不能送', () => {
    expect(canSubmitLeave(new Date(start), solo, [])).toBe(false)
    expect(canSubmitLeave(new Date('2026-06-13T11:59:59.999Z'), solo, [])).toBe(true)
  })
  it.each(['pending', 'cancelled', 'completed', 'no_show'])('預約狀態 %s 不能送', (status) => {
    expect(canSubmitLeave(pastDeadline, { ...solo, status }, [])).toBe(false)
  })
})

describe('leaveStatusForViewer（請假申請的狀態顯示）', () => {
  const VIEWERS: Viewer[] = ['customer', 'tenant']
  const show = (status: string, handledBySystem: boolean, viewer: Viewer) =>
    leaveStatusForViewer({ status, handledBySystem }, viewer)

  it.each(VIEWERS)('%s：審核中', (viewer) => {
    expect(show('pending', false, viewer)).toEqual({
      label: '審核中',
      detail: null,
      isPending: true,
      autoRejected: false,
    })
  })

  it.each([
    ['approved_reschedule', '同意改期'],
    ['approved_refund', '同意退回'],
    ['withdrawn', '已撤回'],
  ])('%s → %s', (status, label) => {
    for (const viewer of VIEWERS)
      expect(show(status, false, viewer)).toEqual({
        label,
        detail: null,
        isPending: false,
        autoRejected: false,
      })
  })

  it('教練親自不同意：不同意、沒有補充說明', () => {
    for (const viewer of VIEWERS)
      expect(show('rejected', false, viewer)).toEqual({
        label: '不同意',
        detail: null,
        isPending: false,
        autoRejected: false,
      })
  })

  it('系統自動不同意：跟教練親自不同意分得出來', () => {
    expect(show('rejected', true, 'customer')).toEqual({
      label: '不同意',
      detail: '教練在開課前沒有處理，系統自動視為不同意',
      isPending: false,
      autoRejected: true,
    })
    expect(show('rejected', true, 'tenant')).toEqual({
      label: '不同意',
      detail: '開課前沒有處理，系統自動視為不同意',
      isPending: false,
      autoRejected: true,
    })
  })

  it('已失效：附上原因說明', () => {
    for (const viewer of VIEWERS)
      expect(show('void', true, viewer)).toEqual({
        label: '已失效',
        detail: '預約已取消、改期或已簽到，這筆申請自動失效',
        isPending: false,
        autoRejected: false,
      })
  })

  it('未知狀態不露出代碼', () => {
    expect(show('weird_status', false, 'tenant').label).toBe('其他')
  })

  it('所有輸出不含代碼、禁用詞；學員端不出現 Owner、助教', () => {
    const statuses = [
      'pending',
      'approved_reschedule',
      'approved_refund',
      'rejected',
      'withdrawn',
      'void',
    ]
    for (const status of statuses)
      for (const system of [false, true])
        for (const viewer of VIEWERS) {
          const r = show(status, system, viewer)
          for (const text of [r.label, r.detail ?? '']) {
            expect(text).not.toMatch(/[a-z]+[._][a-z]+/)
            for (const term of FORBIDDEN_TERMS) expect(text).not.toContain(term)
            if (viewer === 'customer') {
              expect(text).not.toContain('Owner')
              expect(text).not.toContain('助教')
            }
          }
        }
  })
})
