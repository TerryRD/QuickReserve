// @vitest-environment node
// 「撞到已有的預約」的唯讀查詢：條件都在資料庫端篩，查詢失敗丟錯（不可當成沒有撞到）。
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { AppError } from '@/lib/errors'
import { findBookingConflicts } from '@/app/(tenant)/events/_components/server-data'

type Call = [string, ...unknown[]]

function fakeClient(result: { data: unknown; error: unknown }) {
  const calls: Call[] = []
  const builder: Record<string, unknown> = {}
  for (const m of ['select', 'in', 'lt', 'gt', 'eq']) {
    builder[m] = (...args: unknown[]) => {
      calls.push([m, ...args])
      return builder
    }
  }
  builder.then = (resolve: (v: unknown) => unknown) => resolve(result)
  const client = {
    from: (table: string) => {
      calls.push(['from', table])
      return builder
    },
  }
  return { client, calls }
}

const INPUT = {
  hostMemberIds: ['m1', 'm2'],
  startAt: '2026-12-20T02:00:00.000Z',
  endAt: '2026-12-20T04:00:00.000Z',
}

describe('findBookingConflicts', () => {
  it('在資料庫端篩：待確認／已確認、帶活動的教練的時段、時間重疊（頭尾相接不算）', async () => {
    const { client, calls } = fakeClient({ data: [], error: null })
    await findBookingConflicts(client as never, INPUT)
    expect(calls).toContainEqual(['from', 'bookings'])
    expect(calls.find((c) => c[0] === 'select')?.[1]).toContain('availability_slots!inner(')
    expect(calls).toContainEqual(['in', 'status', ['pending', 'confirmed']])
    expect(calls).toContainEqual(['in', 'availability_slots.member_id', ['m1', 'm2']])
    // 時段開始 < 活動結束 而且 時段結束 > 活動開始（嚴格的大小於：剛好接在前後不算撞）
    expect(calls).toContainEqual(['lt', 'availability_slots.start_at', INPUT.endAt])
    expect(calls).toContainEqual(['gt', 'availability_slots.end_at', INPUT.startAt])
  })

  it('回傳學員、服務、時間，依時間排序', async () => {
    const { client } = fakeClient({
      data: [
        {
          id: 'b2',
          status: 'confirmed',
          customers: { display_name: '何大偉' },
          services: { name: '小團體課' },
          availability_slots: {
            start_at: '2026-12-20T03:00:00Z',
            end_at: '2026-12-20T04:00:00Z',
            member_id: 'm1',
          },
        },
        {
          id: 'b1',
          status: 'pending',
          customers: { display_name: '林小芳' },
          services: { name: '一對一' },
          availability_slots: {
            start_at: '2026-12-20T02:00:00Z',
            end_at: '2026-12-20T03:00:00Z',
            member_id: 'm1',
          },
        },
      ],
      error: null,
    })
    const out = await findBookingConflicts(client as never, INPUT)
    expect(out.map((c) => [c.bookingId, c.customerName, c.serviceName])).toEqual([
      ['b1', '林小芳', '一對一'],
      ['b2', '何大偉', '小團體課'],
    ])
  })

  it('查詢失敗丟錯，不回空陣列', async () => {
    const { client } = fakeClient({ data: null, error: { message: 'boom' } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(findBookingConflicts(client as never, INPUT)).rejects.toBeInstanceOf(AppError)
    spy.mockRestore()
  })
})
