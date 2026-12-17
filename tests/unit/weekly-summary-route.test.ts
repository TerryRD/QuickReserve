// @vitest-environment node
// 每週預覽排程路由（src/app/api/cron/weekly-summary/route.ts）：
//   - 下週人數由資料庫函式加總（20261205100200_booking_aggregates.sql）：
//     weekly_summary_customer_counts（學員下週預約數）、weekly_summary_member_counts（在職教練下週時段數）
//   - 週界由路由算好傳進函式：台灣時間下週一 00:00（同一個值也是推播的去重值）
//   - 函式回一人一列，人數仍可能超過 1000：分頁讀到底，第 1001 位也要收到推播
//   - 任何一頁失敗（含資料庫還沒有函式）：整支回失敗，一則推播都不送
//   - 同時是學員與教練的人只收學員那則
// 「下週以外的預約不算」「已取消不算」「只算在職成員」在資料庫測試（tests/db/booking-aggregates.test.ts）驗證。
// 不連任何資料庫：連線換成假的。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAdmin, fakeBuilder, type FakeBuilder } from './helpers/fake-supabase'

const { createSupabaseAdminClient, pushToUser } = vi.hoisted(() => ({
  createSupabaseAdminClient: vi.fn(),
  pushToUser: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseAdminClient: () => createSupabaseAdminClient(),
  createSupabaseServerClient: vi.fn(),
}))
vi.mock('@/lib/push', () => ({ pushToUser }))

import { GET } from '@/app/api/cron/weekly-summary/route'

type Builder = FakeBuilder & Record<'order' | 'range', ReturnType<typeof vi.fn>>
type Fn = 'weekly_summary_customer_counts' | 'weekly_summary_member_counts'

// 2026-12-06（週日）20:00 台北時間 → 下週＝12/7（一）00:00 台北時間
const NOW = new Date('2026-12-06T12:00:00Z')
const WEEK_START = '2026-12-06T16:00:00.000Z'
const DB_ERROR = { message: 'boom' }

const cust = (userId: string, n = 1) => ({ user_id: userId, booking_count: n })
const coach = (userId: string, n = 1) => ({ user_id: userId, slot_count: n })
const page = <T>(rows: T[]) => ({ data: rows, error: null })
const rowsOf = <T>(make: (i: number) => T, from: number, n: number) =>
  Array.from({ length: n }, (_, i) => make(from + i))

/** 每支函式依序回 pages 的下一頁（用完回空頁）；記下每一次的 builder */
function setup(pages: Partial<Record<Fn, unknown[]>>) {
  const builders: Record<Fn, Builder[]> = {
    weekly_summary_customer_counts: [],
    weekly_summary_member_counts: [],
  }
  const make = (fn: Fn) => {
    let n = 0
    return () => {
      const b = fakeBuilder(pages[fn]?.[n++] ?? page([])) as Builder
      b.order = vi.fn(() => b)
      b.range = vi.fn(() => b)
      builders[fn].push(b)
      return b
    }
  }
  const admin = fakeAdmin(
    {},
    {
      weekly_summary_customer_counts: make('weekly_summary_customer_counts'),
      weekly_summary_member_counts: make('weekly_summary_member_counts'),
    },
  )
  createSupabaseAdminClient.mockReturnValue(admin)
  return { admin, builders }
}

const req = () =>
  new Request('http://localhost/api/cron/weekly-summary', {
    headers: { authorization: 'Bearer s3cret' },
  })

/** 推播對象 → 內文 */
const pushedBodies = () =>
  Object.fromEntries(
    pushToUser.mock.calls.map((args) => {
      const d = args[1] as { userId: string; payload: { body: string } }
      return [d.userId, d.payload.body]
    }),
  )

