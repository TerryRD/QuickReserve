// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { getBookingTimeline } from '@/lib/activity-log'

type FakeRow = {
  id: string
  event: string
  actor_role: string
  actor_user_id: string | null
  reason: string | null
  detail: Record<string, unknown>
  created_at: string
  tenant_id: string
}

/** 只模擬 getBookingTimeline 用到的那一串查詢：from().select().eq().order() */
function fakeClient(rows: FakeRow[]) {
  const query = {
    select: () => query,
    eq: () => query,
    order: async () => ({ data: rows, error: null }),
  }
  return { from: () => query } as unknown as Parameters<typeof getBookingTimeline>[0]
}

const row = (id: string, event: string, createdAt = '2026-12-02T02:00:00Z'): FakeRow => ({
  id,
  event,
  actor_role: 'system',
  actor_user_id: null,
  reason: null,
  detail: {},
  created_at: createdAt,
  tenant_id: 't1',
})

describe('getBookingTimeline 的排序', () => {
  it('同一時間的堂數退回失敗排在取消之後（資料庫回傳順序相反也一樣）', async () => {
    const entries = await getBookingTimeline(
      fakeClient([
        row('f', 'booking.refund_failed'),
        row('v', 'leave_request.voided'),
        row('c', 'booking.cancelled'),
        row('a', 'leave_request.approved_refund'),
      ]),
      'b1',
    )
    expect(entries.map((e) => e.event)).toEqual([
      'leave_request.approved_refund',
      'booking.cancelled',
      'booking.refund_failed',
      'leave_request.voided',
    ])
  })

  it('時間不同時仍以時間為準', async () => {
    const entries = await getBookingTimeline(
      fakeClient([
        row('f', 'booking.refund_failed', '2026-12-02T01:00:00Z'),
        row('c', 'booking.cancelled', '2026-12-02T02:00:00Z'),
      ]),
      'b1',
    )
    expect(entries.map((e) => e.id)).toEqual(['f', 'c'])
  })
})
