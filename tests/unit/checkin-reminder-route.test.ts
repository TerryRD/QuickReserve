// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAdmin, fakeBuilder, type FakeBuilder } from './helpers/fake-supabase'

/**
 * 簽到提醒排程路由：
 *   - 查重一次查完：發過的略過、沒發過的照發；查重查詢失敗時照舊處理、不漏發
 *   - 總時限：超時就停並標明，沒做的留給下一輪
 *   - 同一台主機上一輪還在跑就跳過
 *   - 掃預約分頁讀到底（資料庫一次最多回 1000 筆）：第 1001 筆也會處理；任何一頁失敗就停、不送提醒
 */
const {
  createSupabaseAdminClient,
  notifyCheckinReminder,
  notifyCheckinMissingStudent,
  notifyCheckinMissingCoach,
  notifyLeaveAutoRejected,
  notifyLeaveReminder,
} = vi.hoisted(() => ({
  createSupabaseAdminClient: vi.fn(),
  notifyCheckinReminder: vi.fn(),
  notifyCheckinMissingStudent: vi.fn(),
  notifyCheckinMissingCoach: vi.fn(),
  notifyLeaveAutoRejected: vi.fn(),
  notifyLeaveReminder: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseAdminClient: () => createSupabaseAdminClient(),
  createSupabaseServerClient: vi.fn(),
}))
vi.mock('@/lib/notify-checkin', () => ({
  notifyCheckinReminder,
  notifyCheckinMissingStudent,
  notifyCheckinMissingCoach,
}))
vi.mock('@/lib/notify-leave', () => ({ notifyLeaveAutoRejected, notifyLeaveReminder }))

import { GET } from '@/app/api/cron/checkin-reminder/route'

const NOW = new Date('2026-12-02T10:50:00Z')
const UPCOMING = '2026-12-02T11:00:00Z' // 10 分鐘後開課（提前 15 分鐘提醒 → 該提醒了）
const UPCOMING_DB_FORMAT = '2026-12-02T11:00:00+00:00' // 同一個時間，資料庫回來的寫法
const STARTED = '2026-12-02T10:40:00Z' // 10 分鐘前已開課 → 未簽到提醒

function booking(id: string, customerId: string, startAt: string, slotId = `slot-${id}`) {
  return {
    id,
    slot_id: slotId,
    customer_id: customerId,
    tenant_id: 'tenant-1',
    status: 'confirmed',
    checked_in_at: null,
    customers: { display_name: `學員${id}` },
    services: { name: '團體課' },
    tenants: { checkin_reminder_minutes: 15 },
    availability_slots: { start_at: startAt, tenant_members: { user_id: 'coach-1' } },
  }
}

const logRow = (userId: string, type: string, relatedId: string, scheduledFor: string) => ({
  user_id: userId,
  type,
  related_id: relatedId,
  scheduled_for: scheduledFor,
})

type Builder = FakeBuilder & Record<'order' | 'range', ReturnType<typeof vi.fn>>

/** 掃預約那一查的假查詢：補上分頁用的 order／range */
function pagedBuilder(result: unknown): Builder {
  const b = fakeBuilder(result) as Builder
  b.order = vi.fn(() => b)
  b.range = vi.fn(() => b)
  return b
}

type Setup = {
  /** 每次查都回同一個結果 */
  bookings?: unknown
  /** 依序回每一頁的結果（用完回空頁）；給了就不用 bookings */
  bookingPages?: unknown[]
  log?: () => FakeBuilder
  owners?: unknown[]
  /** 讀負責人那一查的整個結果（給了就蓋過 owners，用來測查詢失敗） */
  ownersResult?: unknown
  noShow?: () => FakeBuilder
  /** expire_leave_requests()（請假申請開課時自動不同意） */
  expire?: () => FakeBuilder
  /** leave_requests_due_reminder()（請假申請第二次提醒） */
  dueReminder?: () => FakeBuilder
}

const rowsOf = <T>(make: (i: number) => T, from: number, n: number) =>
  Array.from({ length: n }, (_, i) => make(from + i))

const noRows = () => fakeBuilder({ data: [], error: null })