describe('每週預覽排程路由', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    vi.stubEnv('CRON_SECRET', 's3cret')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    createSupabaseAdminClient.mockReset()
    pushToUser.mockReset()
    pushToUser.mockResolvedValue({ sent: 1, failed: 0, removed: 0 })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  describe('呼叫資料庫函式', () => {
    it('兩支函式都帶下週一 00:00（台灣時間）、依 user_id 排序、從第 0 筆開始分頁；不再直接讀預約與時段表', async () => {
      const { admin, builders } = setup({})

      const res = await GET(req())

      expect(res.status).toBe(200)
      expect(admin.rpc).toHaveBeenCalledWith('weekly_summary_customer_counts', {
        p_week_start: WEEK_START,
      })
      expect(admin.rpc).toHaveBeenCalledWith('weekly_summary_member_counts', {
        p_week_start: WEEK_START,
      })
      expect(admin.from).not.toHaveBeenCalled()
      for (const fn of [
        'weekly_summary_customer_counts',
        'weekly_summary_member_counts',
      ] as const) {
        const b = builders[fn][0]!
        expect(b.order.mock.calls).toEqual([['user_id']])
        expect(b.range).toHaveBeenCalledWith(0, 999)
      }
    })

    it.each([
      ['台灣週日 20:00（排程時間）→ 隔天週一', '2026-12-06T12:00:00Z', '2026-12-06T16:00:00.000Z'],
      [
        '台灣週一 00:30 → 7 天後的週一（不是今天）',
        '2026-12-06T16:30:00Z',
        '2026-12-13T16:00:00.000Z',
      ],
      ['台灣週六 23:59 → 隔兩天的週一', '2026-12-05T15:59:00Z', '2026-12-06T16:00:00.000Z'],
      [
        'UTC 已是週日、台灣已是週一 07:00 → 7 天後的週一',
        '2026-12-06T23:00:00Z',
        '2026-12-13T16:00:00.000Z',
      ],
    ])('週界：%s', async (_name, now, weekStart) => {
      vi.setSystemTime(new Date(now))
      const { admin } = setup({})

      const body = await (await GET(req())).json()

      expect(admin.rpc).toHaveBeenCalledWith('weekly_summary_customer_counts', {
        p_week_start: weekStart,
      })
      expect(body.weekStart).toBe(weekStart)
    })
  })

  describe('分頁讀到底', () => {
    it('學員剛好 1000 位：再讀一頁（0 筆）才停，1000 位都收到推播', async () => {
      const { builders } = setup({
        weekly_summary_customer_counts: [page(rowsOf((i) => cust(`stu-${i}`), 0, 1000)), page([])],
      })

      const body = await (await GET(req())).json()

      expect(builders.weekly_summary_customer_counts).toHaveLength(2)
      expect(builders.weekly_summary_customer_counts[1]!.range).toHaveBeenCalledWith(1000, 1999)
      expect(pushToUser).toHaveBeenCalledTimes(1000)
      expect(body.sent).toBe(1000)
    })

    it('學員 1001 位：第 1001 位（第二頁）也收到推播', async () => {
      setup({
        weekly_summary_customer_counts: [
          page(rowsOf((i) => cust(`stu-${i}`), 0, 1000)),
          page([cust('stu-1000', 4)]),
        ],
      })

      const body = await (await GET(req())).json()

      expect(pushToUser).toHaveBeenCalledTimes(1001)
      expect(pushedBodies()['stu-1000']).toBe('下週您有 4 個預約')
      expect(body.sent).toBe(1001)
    })

    it('教練 1001 位：第 1001 位（第二頁）也收到推播', async () => {
      const { builders } = setup({
        weekly_summary_member_counts: [
          page(rowsOf((i) => coach(`coach-${i}`), 0, 1000)),
          page([coach('coach-1000', 7)]),
        ],
      })

      await GET(req())

      expect(builders.weekly_summary_member_counts).toHaveLength(2)
      expect(pushToUser).toHaveBeenCalledTimes(1001)
      expect(pushedBodies()['coach-1000']).toBe('下週您有 7 個時段')
    })
  })

  describe('讀取失敗：整支回失敗、不送推播', () => {
    it.each([
      ['學員函式第一頁失敗', { weekly_summary_customer_counts: [{ data: null, error: DB_ERROR }] }],
      [
        '學員函式第二頁失敗',
        {
          weekly_summary_customer_counts: [
            page(rowsOf((i) => cust(`stu-${i}`), 0, 1000)),
            { data: null, error: DB_ERROR },
          ],
        },
      ],
      [
        '教練函式第一頁失敗',
        {
          weekly_summary_customer_counts: [page([cust('stu-1')])],
          weekly_summary_member_counts: [{ data: null, error: DB_ERROR }],
        },
      ],
      [
        '教練函式第二頁失敗',
        {
          weekly_summary_customer_counts: [page([cust('stu-1')])],
          weekly_summary_member_counts: [
            page(rowsOf((i) => coach(`coach-${i}`), 0, 1000)),
            { data: null, error: DB_ERROR },
          ],
        },
      ],
    ])('%s → 500，一則推播都不送', async (_name, pages) => {
      setup(pages)

      const res = await GET(req())

      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'boom' })
      expect(pushToUser).not.toHaveBeenCalled()
    })

    it('資料庫還沒有這支函式（PGRST202）→ 500，不當成沒人要通知', async () => {
      setup({
        weekly_summary_customer_counts: [
          { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } },
        ],
      })

      const res = await GET(req())

      expect(res.status).toBe(500)
      expect(pushToUser).not.toHaveBeenCalled()
    })
  })

  describe('推播內容', () => {
    it('數字照函式回傳；同時是教練的人只收學員那則；去重值是週界', async () => {
      setup({
        weekly_summary_customer_counts: [
          page([cust('stu-1', 2), cust('stu-2', 1), cust('both', 1)]),
        ],
        weekly_summary_member_counts: [page([coach('coach-1', 2), coach('both', 5)])],
      })

      const body = await (await GET(req())).json()

      expect(pushedBodies()).toEqual({
        'stu-1': '下週您有 2 個預約',
        'stu-2': '下週您有 1 個預約',
        both: '下週您有 1 個預約',
        'coach-1': '下週您有 2 個時段',
      })
      expect(pushToUser).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          userId: 'stu-1',
          type: 'weekly_summary',
          scheduledFor: WEEK_START,
          payload: expect.objectContaining({ url: '/my-bookings' }),
        }),
      )
      expect(pushToUser).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          userId: 'coach-1',
          scheduledFor: WEEK_START,
          payload: expect.objectContaining({ url: '/calendar' }),
        }),
      )
      expect(body).toEqual({ sent: 4, weekStart: WEEK_START })
    })
  })
})
