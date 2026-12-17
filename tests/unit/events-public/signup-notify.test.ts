// @vitest-environment node
// 送出報名後要不要通知教練（src/app/[tenantSlug]/events/[code]/signup-notify.ts、_lib/notice-rules.ts）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAdmin, fakeBuilder, type FakeBuilder } from '../helpers/fake-supabase'

vi.mock('server-only', () => ({}))

const notify = vi.hoisted(() => ({ full: vi.fn(), newSignup: vi.fn() }))
vi.mock('@/lib/notify-event', () => ({
  notifyEventFull: notify.full,
  notifyEventNewSignup: notify.newSignup,
}))

import { notifyAfterSignup } from '@/app/[tenantSlug]/events/[code]/signup-notify'
import {
  shouldNotifySeatFreed,
  shouldNotifyTransferReported,
  signupNoticePlan,
} from '@/app/[tenantSlug]/events/_lib/notice-rules'

const TOKEN = '0123456789abcdef0123456789abcdef'
const EVENT_ID = '11111111-2222-4333-8444-555555555555'

function getResult(status: string) {
  return {
    signup: {
      id: 's1',
      signup_code: 'B07',
      name: '張小安',
      phone: '0912345678',
      headcount: 2,
      answers: {},
      status,
      payment_method: 'transfer',
      amount: 1000,
      transfer_last5: null,
      hold_expires_at: '2099-01-01T00:00:00Z',
      paid_at: null,
      cancelled_at: null,
      cancelled_by: null,
      cancel_reason: null,
      refund_state: null,
      refund_marked_at: null,
      created_at: '2026-12-01T00:00:00Z',
      waitlist_position: status === 'waitlisted' ? 1 : null,
    },
    event: {
      id: EVENT_ID,
      tenant_id: 'tenant-1',
      code: 'abc123',
      title: '新春桌球體驗營',
      description: '',
      location: '',
      start_at: '2099-01-02T00:00:00Z',
      end_at: '2099-01-02T02:00:00Z',
      time_changed_at: null,
      status: 'open',
      cancel_reason: null,
      fee: 500,
      payment_method: 'transfer',
      no_refund_days: 3,
      refund_note: '',
    },
    questions: [],
    bank: null,
    bank_missing: false,
  }
}

function makeAdmin(o: {
  status: string
  notifyNew: boolean
  capacity: number
  seatsTaken: number
  getError?: boolean
}) {
  const withMaybe = (r: unknown) => () => {
    const b = fakeBuilder(r) as FakeBuilder & Record<string, unknown>
    b.maybeSingle = vi.fn(() => b)
    return b
  }
  return fakeAdmin(
    {
      events: withMaybe({
        data: { notify_new_signup: o.notifyNew, capacity: o.capacity, title: '新春桌球體驗營' },
        error: null,
      }),
      event_signups: withMaybe({ count: 0, error: null }),
    },
    {
      event_signup_get: () =>
        fakeBuilder(
          o.getError
            ? { data: null, error: { message: 'connection reset' } }
            : { data: getResult(o.status), error: null },
        ),
      event_seats_taken: () => fakeBuilder({ data: o.seatsTaken, error: null }),
    },
  )
}

beforeEach(() => {
  notify.full.mockReset().mockResolvedValue(undefined)
  notify.newSignup.mockReset().mockResolvedValue(undefined)
})
afterEach(() => vi.restoreAllMocks())

