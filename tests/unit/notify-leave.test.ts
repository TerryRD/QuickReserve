import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({ createSupabaseAdminClient: vi.fn() }))
vi.mock('@/lib/push', () => ({ pushToUser: vi.fn() }))

import {
  notifyLeaveAutoRejected,
  notifyLeaveReminder,
  notifyLeaveResolved,
  notifyLeaveSubmitted,
} from '@/lib/notify-leave'
import { notifyRescheduled, notifySlotFormed } from '@/lib/notify-booking'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { pushToUser } from '@/lib/push'

const push = vi.mocked(pushToUser)
const adminFactory = vi.mocked(createSupabaseAdminClient)

beforeEach(() => {
  push.mockReset()
  push.mockResolvedValue({ sent: 0, failed: 0, removed: 0 })
  adminFactory.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

// 包 1 留下的簽章：內容補上後，任何失敗（連資料庫就出錯）都只記錄、不往外丟、不發通知
describe('第 2 階段通知：失敗時不往外丟', () => {
  const CALLS: [string, () => Promise<void>][] = [
    ['notifySlotFormed', () => notifySlotFormed('slot-1')],
    ['notifyRescheduled（學員改期）', () => notifyRescheduled('booking-2', 'customer')],
    ['notifyRescheduled（教練代改期）', () => notifyRescheduled('booking-2', 'tenant')],
    ['notifyLeaveSubmitted', () => notifyLeaveSubmitted('req-1')],
    ['notifyLeaveReminder', () => notifyLeaveReminder('req-1')],
    ['notifyLeaveResolved', () => notifyLeaveResolved('req-1')],
    ['notifyLeaveAutoRejected', () => notifyLeaveAutoRejected('req-1')],
  ]

  it.each(CALLS)('%s：連資料庫出錯 → resolve、不發通知、有記錄', async (_name, call) => {
    adminFactory.mockImplementation(() => {
      throw new Error('admin down')
    })
    await expect(call()).resolves.toBeUndefined()
    expect(push).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalled()
  })
})

type Row = Record<string, unknown>

/** 假的後端連線：依 eq 條件過濾指定表的資料；failing 的表查詢回錯誤 */
function fakeAdmin(tables: Record<string, Row[]>, failing: string[] = []) {
  return {
    from(table: string) {
      const filters: [string, unknown][] = []
      const result = () => {
        if (failing.includes(table)) return { data: null, error: { message: 'boom' } }
        const rows = (tables[table] ?? []).filter((r) => filters.every(([c, v]) => r[c] === v))
        return { data: rows, error: null }
      }
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (col: string, val: unknown) => {
          filters.push([col, val])
          return builder
        },
        maybeSingle: () => {
          const r = result()
          return Promise.resolve({ data: r.data?.[0] ?? null, error: r.error })
        },
      }
      return builder
    },
  }
}

function useAdmin(tables: Record<string, Row[]>, failing: string[] = []) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  adminFactory.mockReturnValue(fakeAdmin(tables, failing) as any)
}

const TIME = '2026/12/03（四）19:00'
const REQUEST = {
  id: 'req-1',
  booking_id: 'b-1',
  customer_id: 'u-student',
  reason: '家裡臨時有事',
  status: 'pending',
  handle_note: null,
  handled_by_system: false,
  customers: { display_name: '陳小明' },
  tenants: { name: '羽球王教練' },
  requested_slot: { start_at: '2026-12-06T06:00:00Z' },
  bookings: {
    services: { name: '一對一基礎課' },
    availability_slots: {
      start_at: '2026-12-03T11:00:00Z',
      tenant_members: { user_id: 'u-staff' },
    },
  },
}

const call = (i = 0) => push.mock.calls[i]![1]

describe('notifyLeaveSubmitted', () => {
  it('通知該時段的教練（不另通知 Owner），連到教練端預約明細，事件是請假申請', async () => {
    useAdmin({ leave_requests: [REQUEST] })
    await notifyLeaveSubmitted('req-1')

    expect(push).toHaveBeenCalledTimes(1)
    expect(call()).toEqual({
      userId: 'u-staff',
      type: 'leave_request',
      payload: {
        title: '請假申請',
        body: `陳小明 對 ${TIME} 的 一對一基礎課 送出請假申請，請在開課前處理。原因：家裡臨時有事。想改到 2026/12/06（日）14:00。`,
        url: '/bookings/b-1',
        tag: 'leave-req-1',
      },
      relatedId: 'req-1',
    })
  })

  it('讀不到申請、時段沒有綁定帳號的教練 → 不發', async () => {
    useAdmin({}, ['leave_requests'])
    await notifyLeaveSubmitted('req-1')
    useAdmin({
      leave_requests: [{ ...REQUEST, bookings: { ...REQUEST.bookings, availability_slots: null } }],
    })
    await notifyLeaveSubmitted('req-1')
    expect(push).not.toHaveBeenCalled()
  })
})