function setup({
  bookings,
  bookingPages,
  log,
  owners = [],
  ownersResult,
  noShow,
  expire,
  dueReminder,
}: Setup) {
  let page = 0
  const admin = fakeAdmin(
    {
      bookings: () =>
        pagedBuilder(bookingPages ? (bookingPages[page++] ?? { data: [], error: null }) : bookings),
      notification_log: log ?? (() => fakeBuilder({ data: [], error: null })),
      tenant_members: () => fakeBuilder(ownersResult ?? { data: owners, error: null }),
    },
    {
      mark_no_show_bookings: noShow ?? (() => fakeBuilder({ data: 0, error: null })),
      expire_leave_requests: expire ?? noRows,
      leave_requests_due_reminder: dueReminder ?? noRows,
    },
  )
  createSupabaseAdminClient.mockReturnValue(admin)
  return admin
}

const req = () =>
  new Request('http://localhost/api/cron/checkin-reminder', {
    headers: { authorization: 'Bearer s3cret' },
  })

const logQueries = (admin: ReturnType<typeof fakeAdmin>) =>
  admin.from.mock.calls.filter(([table]) => table === 'notification_log').length

describe('簽到提醒排程路由', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    vi.stubEnv('CRON_SECRET', 's3cret')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    createSupabaseAdminClient.mockReset()
    for (const fn of [
      notifyCheckinReminder,
      notifyCheckinMissingStudent,
      notifyCheckinMissingCoach,
      notifyLeaveAutoRejected,
      notifyLeaveReminder,
    ]) {
      fn.mockReset()
      fn.mockResolvedValue(undefined)
    }
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  describe('查重一次查完', () => {
    it('發過的略過、沒發過的照發；整輪只查一次通知紀錄', async () => {
      const admin = setup({
        bookings: {
          data: [booking('b1', 'stu-1', UPCOMING), booking('b2', 'stu-2', UPCOMING)],
          error: null,
        },
        log: () =>
          fakeBuilder({
            data: [logRow('stu-1', 'checkin_reminder', 'b1', UPCOMING_DB_FORMAT)],
            error: null,
          }),
      })

      const res = await GET(req())
      const body = await res.json()

      expect(res.status).toBe(200)
      expect(logQueries(admin)).toBe(1)
      expect(notifyCheckinReminder).toHaveBeenCalledTimes(1)
      expect(notifyCheckinReminder).toHaveBeenCalledWith('stu-2', '團體課', UPCOMING, 'b2')
      expect(body).toMatchObject({
        scanned: 2,
        reminders: 1,
        skippedAlreadySent: 1,
        dedupFallback: false,
      })
    })

    it('同一筆預約但發過的是別種通知 → 這一種照發', async () => {
      setup({
        bookings: { data: [booking('b1', 'stu-1', UPCOMING)], error: null },
        log: () =>
          fakeBuilder({
            data: [logRow('stu-1', 'checkin_missing', 'b1', UPCOMING_DB_FORMAT)],
            error: null,
          }),
      })

      await GET(req())

      expect(notifyCheckinReminder).toHaveBeenCalledTimes(1)
    })

    it('查重查詢回錯誤 → 全部照常送出（由逐筆查重把關），不漏發', async () => {
      setup({
        bookings: {
          data: [booking('b1', 'stu-1', UPCOMING), booking('b2', 'stu-2', UPCOMING)],
          error: null,
        },
        log: () => fakeBuilder({ data: null, error: { message: 'timeout' } }),
      })

      const res = await GET(req())
      const body = await res.json()

      expect(res.status).toBe(200)
      expect(notifyCheckinReminder).toHaveBeenCalledTimes(2)
      expect(body).toMatchObject({ reminders: 2, skippedAlreadySent: 0, dedupFallback: true })
    })

    it('查重查詢丟例外 → 全部照常送出，不漏發', async () => {
      setup({
        bookings: { data: [booking('b1', 'stu-1', STARTED, 'slot-1')], error: null },
        owners: [{ tenant_id: 'tenant-1', user_id: 'owner-1' }],
        log: () =>
          fakeBuilder(() => {
            throw new Error('network down')
          }),
      })

      const res = await GET(req())
      const body = await res.json()

      expect(res.status).toBe(200)
      expect(notifyCheckinMissingStudent).toHaveBeenCalledTimes(1)
      expect(notifyCheckinMissingCoach).toHaveBeenCalledTimes(2) // 教練＋Owner
      expect(body).toMatchObject({ missingStudents: 1, coachAlerts: 1, dedupFallback: true })
    })

    it('開課後未簽到：教練發過、Owner 沒發過 → 只補發 Owner；學員照發', async () => {
      setup({
        bookings: {
          data: [
            booking('b1', 'stu-1', STARTED, 'slot-1'),
            booking('b2', 'stu-2', STARTED, 'slot-1'),
          ],
          error: null,
        },
        owners: [{ tenant_id: 'tenant-1', user_id: 'owner-1' }],
        log: () =>
          fakeBuilder({
            data: [
              logRow('coach-1', 'checkin_missing', 'slot-1', STARTED),
              logRow('stu-1', 'checkin_missing', 'b1', STARTED),
            ],
            error: null,
          }),
      })

      const res = await GET(req())
      const body = await res.json()

      expect(notifyCheckinMissingStudent).toHaveBeenCalledTimes(1)
      expect(notifyCheckinMissingStudent).toHaveBeenCalledWith('stu-2', '團體課', STARTED, 'b2')
      expect(notifyCheckinMissingCoach).toHaveBeenCalledTimes(1)
      expect(notifyCheckinMissingCoach).toHaveBeenCalledWith(
        'owner-1',
        '團體課',
        STARTED,
        'slot-1',
        ['學員b1', '學員b2'],
      )
      expect(body).toMatchObject({ missingStudents: 1, coachAlerts: 1, skippedAlreadySent: 2 })
    })

    it('全部都發過 → 一則都不送，但仍然標未出席', async () => {
      const admin = setup({
        bookings: { data: [booking('b1', 'stu-1', UPCOMING)], error: null },
        log: () =>
          fakeBuilder({
            data: [logRow('stu-1', 'checkin_reminder', 'b1', UPCOMING)],
            error: null,
          }),
        noShow: () => fakeBuilder({ data: 3, error: null }),
      })

      const res = await GET(req())
      const body = await res.json()

      expect(notifyCheckinReminder).not.toHaveBeenCalled()
      expect(admin.rpc).toHaveBeenCalledWith('mark_no_show_bookings')
      expect(body).toMatchObject({ reminders: 0, noShowMarked: 3, noShowFailed: false })
    })

    it('沒有任何要提醒的預約 → 不查通知紀錄，仍然標未出席', async () => {
      const admin = setup({ bookings: { data: [], error: null } })

      const res = await GET(req())

      expect(res.status).toBe(200)
      expect(logQueries(admin)).toBe(0)
      expect(admin.rpc).toHaveBeenCalledWith('mark_no_show_bookings')
    })
  })

  describe('失敗時照舊處理', () => {
    it('掃預約失敗 → 500，不送任何通知', async () => {
      setup({ bookings: { data: null, error: { message: 'db down' } } })

      const res = await GET(req())

      expect(res.status).toBe(500)
      expect(notifyCheckinReminder).not.toHaveBeenCalled()
    })

    it('掃預約第二頁失敗 → 500，不送任何通知、不標未出席（第一頁的也不送）', async () => {
      const admin = setup({
        bookingPages: [
          { data: rowsOf((i) => booking(`b${i}`, `stu-${i}`, UPCOMING), 0, 1000), error: null },
          { data: null, error: { message: 'db down' } },
        ],
      })

      const res = await GET(req())

      expect(res.status).toBe(500)
      expect(await res.json()).toMatchObject({ error: 'db down' })
      expect(notifyCheckinReminder).not.toHaveBeenCalled()
      expect(notifyCheckinMissingStudent).not.toHaveBeenCalled()
      expect(notifyCheckinMissingCoach).not.toHaveBeenCalled()
      expect(admin.rpc).not.toHaveBeenCalledWith('mark_no_show_bookings')
    })

    it('讀負責人失敗 → 500＋ownersFailed；學員與時段教練照送、標未出席照做，只有負責人那份不送', async () => {
      const admin = setup({
        bookings: {
          data: [booking('b1', 'stu-1', STARTED, 'slot-1'), booking('b2', 'stu-2', UPCOMING)],
          error: null,
        },
        ownersResult: { data: null, error: { message: 'db down' } },
      })

      const res = await GET(req())
      const body = await res.json()

      expect(res.status).toBe(500)
      expect(body).toMatchObject({ ownersFailed: true, reminders: 1, missingStudents: 1 })
      expect(notifyCheckinReminder).toHaveBeenCalledWith('stu-2', '團體課', UPCOMING, 'b2')
      expect(notifyCheckinMissingStudent).toHaveBeenCalledWith('stu-1', '團體課', STARTED, 'b1')
      // 只送時段教練，負責人那份這一輪沒送
      expect(notifyCheckinMissingCoach).toHaveBeenCalledTimes(1)
      expect(notifyCheckinMissingCoach.mock.calls[0]![0]).toBe('coach-1')
      expect(admin.rpc).toHaveBeenCalledWith('mark_no_show_bookings')
    })

    it('讀負責人成功 → 200、ownersFailed 為 false', async () => {
      setup({
        bookings: { data: [booking('b1', 'stu-1', STARTED, 'slot-1')], error: null },
        owners: [{ tenant_id: 'tenant-1', user_id: 'owner-1' }],
      })

      const res = await GET(req())
      const body = await res.json()

      expect(res.status).toBe(200)
      expect(body).toMatchObject({ ownersFailed: false })
      expect(notifyCheckinMissingCoach).toHaveBeenCalledTimes(2) // 教練＋負責人
    })

    it('標未出席失敗 → 回應標明失敗，不冒充成 0 筆', async () => {
      setup({
        bookings: { data: [], error: null },
        noShow: () => fakeBuilder({ data: null, error: { message: 'boom' } }),
      })

      const body = await (await GET(req())).json()

      expect(body).toMatchObject({ noShowMarked: 0, noShowFailed: true })
    })
  })

  describe('掃預約分頁讀到底', () => {
    const bookingsBuilders = (admin: ReturnType<typeof fakeAdmin>) =>
      admin.from.mock.results
        .filter((_, i) => admin.from.mock.calls[i]![0] === 'bookings')
        .map((r) => r.value as Builder)

    it('依 id 排序、從第 0 筆開始讀；條件照舊', async () => {
      const admin = setup({ bookings: { data: [], error: null } })

      await GET(req())

      const [b] = bookingsBuilders(admin)
      expect(b!.select.mock.calls[0]![0]).toContain('availability_slots!inner(')
      expect(b!.eq).toHaveBeenCalledWith('status', 'confirmed')
      expect(b!.order.mock.calls).toEqual([['id']])
      expect(b!.range).toHaveBeenCalledWith(0, 999)
    })

    it('剛好 1000 筆：再讀一頁（0 筆）才停，1000 筆都提醒', async () => {
      const admin = setup({
        bookingPages: [
          { data: rowsOf((i) => booking(`b${i}`, `stu-${i}`, UPCOMING), 0, 1000), error: null },
          { data: [], error: null },
        ],
      })

      const body = await (await GET(req())).json()

      const builders = bookingsBuilders(admin)
      expect(builders).toHaveLength(2)
      expect(builders[1]!.range).toHaveBeenCalledWith(1000, 1999)
      expect(notifyCheckinReminder).toHaveBeenCalledTimes(1000)
      expect(body).toMatchObject({ scanned: 1000, reminders: 1000 })
    })

    it('1001 筆：第 1001 筆（第二頁）的預約也有處理', async () => {
      const admin = setup({
        bookingPages: [
          { data: rowsOf((i) => booking(`b${i}`, `stu-${i}`, UPCOMING), 0, 1000), error: null },
          { data: [booking('b1000', 'stu-1000', UPCOMING)], error: null },
        ],
      })

      const res = await GET(req())
      const body = await res.json()

      expect(res.status).toBe(200)
      expect(bookingsBuilders(admin)).toHaveLength(2)
      expect(notifyCheckinReminder).toHaveBeenCalledTimes(1001)
      expect(notifyCheckinReminder).toHaveBeenCalledWith('stu-1000', '團體課', UPCOMING, 'b1000')
      expect(body).toMatchObject({ scanned: 1001, reminders: 1001 })
    })

    it('每一頁都帶了中止訊號', async () => {
      const admin = setup({
        bookingPages: [
          { data: rowsOf((i) => booking(`b${i}`, `stu-${i}`, UPCOMING), 0, 1000), error: null },
          { data: [], error: null },
        ],
      })

      await GET(req())

      for (const b of bookingsBuilders(admin)) {
        expect(b.abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal))
      }
    })
  })

  describe('總時限', () => {
    it('送通知超過總時限 → 503、標明停在送通知、這一輪不標未出席', async () => {
      const admin = setup({ bookings: { data: [booking('b1', 'stu-1', UPCOMING)], error: null } })
      notifyCheckinReminder.mockReturnValue(new Promise<void>(() => {})) // 卡住不回來

      const pending = GET(req())
      await vi.advanceTimersByTimeAsync(25_000)
      const res = await pending
      const body = await res.json()

      expect(res.status).toBe(503)
      expect(body).toMatchObject({ timedOut: true, stage: 'notify', noShowSkipped: true })
      expect(admin.rpc).not.toHaveBeenCalled()
    })

    it('掃預約就超過總時限 → 503、標明停在掃描', async () => {
      setup({
        bookings: () =>
          new Promise((resolve) =>
            setTimeout(() => resolve({ data: null, error: { message: 'AbortError' } }), 25_000),
          ),
      })

      const pending = GET(req())
      await vi.advanceTimersByTimeAsync(25_000)
      const res = await pending
      const body = await res.json()

      expect(res.status).toBe(503)
      expect(body).toMatchObject({ timedOut: true, stage: 'scan' })
      expect(notifyCheckinReminder).not.toHaveBeenCalled()
    })

    it('每句查詢都帶了中止訊號', async () => {
      const bookingsBuilder = pagedBuilder({ data: [], error: null })
      const noShowBuilder = fakeBuilder({ data: 0, error: null })
      createSupabaseAdminClient.mockReturnValue(
        fakeAdmin(
          { bookings: () => bookingsBuilder },
          { mark_no_show_bookings: () => noShowBuilder },
        ),
      )

      await GET(req())

      expect(bookingsBuilder.abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal))
      expect(noShowBuilder.abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal))
    })
  })

  describe('請假申請（第 2 階段）', () => {
    const leaveRows =
      (...ids: string[]) =>
      () =>
        fakeBuilder({
          data: ids.map((id) => ({
            request_id: id,
            request_booking_id: `b-${id}`,
            request_customer_id: 'stu-1',
          })),
          error: null,
        })

    it('自動不同意的通知學員、該提醒的通知教練；回應帶筆數', async () => {
      const admin = setup({
        bookings: { data: [], error: null },
        expire: leaveRows('r1', 'r2'),
        dueReminder: leaveRows('r3'),
      })

      const res = await GET(req())
      const body = await res.json()

      expect(res.status).toBe(200)
      expect(admin.rpc).toHaveBeenCalledWith('expire_leave_requests')
      expect(admin.rpc).toHaveBeenCalledWith('leave_requests_due_reminder')
      expect(notifyLeaveAutoRejected.mock.calls).toEqual([['r1'], ['r2']])
      expect(notifyLeaveReminder.mock.calls).toEqual([['r3']])
      expect(body).toMatchObject({
        leaveAutoRejected: 2,
        leaveAutoRejectFailed: false,
        leaveReminders: 1,
        leaveReminderFailed: false,
        leaveSkipped: false,
      })
    })

    it('自動不同意那句失敗 → 標明失敗、提醒照做、簽到提醒照做、回 200', async () => {
      setup({
        bookings: { data: [booking('b1', 'stu-1', UPCOMING)], error: null },
        expire: () => fakeBuilder({ data: null, error: { message: 'boom' } }),
        dueReminder: leaveRows('r3'),
      })

      const res = await GET(req())
      const body = await res.json()

      expect(res.status).toBe(200)
      expect(notifyCheckinReminder).toHaveBeenCalledTimes(1)
      expect(notifyLeaveAutoRejected).not.toHaveBeenCalled()
      expect(notifyLeaveReminder).toHaveBeenCalledTimes(1)
      expect(body).toMatchObject({
        reminders: 1,
        leaveAutoRejected: 0,
        leaveAutoRejectFailed: true,
        leaveReminders: 1,
        leaveReminderFailed: false,
      })
    })

    it('提醒那句丟例外 → 標明失敗，自動不同意與標未出席照做', async () => {
      setup({
        bookings: { data: [], error: null },
        expire: leaveRows('r1'),
        dueReminder: () =>
          fakeBuilder(() => {
            throw new Error('network down')
          }),
        noShow: () => fakeBuilder({ data: 2, error: null }),
      })

      const body = await (await GET(req())).json()

      expect(notifyLeaveAutoRejected).toHaveBeenCalledTimes(1)
      expect(body).toMatchObject({
        noShowMarked: 2,
        leaveAutoRejected: 1,
        leaveReminders: 0,
        leaveReminderFailed: true,
      })
    })

    it('掃預約失敗（500）→ 請假申請照樣處理', async () => {
      setup({
        bookings: { data: null, error: { message: 'db down' } },
        expire: leaveRows('r1'),
      })

      const res = await GET(req())
      const body = await res.json()

      expect(res.status).toBe(500)
      expect(notifyLeaveAutoRejected).toHaveBeenCalledTimes(1)
      expect(body).toMatchObject({ leaveAutoRejected: 1, leaveSkipped: false })
    })

    it('前面已用完總時限 → 這一輪不處理請假申請，標明略過', async () => {
      const admin = setup({ bookings: { data: [booking('b1', 'stu-1', UPCOMING)], error: null } })
      notifyCheckinReminder.mockReturnValue(new Promise<void>(() => {}))

      const pending = GET(req())
      await vi.advanceTimersByTimeAsync(25_000)
      const res = await pending
      const body = await res.json()

      expect(res.status).toBe(503)
      expect(admin.rpc).not.toHaveBeenCalledWith('expire_leave_requests')
      expect(admin.rpc).not.toHaveBeenCalledWith('leave_requests_due_reminder')
      expect(body).toMatchObject({ timedOut: true, leaveSkipped: true })
    })

    it('請假申請的兩句不帶中止訊號（一回傳資料庫就已改狀態，中途放棄會漏發通知）', async () => {
      const expireBuilder = fakeBuilder({ data: [], error: null })
      const remindBuilder = fakeBuilder({ data: [], error: null })
      setup({
        bookings: { data: [], error: null },
        expire: () => expireBuilder,
        dueReminder: () => remindBuilder,
      })

      await GET(req())

      expect(expireBuilder.abortSignal).not.toHaveBeenCalled()
      expect(remindBuilder.abortSignal).not.toHaveBeenCalled()
    })
  })

  describe('上一輪沒跑完就跳過', () => {
    it('同一台主機上一輪還在跑 → 這一輪直接跳過，不連資料庫；上一輪結束後恢復正常', async () => {
      setup({ bookings: { data: [booking('b1', 'stu-1', UPCOMING)], error: null } })
      notifyCheckinReminder.mockReturnValue(new Promise<void>(() => {}))

      const first = GET(req())
      await vi.advanceTimersByTimeAsync(1_000)
      expect(createSupabaseAdminClient).toHaveBeenCalledTimes(1)

      const second = await GET(req())
      expect(await second.json()).toEqual({ skipped: true, reason: 'previous_run_in_progress' })
      expect(createSupabaseAdminClient).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(25_000)
      expect((await first).status).toBe(503)

      notifyCheckinReminder.mockResolvedValue(undefined)
      const third = await GET(req())
      expect(third.status).toBe(200)
      expect(createSupabaseAdminClient).toHaveBeenCalledTimes(2)
    })

    it('上一輪出錯結束 → 記號有清掉，下一輪照常跑', async () => {
      createSupabaseAdminClient.mockImplementationOnce(() => {
        throw new Error('boom')
      })
      await expect(GET(req())).rejects.toThrow('boom')

      setup({ bookings: { data: [], error: null } })
      expect((await GET(req())).status).toBe(200)
    })
  })
})
