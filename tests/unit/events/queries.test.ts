// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeAdmin, fakeBuilder, type FakeBuilder } from '../helpers/fake-supabase'

vi.mock('server-only', () => ({}))

import { AppError } from '@/lib/errors'
import {
  getEventSeatsTakenForMember,
  getPublicEventByCode,
  getPublicEventStats,
  getTenantEvent,
  getTenantPaymentSettings,
  listEventQuestions,
  listEventSignups,
  listPublicOpenEvents,
  listSignupStatRows,
  listTenantEvents,
  listTenantEventsInRange,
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

describe('getEventSeatsTakenForMember：教練端一場活動的已佔名額', () => {
  it('用資料庫函式 event_seats_taken_for_member 的數字', async () => {
    const client = fakeAdmin(
      {},
      { event_seats_taken_for_member: () => builder({ data: 7, error: null }) },
    )
    await expect(getEventSeatsTakenForMember(client as AnyClient, 'e1')).resolves.toBe(7)
    expect(client.rpc).toHaveBeenCalledWith('event_seats_taken_for_member', { p_event_id: 'e1' })
  })

  it('0 人就是 0', async () => {
    const client = fakeAdmin(
      {},
      { event_seats_taken_for_member: () => builder({ data: 0, error: null }) },
    )
    await expect(getEventSeatsTakenForMember(client as AnyClient, 'e1')).resolves.toBe(0)
  })

  it('查詢失敗、回傳不是數字都丟錯，不回 0', async () => {
    silence()
    for (const result of [
      { data: null, error: DB_ERROR },
      { data: null, error: null },
      { data: '7', error: null },
    ]) {
      const client = fakeAdmin({}, { event_seats_taken_for_member: () => builder(result) })
      await expectReadFailed(getEventSeatsTakenForMember(client as AnyClient, 'e1'))
    }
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

describe('listSignupStatRows：整個教練團隊各場活動的統計欄位', () => {
  function statRow(i: number) {
    return {
      id: `s${i}`,
      event_id: i % 2 === 0 ? 'e1' : 'e2',
      status: 'paid',
      headcount: 1,
      hold_expires_at: null,
      refund_state: null,
    }
  }
  const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => statRow(from + i))

  /** 每次 from('event_signups') 依序回下一頁；記下每一頁的 builder（看 range 帶什麼） */
  function pagedClient(results: unknown[]) {
    const builders: Array<ReturnType<typeof builder>> = []
    let n = 0
    const client = fakeAdmin({
      event_signups: () => {
        const b = builder(results[n++] ?? { data: [], error: null })
        b.range = vi.fn(() => b)
        builders.push(b)
        return b
      },
    })
    return { client, builders }
  }

  it('沒有活動：直接回空陣列，不查資料庫', async () => {
    const { client } = pagedClient([])
    await expect(listSignupStatRows(client as AnyClient, [])).resolves.toEqual([])
    expect(client.from).not.toHaveBeenCalled()
  })

  it('只選統計欄位（不含姓名、電話、回答、報名連結），只搬統計要用的欄位', async () => {
    const { client, builders } = pagedClient([{ data: page(0, 2), error: null }])
    const rows = await listSignupStatRows(client as AnyClient, ['e1', 'e2'])
    const columns = builders[0]!.select.mock.calls[0]![0] as string
    expect(columns).toBe('id, event_id, status, headcount, hold_expires_at, refund_state')
    for (const key of ['name', 'phone', 'answers', 'access_token', 'source_hash', '*']) {
      expect(columns.split(', ')).not.toContain(key)
    }
    expect(builders[0]!.in).toHaveBeenCalledWith('event_id', ['e1', 'e2'])
    expect(rows).toEqual([
      { event_id: 'e1', status: 'paid', headcount: 1, hold_expires_at: null, refund_state: null },
      { event_id: 'e2', status: 'paid', headcount: 1, hold_expires_at: null, refund_state: null },
    ])
  })

  it('分頁讀到底：第一頁剛好 1000 筆會再讀下一頁，最後一頁不足 1000 筆就停', async () => {
    const { client, builders } = pagedClient([
      { data: page(0, 1000), error: null },
      { data: page(1000, 999), error: null },
    ])
    const rows = await listSignupStatRows(client as AnyClient, ['e1', 'e2'])
    expect(rows).toHaveLength(1999)
    expect(builders).toHaveLength(2)
    expect(builders[0]!.range).toHaveBeenCalledWith(0, 999)
    expect(builders[1]!.range).toHaveBeenCalledWith(1000, 1999)
    expect(builders[0]!.order).toHaveBeenCalledWith('id', { ascending: true })
  })

  it('剛好 1000 筆：再讀一頁（0 筆）才停', async () => {
    const { client, builders } = pagedClient([
      { data: page(0, 1000), error: null },
      { data: [], error: null },
    ])
    await expect(listSignupStatRows(client as AnyClient, ['e1'])).resolves.toHaveLength(1000)
    expect(builders).toHaveLength(2)
  })

  it('999 筆：只讀一頁', async () => {
    const { client, builders } = pagedClient([{ data: page(0, 999), error: null }])
    await expect(listSignupStatRows(client as AnyClient, ['e1'])).resolves.toHaveLength(999)
    expect(builders).toHaveLength(1)
  })

  it('活動 id 每批最多 200 個（「已結束」分頁的活動會累積，避免查詢網址太長），每批各自讀到底', async () => {
    const eventIds = Array.from({ length: 401 }, (_, i) => `e${i}`) // 3 批：200、200、1
    const { client, builders } = pagedClient([
      { data: page(0, 1000), error: null }, // 第一批剛好一頁 → 再讀一頁
      { data: page(1000, 1), error: null },
      { data: page(2000, 2), error: null },
      { data: page(3000, 3), error: null },
    ])
    const rows = await listSignupStatRows(client as AnyClient, eventIds)
    expect(rows).toHaveLength(1000 + 1 + 2 + 3)
    const chunks = builders.map((b) => b.in.mock.calls[0]![1] as string[])
    expect(chunks.map((c) => c.length)).toEqual([200, 200, 200, 1])
    expect(new Set(chunks.flat())).toEqual(new Set(eventIds))
    expect(builders.map((b) => b.range!.mock.calls[0])).toEqual([
      [0, 999],
      [1000, 1999],
      [0, 999],
      [0, 999],
    ])
  })

  it('第一批成功、第二批失敗：丟錯，不回第一批', async () => {
    silence()
    const eventIds = Array.from({ length: 201 }, (_, i) => `e${i}`)
    const { client } = pagedClient([
      { data: page(0, 3), error: null },
      { data: null, error: DB_ERROR },
    ])
    await expectReadFailed(listSignupStatRows(client as AnyClient, eventIds))
  })

  it('任何一頁查詢失敗都丟錯，不回部分或空的結果', async () => {
    silence()
    const first = pagedClient([{ data: null, error: DB_ERROR }])
    await expectReadFailed(listSignupStatRows(first.client as AnyClient, ['e1']))

    const second = pagedClient([
      { data: page(0, 1000), error: null },
      { data: null, error: DB_ERROR },
    ])
    await expectReadFailed(listSignupStatRows(second.client as AnyClient, ['e1']))
  })

  it('紀錄裡不寫個資：錯誤訊息裡的長數字、id 會先遮掉', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client } = pagedClient([
      {
        data: null,
        error: { message: 'bad 0912345678 11111111-2222-3333-4444-555555555555', code: 'XX000' },
      },
    ])
    await expectReadFailed(listSignupStatRows(client as AnyClient, ['e1']))
    const logged = JSON.stringify(spy.mock.calls)
    expect(logged).not.toContain('0912345678')
    expect(logged).not.toContain('11111111-2222-3333-4444-555555555555')
  })
})

describe('listTenantEventsInRange：教練端行事曆這段期間的活動', () => {
  const FROM = '2026-11-29T16:00:00.000Z'
  const TO = '2026-12-06T16:00:00.000Z'

  it('只選行事曆要的欄位；只要開放報名、停止報名；與期間重疊（開始 < 結束點、結束 > 開始點）', async () => {
    const b = builder({ data: [fullEventRow], error: null })
    const client = fakeAdmin({ events: () => b })
    const result = await listTenantEventsInRange(client as AnyClient, 't1', FROM, TO)
    expect(b.select).toHaveBeenCalledWith(
      'id, title, start_at, end_at, status, host_member_ids, capacity',
    )
    expect(b.eq).toHaveBeenCalledWith('tenant_id', 't1')
    expect(b.in).toHaveBeenCalledWith('status', ['open', 'closed'])
    expect(b.lt).toHaveBeenCalledWith('start_at', TO)
    expect(b.gt).toHaveBeenCalledWith('end_at', FROM)
    expect(b.order).toHaveBeenCalledWith('start_at', { ascending: true })
    // 就算資料庫多回了欄位，也只搬行事曆要的
    expect(result).toEqual([
      {
        id: 'e1',
        title: '週末登山',
        start_at: '2026-12-20T02:00:00.000Z',
        end_at: '2026-12-20T06:00:00.000Z',
        status: 'open',
        host_member_ids: ['m1'],
        capacity: 10,
      },
    ])
  })

  it('就算資料庫回了草稿或已取消的也拿掉', async () => {
    const client = fakeAdmin({
      events: () =>
        builder({
          data: [
            { ...fullEventRow, id: 'd', status: 'draft' },
            { ...fullEventRow, id: 'c', status: 'cancelled' },
            { ...fullEventRow, id: 'k', status: 'closed' },
          ],
          error: null,
        }),
    })
    const result = await listTenantEventsInRange(client as AnyClient, 't1', FROM, TO)
    expect(result.map((r) => [r.id, r.status])).toEqual([['k', 'closed']])
  })

  it('沒有活動回空陣列', async () => {
    const client = fakeAdmin({ events: () => builder({ data: [], error: null }) })
    await expect(listTenantEventsInRange(client as AnyClient, 't1', FROM, TO)).resolves.toEqual([])
  })

  it('查詢失敗丟錯，不回空陣列', async () => {
    silence()
    const client = fakeAdmin({ events: () => builder({ data: null, error: DB_ERROR }) })
    await expectReadFailed(listTenantEventsInRange(client as AnyClient, 't1', FROM, TO))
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
