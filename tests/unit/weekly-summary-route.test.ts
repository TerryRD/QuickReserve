// @vitest-environment node
// 每週預覽排程路由（src/app/api/cron/weekly-summary/route.ts）：
//   - 預約那一查必須用 inner join（availability_slots!inner）：時間條件才會過濾預約本身
//   - 資料庫一次最多回 1000 筆：兩查都分頁讀到底，第 1001 筆的人也要算到、也要收到推播
//   - 任何一查（第一頁或第二頁）失敗：整支回失敗，一則推播都不送
//   - 「下週 N 個預約／時段」的計算照舊（同一人多筆加總）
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

// 2026-12-06（週日）20:00 台北時間 → 下週＝12/7（一）00:00～12/14 00:00 台北時間
const NOW = new Date('2026-12-06T12:00:00Z')
const WEEK_START = '2026-12-06T16:00:00.000Z'
const WEEK_END = '2026-12-13T16:00:00.000Z'
const DB_ERROR = { message: 'boom' }

const bookingRow = (customerId: string) => ({
  customer_id: customerId,
  availability_slots: { start_at: '2026-12-08T02:00:00+00:00' },
})
const slotRow = (userId: string | null) => ({ tenant_members: userId ? { user_id: userId } : null })
const page = <T>(rows: T[]) => ({ data: rows, error: null })
const rowsOf = <T>(make: (i: number) => T, from: number, n: number) =>
  Array.from({ length: n }, (_, i) => make(from + i))

/** 每個資料表依序回 pages 的下一頁（用完回空頁）；記下每一次的 builder */
function setup(pages: { bookings?: unknown[]; availability_slots?: unknown[] }) {
  const builders: Record<'bookings' | 'availability_slots', Builder[]> = {
    bookings: [],
    availability_slots: [],
  }
  const make = (table: 'bookings' | 'availability_slots') => {
    let n = 0
    return () => {
      const b = fakeBuilder(pages[table]?.[n++] ?? page([])) as Builder
      b.order = vi.fn(() => b)
      b.range = vi.fn(() => b)
      builders[table].push(b)
      return b
    }
  }
  const admin = fakeAdmin({
    bookings: make('bookings'),
    availability_slots: make('availability_slots'),
  })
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

  describe('預約那一查用 inner join', () => {
    // 假連線無法模擬 PostgREST 的篩選（不會真的依 availability_slots.start_at 過濾），
    // 所以用「select 必須帶 availability_slots!inner(」鎖住這個修正：
    // 沒有 !inner 時，時間條件只過濾嵌入的時段欄位、不過濾預約，會把學員所有預約都算成下週。
    it('select 帶 availability_slots!inner，時間條件下在嵌入的時段開始時間上', async () => {
      const { builders } = setup({ bookings: [page([bookingRow('stu-1')])] })

      const res = await GET(req())

      expect(res.status).toBe(200)
      const b = builders.bookings[0]!
      expect(b.select).toHaveBeenCalledTimes(1)
      expect(b.select.mock.calls[0]![0]).toContain('availability_slots!inner(')
      expect(b.in).toHaveBeenCalledWith('status', ['pending', 'confirmed'])
      expect(b.gte).toHaveBeenCalledWith('availability_slots.start_at', WEEK_START)
      expect(b.lt).toHaveBeenCalledWith('availability_slots.start_at', WEEK_END)
    })

    it('兩查都依 id 排序、從第 0 筆開始分頁', async () => {
      const { builders } = setup({})

      await GET(req())

      for (const table of ['bookings', 'availability_slots'] as const) {
        const b = builders[table][0]!
        expect(b.order.mock.calls).toEqual([['id']])
        expect(b.range).toHaveBeenCalledWith(0, 999)
      }
    })
  })

  describe('分頁讀到底', () => {
    it('預約剛好 1000 筆：再讀一頁（0 筆）才停，1000 位學員都收到推播', async () => {
      const { builders } = setup({
        bookings: [page(rowsOf((i) => bookingRow(`stu-${i}`), 0, 1000)), page([])],
      })

      const body = await (await GET(req())).json()

      expect(builders.bookings).toHaveLength(2)
      expect(builders.bookings[1]!.range).toHaveBeenCalledWith(1000, 1999)
      expect(pushToUser).toHaveBeenCalledTimes(1000)
      expect(body.sent).toBe(1000)
    })

    it('預約 1001 筆：第 1001 筆（第二頁）的學員也有算到、也有收到推播', async () => {
      const { builders } = setup({
        bookings: [
          page(rowsOf((i) => bookingRow(`stu-${i}`), 0, 1000)),
          page([bookingRow('stu-1000')]),
        ],
      })

      const body = await (await GET(req())).json()

      expect(builders.bookings).toHaveLength(2)
      expect(pushToUser).toHaveBeenCalledTimes(1001)
      expect(pushedBodies()['stu-1000']).toBe('下週您有 1 個預約')
      expect(body.sent).toBe(1001)
    })

    it('同一位學員的預約跨頁：兩頁加總成一則推播', async () => {
      setup({
        bookings: [
          page([...rowsOf((i) => bookingRow(`stu-${i}`), 0, 999), bookingRow('stu-x')]),
          page([bookingRow('stu-x'), bookingRow('stu-x')]),
        ],
      })

      await GET(req())

      expect(pushedBodies()['stu-x']).toBe('下週您有 3 個預約')
    })

    it('時段 1001 個：第 1001 個時段的教練也有算到、也有收到推播', async () => {
      const { builders } = setup({
        availability_slots: [
          page(rowsOf((i) => slotRow(`coach-${i}`), 0, 1000)),
          page([slotRow('coach-1000')]),
        ],
      })

      await GET(req())

      expect(builders.availability_slots).toHaveLength(2)
      expect(builders.availability_slots[1]!.range).toHaveBeenCalledWith(1000, 1999)
      expect(pushToUser).toHaveBeenCalledTimes(1001)
      expect(pushedBodies()['coach-1000']).toBe('下週您有 1 個時段')
    })
  })

  describe('讀取失敗：整支回失敗、不送推播', () => {
    it.each([
      ['預約第一頁失敗', { bookings: [{ data: null, error: DB_ERROR }] }],
      [
        '預約第二頁失敗',
        {
          bookings: [
            page(rowsOf((i) => bookingRow(`stu-${i}`), 0, 1000)),
            { data: null, error: DB_ERROR },
          ],
        },
      ],
      [
        '時段第一頁失敗',
        {
          bookings: [page([bookingRow('stu-1')])],
          availability_slots: [{ data: null, error: DB_ERROR }],
        },
      ],
      [
        '時段第二頁失敗',
        {
          bookings: [page([bookingRow('stu-1')])],
          availability_slots: [
            page(rowsOf((i) => slotRow(`coach-${i}`), 0, 1000)),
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
  })

  describe('下週 N 的計算照舊', () => {
    it('同一位學員多筆加總；同時是教練的人只收學員那則；教練的時段數加總', async () => {
      setup({
        bookings: [
          page([bookingRow('stu-1'), bookingRow('stu-2'), bookingRow('stu-1'), bookingRow('both')]),
        ],
        availability_slots: [
          page([slotRow('coach-1'), slotRow('coach-1'), slotRow(null), slotRow('both')]),
        ],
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
      expect(body).toEqual({ sent: 4, weekStart: WEEK_START })
    })
  })
})
