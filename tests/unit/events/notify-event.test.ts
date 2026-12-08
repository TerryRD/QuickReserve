// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAdmin, fakeBuilder, type FakeBuilder } from '../helpers/fake-supabase'

const createSupabaseAdminClient = vi.fn()
const pushToUser = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseAdminClient: () => createSupabaseAdminClient(),
}))
vi.mock('@/lib/push', () => ({
  pushToUser: (...args: unknown[]) => pushToUser(...args),
}))

import {
  eventFullNotice,
  newSignupNotice,
  notifyEventFull,
  notifyEventNewSignup,
  notifyEventSeatFreed,
  notifyEventTransferReported,
  seatFreedNotice,
  transferReportedNotice,
} from '@/lib/notify-event'

function builder(result: unknown) {
  const b = fakeBuilder(result) as FakeBuilder & Record<string, ReturnType<typeof vi.fn>>
  for (const m of ['order', 'gt', 'maybeSingle']) b[m] = vi.fn(() => b)
  return b
}

const BASE = { eventId: 'e1', tenantId: 't1', eventTitle: '週末登山' }

const MEMBERS = [
  // 帶活動的教練（助教）
  { id: 'm-host', user_id: 'u-host', role: 'staff', status: 'active' },
  // Owner，同時也是帶活動的教練 → 只發一次
  { id: 'm-owner', user_id: 'u-owner', role: 'owner', status: 'active' },
  // 第二位 Owner，沒有帶活動 → 也要發
  { id: 'm-owner2', user_id: 'u-owner2', role: 'owner', status: 'active' },
  // 沒帶活動的助教 → 不發
  { id: 'm-other', user_id: 'u-other', role: 'staff', status: 'active' },
  // 帶活動但已離職（查詢條件已排除；就算資料庫回了也不發）
  { id: 'm-left', user_id: 'u-left', role: 'staff', status: 'inactive' },
  // 帶活動但還沒綁帳號 → 不發
  { id: 'm-invite', user_id: null, role: 'staff', status: 'active' },
]

function setup(opts: { eventError?: boolean; membersError?: boolean; noEvent?: boolean } = {}) {
  const membersBuilder = builder(
    opts.membersError ? { data: null, error: { message: 'boom' } } : { data: MEMBERS, error: null },
  )
  const admin = fakeAdmin({
    events: () =>
      builder(
        opts.eventError
          ? { data: null, error: { message: 'boom' } }
          : opts.noEvent
            ? { data: null, error: null }
            : {
                data: { host_member_ids: ['m-host', 'm-owner', 'm-left', 'm-invite'] },
                error: null,
              },
      ),
    tenant_members: () => membersBuilder,
  })
  createSupabaseAdminClient.mockReturnValue(admin)
  return { admin, membersBuilder }
}

beforeEach(() => {
  pushToUser.mockReset()
  pushToUser.mockResolvedValue({ sent: 1, failed: 0, removed: 0 })
  createSupabaseAdminClient.mockReset()
})
afterEach(() => vi.restoreAllMocks())

describe('通知文字（規格 §10.2）', () => {
  it('有人填了末 5 碼', () => {
    expect(
      transferReportedNotice({ ...BASE, signupName: '王小明', signupCode: 'B07', last5: '12345' }),
    ).toEqual({
      title: '活動報名待核對',
      body: '王小明（B07）填了末 5 碼 12345（週末登山），請核對收款',
    })
  })

  it('活動額滿', () => {
    expect(eventFullNotice({ ...BASE, seatsTaken: 10, capacity: 10 })).toEqual({
      title: '活動額滿',
      body: '週末登山已額滿（10/10）',
    })
  })

  it('活動有空位', () => {
    expect(seatFreedNotice({ ...BASE, freedSeats: 2, waitlistCount: 3 })).toEqual({
      title: '活動有空位',
      body: '週末登山空出 2 個名額，候補還有 3 筆，請聯絡候補的人',
    })
  })

  it('新的活動報名（正式與候補）', () => {
    const args = { ...BASE, signupName: '王小明', headcount: 2, seatsTaken: 5, capacity: 10 }
    expect(newSignupNotice({ ...args, waitlisted: false })).toEqual({
      title: '新的活動報名',
      body: '王小明報名了週末登山 2 人（5/10）',
    })
    expect(newSignupNotice({ ...args, waitlisted: true }).body).toBe(
      '王小明排了週末登山的候補 2 人',
    )
  })
})

