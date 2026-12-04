// @vitest-environment node
/**
 * cancelReasonWithLeave：請假造成的取消，資料庫不再把請假原因複製到預約（2026-12-03 terry 決定），
 * 畫面改從被同意的那筆請假申請取原因；預約本身有原因（其他類別、或舊資料）就用預約的。
 */
import { describe, expect, it } from 'vitest'
import { cancelReasonWithLeave } from '@/lib/leave-request'

const LEAVES = [
  { status: 'withdrawn', reason: '撤回的那次' },
  { status: 'approved_refund', reason: '家裡有事' },
]

describe('cancelReasonWithLeave', () => {
  it('同意退回（leave）：預約沒原因 → 用被同意退回的請假申請原因', () => {
    expect(cancelReasonWithLeave({ cancel_category: 'leave', cancel_reason: null }, LEAVES)).toBe(
      '家裡有事',
    )
  })

  it('同意改期（rescheduled）：用被同意改期的請假申請原因', () => {
    expect(
      cancelReasonWithLeave({ cancel_category: 'rescheduled', cancel_reason: null }, [
        { status: 'approved_reschedule', reason: '受傷' },
      ]),
    ).toBe('受傷')
  })

  it('教練代改期（rescheduled、沒有被同意的請假申請）→ 沒有原因', () => {
    expect(
      cancelReasonWithLeave({ cancel_category: 'rescheduled', cancel_reason: null }, LEAVES),
    ).toBeNull()
  })

  it('預約本身有原因（舊資料、其他類別）→ 照用預約的原因', () => {
    expect(
      cancelReasonWithLeave({ cancel_category: 'leave', cancel_reason: '舊資料原因' }, LEAVES),
    ).toBe('舊資料原因')
    expect(
      cancelReasonWithLeave({ cancel_category: 'coach_cancelled', cancel_reason: '場地整修' }, []),
    ).toBe('場地整修')
  })

  it('讀不到請假申請（助教看別人時段）→ 沒有原因', () => {
    expect(cancelReasonWithLeave({ cancel_category: 'leave', cancel_reason: null }, [])).toBeNull()
  })

  it('其他類別、預約沒原因 → 不去找請假申請', () => {
    expect(
      cancelReasonWithLeave({ cancel_category: 'coach_cancelled', cancel_reason: null }, LEAVES),
    ).toBeNull()
  })
})