describe('notifyLeaveReminder', () => {
  it('審核中 → 再提醒該時段的教練', async () => {
    useAdmin({ leave_requests: [REQUEST] })
    await notifyLeaveReminder('req-1')
    expect(call()).toMatchObject({
      userId: 'u-staff',
      type: 'leave_request',
      payload: { title: '請假申請尚未處理', url: '/bookings/b-1' },
    })
  })

  it('已經不在審核中 → 不發', async () => {
    useAdmin({ leave_requests: [{ ...REQUEST, status: 'approved_refund' }] })
    await notifyLeaveReminder('req-1')
    expect(push).not.toHaveBeenCalled()
  })
})

describe('notifyLeaveResolved', () => {
  it('同意改期 → 通知學員，連到改期後的新預約', async () => {
    useAdmin({
      leave_requests: [{ ...REQUEST, status: 'approved_reschedule', handle_note: '可以' }],
      bookings: [{ id: 'b-new', rescheduled_from_booking_id: 'b-1' }],
    })
    await notifyLeaveResolved('req-1')
    expect(call()).toMatchObject({
      userId: 'u-student',
      type: 'leave_request',
      payload: {
        title: '請假申請已同意（改期）',
        url: '/my-bookings/b-new',
      },
    })
    expect(call().payload.body).toContain('處理說明：可以。')
  })

  it('同意改期但找不到新預約 → 連到原預約', async () => {
    useAdmin({ leave_requests: [{ ...REQUEST, status: 'approved_reschedule' }] }, ['bookings'])
    await notifyLeaveResolved('req-1')
    expect(call().payload.url).toBe('/my-bookings/b-1')
  })

  it('同意退回且改發補堂 → 內文含補堂與到期日', async () => {
    useAdmin({
      leave_requests: [{ ...REQUEST, status: 'approved_refund' }],
      customer_purchases: [
        { source_booking_id: 'b-1', origin: 'makeup', expires_at: '2027-01-10T04:00:00Z' },
      ],
    })
    await notifyLeaveResolved('req-1')
    expect(call().payload.body).toContain('改發補堂 1 堂，請在 2027/01/10 前使用')
    expect(call().payload.url).toBe('/my-bookings/b-1')
  })

  it('同意退回、沒有補堂 → 已退回 1 堂', async () => {
    useAdmin({ leave_requests: [{ ...REQUEST, status: 'approved_refund' }] })
    await notifyLeaveResolved('req-1')
    expect(call().payload.body).toContain('已退回 1 堂。')
  })

  it('不同意 → 通知學員，含處理說明；學員收到的不出現 Owner／助教', async () => {
    useAdmin({
      leave_requests: [{ ...REQUEST, status: 'rejected', handle_note: '名額已經排滿' }],
    })
    await notifyLeaveResolved('req-1')
    const { title, body } = call().payload
    expect(title).toBe('請假申請未獲同意')
    expect(body).toContain('處理說明：名額已經排滿。')
    for (const word of ['Owner', '助教']) {
      expect(title).not.toContain(word)
      expect(body).not.toContain(word)
    }
  })

  it('系統自動不同意的申請 → 用自動不同意的文案', async () => {
    useAdmin({ leave_requests: [{ ...REQUEST, status: 'rejected', handled_by_system: true }] })
    await notifyLeaveResolved('req-1')
    expect(call().payload.body).toContain('在開課前沒有處理')
  })

  it('還在審核中、已撤回、已失效 → 不發', async () => {
    for (const status of ['pending', 'withdrawn', 'void']) {
      useAdmin({ leave_requests: [{ ...REQUEST, status }] })
      await notifyLeaveResolved('req-1')
    }
    expect(push).not.toHaveBeenCalled()
  })
})

describe('notifyLeaveAutoRejected', () => {
  it('系統自動不同意 → 通知學員，連到學員端預約明細', async () => {
    useAdmin({ leave_requests: [{ ...REQUEST, status: 'rejected', handled_by_system: true }] })
    await notifyLeaveAutoRejected('req-1')
    expect(call()).toEqual({
      userId: 'u-student',
      type: 'leave_request',
      payload: {
        title: '請假申請未獲同意',
        body: `羽球王教練 在開課前沒有處理您對 ${TIME} 的 一對一基礎課 的請假申請，系統已視為不同意，預約維持不變。`,
        url: '/my-bookings/b-1',
        tag: 'leave-req-1-resolved',
      },
      relatedId: 'req-1',
    })
  })

  it('教練親自不同意、或還在審核中 → 不發', async () => {
    useAdmin({ leave_requests: [{ ...REQUEST, status: 'rejected' }] })
    await notifyLeaveAutoRejected('req-1')
    useAdmin({ leave_requests: [REQUEST] })
    await notifyLeaveAutoRejected('req-1')
    expect(push).not.toHaveBeenCalled()
  })

  it('推播丟錯 → 不往外丟', async () => {
    useAdmin({ leave_requests: [{ ...REQUEST, status: 'rejected', handled_by_system: true }] })
    push.mockRejectedValue(new Error('push down'))
    await expect(notifyLeaveAutoRejected('req-1')).resolves.toBeUndefined()
  })
})