describe('收件人', () => {
  it('帶活動的教練＋所有 Owner，在職、已綁帳號、去掉重複', async () => {
    const { membersBuilder } = setup()
    await notifyEventFull({ ...BASE, seatsTaken: 10, capacity: 10 })
    const users = pushToUser.mock.calls.map((c) => (c[1] as { userId: string }).userId).sort()
    expect(users).toEqual(['u-host', 'u-owner', 'u-owner2'])
    expect(membersBuilder.eq).toHaveBeenCalledWith('status', 'active')
    expect(membersBuilder.eq).toHaveBeenCalledWith('tenant_id', 't1')
  })

  it('每則的類型、連結、關聯 id', async () => {
    setup()
    await notifyEventSeatFreed({ ...BASE, freedSeats: 1, waitlistCount: 2 })
    for (const [, dispatch] of pushToUser.mock.calls) {
      expect(dispatch).toMatchObject({
        type: 'event_seat_freed',
        relatedId: 'e1',
        payload: { url: '/events/e1', title: '活動有空位' },
      })
    }
  })

  it.each([
    [
      'event_transfer_reported',
      () =>
        notifyEventTransferReported({
          ...BASE,
          signupName: '王小明',
          signupCode: 'B07',
          last5: '12345',
        }),
    ],
    ['event_full', () => notifyEventFull({ ...BASE, seatsTaken: 10, capacity: 10 })],
    ['event_seat_freed', () => notifyEventSeatFreed({ ...BASE, freedSeats: 1, waitlistCount: 1 })],
    [
      'event_new_signup',
      () =>
        notifyEventNewSignup({
          ...BASE,
          signupName: '王小明',
          headcount: 1,
          seatsTaken: 1,
          capacity: 10,
          waitlisted: false,
        }),
    ],
  ])('%s 用對的通知類型', async (type, run) => {
    setup()
    await run()
    expect(pushToUser).toHaveBeenCalled()
    for (const [, dispatch] of pushToUser.mock.calls) expect(dispatch.type).toBe(type)
  })
})

describe('失敗不往外丟', () => {
  it('讀取活動失敗：不發、不丟錯、只記活動 id', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    setup({ eventError: true })
    await expect(notifyEventFull({ ...BASE, seatsTaken: 1, capacity: 1 })).resolves.toBeUndefined()
    expect(pushToUser).not.toHaveBeenCalled()
    expect(spy).toHaveBeenCalled()
  })

  it('找不到活動：不發、不丟錯', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    setup({ noEvent: true })
    await expect(notifyEventFull({ ...BASE, seatsTaken: 1, capacity: 1 })).resolves.toBeUndefined()
    expect(pushToUser).not.toHaveBeenCalled()
  })

  it('讀取成員失敗：不發、不丟錯', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    setup({ membersError: true })
    await expect(notifyEventFull({ ...BASE, seatsTaken: 1, capacity: 1 })).resolves.toBeUndefined()
    expect(pushToUser).not.toHaveBeenCalled()
  })

  it('連線建立失敗：不丟錯', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    createSupabaseAdminClient.mockImplementation(() => {
      throw new Error('no key')
    })
    await expect(notifyEventFull({ ...BASE, seatsTaken: 1, capacity: 1 })).resolves.toBeUndefined()
  })

  it('一位收件人發送失敗，其他人照發', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    setup()
    pushToUser.mockRejectedValueOnce(new Error('push down'))
    await expect(
      notifyEventTransferReported({
        ...BASE,
        signupName: '王小明',
        signupCode: 'B07',
        last5: '12345',
      }),
    ).resolves.toBeUndefined()
    expect(pushToUser).toHaveBeenCalledTimes(3)
    // 紀錄裡不出現姓名與末 5 碼以外的個資：至少不含電話格式的字串
    const logged = JSON.stringify(spy.mock.calls.map((c) => c.map(String)))
    expect(logged).not.toMatch(/09[0-9]{8}/)
  })
})
