// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeAdmin, fakeBuilder, type FakeBuilder } from '../helpers/fake-supabase'

vi.mock('server-only', () => ({}))

import { AppError } from '@/lib/errors'
import {
  getPublicEventByCode,
  getPublicEventStats,
  getTenantEvent,
  getTenantPaymentSettings,
  listEventQuestions,
  listEventSignups,
  listPublicOpenEvents,
  listTenantEvents,
} from '@/lib/events/queries'

/** fakeBuilder 再加上這裡會用到的 order、gt、maybeSingle（都回自己，可以一路串接） */
function builder(result: unknown) {
  const b = fakeBuilder(result) as FakeBuilder & Record<string, ReturnType<typeof vi.fn>>
  for (const m of ['order', 'gt', 'maybeSingle']) b[m] = vi.fn(() => b)
  return b
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any

const DB_ERROR = { message: 'connection reset', code: '08006' }

const FORBIDDEN_PUBLIC_KEYS = [
  'host_member_ids',
  'notify_new_signup',
  'created_by',
  'purge_summary',
  'tenant_id',
  'signup_prefix',
]

const fullEventRow = {
  id: 'e1',
  code: 'abc123',
  title: '週末登山',
  description: '說明',
  location: '陽明山',
  start_at: '2026-12-20T02:00:00.000Z',
  end_at: '2026-12-20T06:00:00.000Z',
  capacity: 10,
  max_per_signup: 5,
  waitlist_enabled: true,
  fee: 500,
  payment_method: 'transfer',
  no_refund_days: 3,
  refund_note: '',
  signup_close_at: null,
  status: 'open',
  cancel_reason: null,
  time_changed_at: null,
  signups_purged_at: null,
  // 下面這些就算資料庫多回了，也不可以出現在公開端的結果裡
  host_member_ids: ['m1'],
  notify_new_signup: true,
  created_by: 'u1',
  purge_summary: null,
  tenant_id: 't1',
  signup_prefix: 'B',
}

afterEach(() => vi.restoreAllMocks())

function silence() {
  vi.spyOn(console, 'error').mockImplementation(() => {})
}

async function expectReadFailed(p: Promise<unknown>) {
  await expect(p).rejects.toBeInstanceOf(AppError)
  await expect(p).rejects.toMatchObject({
    code: 'EVENT_READ_FAILED',
    message: '目前無法取得資料，請稍後再試',
  })
}

describe('教練端：查詢失敗會丟錯，不回空的結果', () => {
  it.each([
    ['listTenantEvents', 'events', (c: AnyClient) => listTenantEvents(c, 't1')],
    ['getTenantEvent', 'events', (c: AnyClient) => getTenantEvent(c, 'e1')],
    ['listEventQuestions', 'event_questions', (c: AnyClient) => listEventQuestions(c, 'e1')],
    ['listEventSignups', 'event_signups', (c: AnyClient) => listEventSignups(c, 'e1')],
    [
      'getTenantPaymentSettings',
      'tenant_payment_settings',
      (c: AnyClient) => getTenantPaymentSettings(c, 't1'),
    ],
  ])('%s', async (_name, table, call) => {
    silence()
    const client = fakeAdmin({ [table]: () => builder({ data: null, error: DB_ERROR }) })
    await expectReadFailed(call(client))
  })
})

describe('教練端：查無此筆回 null、空清單回空陣列', () => {
  it('getTenantEvent 查無此筆回 null', async () => {
    const client = fakeAdmin({ events: () => builder({ data: null, error: null }) })
    await expect(getTenantEvent(client as AnyClient, 'e1')).resolves.toBeNull()
  })

  it('getTenantPaymentSettings 還沒設定回 null', async () => {
    const client = fakeAdmin({
      tenant_payment_settings: () => builder({ data: null, error: null }),
    })
    await expect(getTenantPaymentSettings(client as AnyClient, 't1')).resolves.toBeNull()
  })

  it('listTenantEvents 沒有活動回空陣列', async () => {
    const client = fakeAdmin({ events: () => builder({ data: [], error: null }) })
    await expect(listTenantEvents(client as AnyClient, 't1')).resolves.toEqual([])
  })

  it('listEventSignups 不選報名連結與來源雜湊', async () => {
    const b = builder({ data: [], error: null })
    const client = fakeAdmin({ event_signups: () => b })
    await listEventSignups(client as AnyClient, 'e1')
    const columns = b.select.mock.calls[0]![0] as string
    expect(columns).not.toContain('access_token')
    expect(columns).not.toContain('source_hash')
    expect(columns).not.toContain('*')
  })
})

describe('公開端', () => {
  it('listPublicOpenEvents：只搬公開欄位、不用 select *', async () => {
    const b = builder({ data: [fullEventRow], error: null })
    const client = fakeAdmin({ events: () => b })
    const result = await listPublicOpenEvents(client as AnyClient, 't1')
    expect(result).toHaveLength(1)
    for (const key of FORBIDDEN_PUBLIC_KEYS) expect(result[0]).not.toHaveProperty(key)
    const columns = b.select.mock.calls[0]![0] as string
    expect(columns).not.toContain('*')
    for (const key of FORBIDDEN_PUBLIC_KEYS) expect(columns).not.toContain(key)
    expect(b.in).toHaveBeenCalledWith('status', ['open', 'closed'])
  })

  it('listPublicOpenEvents：就算資料庫回了草稿也拿掉', async () => {
    const client = fakeAdmin({
      events: () => builder({ data: [{ ...fullEventRow, status: 'draft' }], error: null }),
    })
    await expect(listPublicOpenEvents(client as AnyClient, 't1')).resolves.toEqual([])
  })

  it('listPublicOpenEvents：查詢失敗丟錯', async () => {
    silence()
    const client = fakeAdmin({ events: () => builder({ data: null, error: DB_ERROR }) })
    await expectReadFailed(listPublicOpenEvents(client as AnyClient, 't1'))
  })

  it('getPublicEventByCode：回活動＋啟用中的題目，不含禁止的欄位', async () => {
    const qb = builder({
      data: [
        {
          id: 'q1',
          display_order: 0,
          label: '飲食',
          help_text: '',
          kind: 'single',
          is_required: true,
          options: ['葷', '素'],
          allow_other: true,
          settings: {},
        },
      ],
      error: null,
    })
    const client = fakeAdmin({
      events: () => builder({ data: fullEventRow, error: null }),
      event_questions: () => qb,
    })
    const result = await getPublicEventByCode(client as AnyClient, 't1', 'abc123')
    expect(result).not.toBeNull()
    for (const key of FORBIDDEN_PUBLIC_KEYS) expect(result!.event).not.toHaveProperty(key)
    expect(result!.event.fee).toBe(500)
    expect(result!.questions).toEqual([
      expect.objectContaining({ id: 'q1', kind: 'single', options: ['葷', '素'] }),
    ])
    expect(qb.eq).toHaveBeenCalledWith('is_active', true)
    expect(qb.select.mock.calls[0]![0]).not.toContain('tenant_id')
  })

  it('getPublicEventByCode：找不到回 null', async () => {
    const client = fakeAdmin({ events: () => builder({ data: null, error: null }) })
    await expect(getPublicEventByCode(client as AnyClient, 't1', 'nope')).resolves.toBeNull()
  })

  it('getPublicEventByCode：草稿一律當成不存在', async () => {
    const client = fakeAdmin({
      events: () => builder({ data: { ...fullEventRow, status: 'draft' }, error: null }),
    })
    await expect(getPublicEventByCode(client as AnyClient, 't1', 'abc123')).resolves.toBeNull()
  })

  it('getPublicEventByCode：活動或題目查詢失敗都丟錯', async () => {
    silence()
    const failEvent = fakeAdmin({ events: () => builder({ data: null, error: DB_ERROR }) })
    await expectReadFailed(getPublicEventByCode(failEvent as AnyClient, 't1', 'abc123'))

    const failQuestions = fakeAdmin({
      events: () => builder({ data: fullEventRow, error: null }),
      event_questions: () => builder({ data: null, error: DB_ERROR }),
    })
    await expectReadFailed(getPublicEventByCode(failQuestions as AnyClient, 't1', 'abc123'))
  })

  it('getPublicEventStats：已佔名額用資料庫函式、候補數用筆數', async () => {
    const wb = builder({ data: null, count: 2, error: null })
    const client = fakeAdmin(
      { event_signups: () => wb },
      { event_seats_taken: () => builder({ data: 7, error: null }) },
    )
    await expect(getPublicEventStats(client as AnyClient, 'e1')).resolves.toEqual({
      seatsTaken: 7,
      waitlistCount: 2,
    })
    expect(client.rpc).toHaveBeenCalledWith('event_seats_taken', { p_event_id: 'e1' })
    expect(wb.eq).toHaveBeenCalledWith('status', 'waitlisted')
  })

  it('getPublicEventStats：名額或候補查詢失敗都丟錯，不回 0', async () => {
    silence()
    const failSeats = fakeAdmin(
      { event_signups: () => builder({ data: null, count: 0, error: null }) },
      { event_seats_taken: () => builder({ data: null, error: DB_ERROR }) },
    )
    await expectReadFailed(getPublicEventStats(failSeats as AnyClient, 'e1'))

    const failCount = fakeAdmin(
      { event_signups: () => builder({ data: null, count: null, error: DB_ERROR }) },
      { event_seats_taken: () => builder({ data: 0, error: null }) },
    )
    await expectReadFailed(getPublicEventStats(failCount as AnyClient, 'e1'))
  })
})
