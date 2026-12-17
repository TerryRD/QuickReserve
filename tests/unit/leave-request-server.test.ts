// @vitest-environment node
// loadPendingLeaveBookingIds：教練團隊審核中請假申請的預約 id，問資料庫函式 team_pending_leave_booking_ids。
// 讀取失敗或回傳形狀不對一律丟錯，呼叫端照讀取失敗處理，不可當成沒有請假申請。
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { loadPendingLeaveBookingIds } from '@/lib/leave-request-server'

type Client = Parameters<typeof loadPendingLeaveBookingIds>[0]

function fakeClient(result: { data: unknown; error: { message: string } | null }) {
  const rpc = vi.fn(async (_name: string, _args: unknown) => result)
  return { client: { rpc } as unknown as Client, rpc }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('loadPendingLeaveBookingIds', () => {
  it('資料庫函式回預約 id 陣列 → 回 Set；只帶這個教練團隊的 id 呼叫', async () => {
    const { client, rpc } = fakeClient({ data: ['b-1', 'b-2', 'b-1'], error: null })
    const ids = await loadPendingLeaveBookingIds(client, 'tenant-1')
    expect(ids).toBeInstanceOf(Set)
    expect([...ids]).toEqual(['b-1', 'b-2'])
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledWith('team_pending_leave_booking_ids', {
      p_tenant_id: 'tenant-1',
    })
  })

  it('沒有任何審核中的申請（空陣列）→ 回空的 Set', async () => {
    const { client } = fakeClient({ data: [], error: null })
    const ids = await loadPendingLeaveBookingIds(client, 'tenant-1')
    expect(ids.size).toBe(0)
  })

  it('資料庫函式回錯誤 → 丟錯，不當成沒有請假申請', async () => {
    const { client } = fakeClient({ data: null, error: { message: 'boom' } })
    await expect(loadPendingLeaveBookingIds(client, 'tenant-1')).rejects.toThrow('讀取請假申請失敗')
  })

  it('回傳不是陣列（null）→ 丟錯，不當成沒有請假申請', async () => {
    const { client } = fakeClient({ data: null, error: null })
    await expect(loadPendingLeaveBookingIds(client, 'tenant-1')).rejects.toThrow('讀取請假申請失敗')
  })
})