describe('signupNoticePlan', () => {
  it('有開新報名通知 → 發；沒開 → 不發', () => {
    expect(
      signupNoticePlan({ notifyNewSignup: true, waitlisted: false, seatsTaken: 1, capacity: 10 })
        .newSignup,
    ).toBe(true)
    expect(
      signupNoticePlan({ notifyNewSignup: false, waitlisted: false, seatsTaken: 1, capacity: 10 })
        .newSignup,
    ).toBe(false)
  })

  it('額滿：已佔 9／10 不發、10／10 發、11／10 發；候補不發', () => {
    const plan = (seatsTaken: number, waitlisted = false) =>
      signupNoticePlan({ notifyNewSignup: false, waitlisted, seatsTaken, capacity: 10 }).full
    expect(plan(9)).toBe(false)
    expect(plan(10)).toBe(true)
    expect(plan(11)).toBe(true)
    expect(plan(10, true)).toBe(false)
  })

  it('填末 5 碼：第一次才發', () => {
    expect(shouldNotifyTransferReported({ first_report: true })).toBe(true)
    expect(shouldNotifyTransferReported({ first_report: false })).toBe(false)
    expect(shouldNotifyTransferReported({})).toBe(false)
  })

  it('自己取消：空出名額而且有人候補才發', () => {
    expect(shouldNotifySeatFreed({ freed_seats: 1, waitlist_count: 1 })).toBe(true)
    expect(shouldNotifySeatFreed({ freed_seats: 0, waitlist_count: 1 })).toBe(false)
    expect(shouldNotifySeatFreed({ freed_seats: 1, waitlist_count: 0 })).toBe(false)
    expect(shouldNotifySeatFreed({})).toBe(false)
  })
})

describe('notifyAfterSignup', () => {
  it('有開新報名通知、還沒額滿 → 只發新報名', async () => {
    const admin = makeAdmin({
      status: 'awaiting_transfer',
      notifyNew: true,
      capacity: 10,
      seatsTaken: 5,
    })
    await notifyAfterSignup(admin as never, { token: TOKEN, eventId: EVENT_ID })
    expect(notify.newSignup).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      tenantId: 'tenant-1',
      eventTitle: '新春桌球體驗營',
      signupName: '張小安',
      headcount: 2,
      seatsTaken: 5,
      capacity: 10,
      waitlisted: false,
    })
    expect(notify.full).not.toHaveBeenCalled()
    // 只直接查 events 的三個欄位
    const eventsCall = admin.from.mock.results.find(
      (_, i) => admin.from.mock.calls[i]![0] === 'events',
    )
    expect((eventsCall!.value as FakeBuilder).select).toHaveBeenCalledWith(
      'notify_new_signup, capacity, title',
    )
  })

  it('沒開新報名通知、這一筆讓活動額滿 → 只發額滿', async () => {
    const admin = makeAdmin({
      status: 'registered',
      notifyNew: false,
      capacity: 10,
      seatsTaken: 10,
    })
    await notifyAfterSignup(admin as never, { token: TOKEN, eventId: EVENT_ID })
    expect(notify.newSignup).not.toHaveBeenCalled()
    expect(notify.full).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      tenantId: 'tenant-1',
      eventTitle: '新春桌球體驗營',
      seatsTaken: 10,
      capacity: 10,
    })
  })

  it('候補 → 不發額滿；有開新報名通知時發「排了候補」', async () => {
    const admin = makeAdmin({ status: 'waitlisted', notifyNew: true, capacity: 10, seatsTaken: 10 })
    await notifyAfterSignup(admin as never, { token: TOKEN, eventId: EVENT_ID })
    expect(notify.full).not.toHaveBeenCalled()
    expect(notify.newSignup).toHaveBeenCalledWith(expect.objectContaining({ waitlisted: true }))
  })

  it('讀取失敗 → 不發、不丟錯，紀錄不含報名連結', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const admin = makeAdmin({
      status: 'registered',
      notifyNew: true,
      capacity: 10,
      seatsTaken: 10,
      getError: true,
    })
    await expect(
      notifyAfterSignup(admin as never, { token: TOKEN, eventId: EVENT_ID }),
    ).resolves.toBeUndefined()
    expect(notify.newSignup).not.toHaveBeenCalled()
    expect(notify.full).not.toHaveBeenCalled()
    expect(JSON.stringify(spy.mock.calls)).not.toContain(TOKEN)
  })

  it('通知函式丟錯 → notifyAfterSignup 照樣正常結束', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    notify.full.mockRejectedValue(new Error('push down'))
    const admin = makeAdmin({
      status: 'registered',
      notifyNew: false,
      capacity: 10,
      seatsTaken: 10,
    })
    await expect(
      notifyAfterSignup(admin as never, { token: TOKEN, eventId: EVENT_ID }),
    ).resolves.toBeUndefined()
    await new Promise((r) => setTimeout(r, 0))
  })
})
