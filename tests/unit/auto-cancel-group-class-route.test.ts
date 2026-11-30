// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAdmin, fakeBuilder, type FakeBuilder } from './helpers/fake-supabase'

/**
 * 團體課人數不足自動取消的排程路由：
 *   - 數不出人數時不可以當成 0 人把課取消
 *   - 總時限：到了就不再開始下一個時段；已經取消的一定通知
 *   - 同一台主機上一輪還在跑就跳過
 */
const { createSupabaseAdminClient, notifyGroupAutoCancel } = vi.hoisted(() => ({
  createSupabaseAdminClient: vi.fn(),
  notifyGroupAutoCancel: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseAdminClient: () => createSupabaseAdminClient(),
  createSupabaseServerClient: vi.fn(),
}))
vi.mock('@/lib/notify-booking', () => ({ notifyGroupAutoCancel }))

import { GET } from '@/app/api/cron/auto-cancel-group-class/route'

const NOW = new Date('2026-12-02T10:00:00Z')
const IN_2H = '2026-12-02T12:00:00Z'
const IN_40H = '2026-12-04T02:00:00Z'

function slot(id: string, startAt: string, minAttendance = 3, deadlineHours = 24) {
  return {
    id,
    service_id: 'svc-1',
    start_at: startAt,
    status: 'pending',
    services: { min_attendance: minAttendance, cancel_deadline_hours: deadlineHours },
  }
}

const affectedRow = (customerId: string) => ({
  affected_customer_id: customerId,
  affected_member_user_id: 'coach-1',
  service_name: '團體課',
  slot_start_at: IN_2H,
})

function setup(slots: unknown, counts: Array<() => FakeBuilder>, cancel?: () => FakeBuilder) {
  let i = 0
  const admin = fakeAdmin(
    {
      availability_slots: () => fakeBuilder(slots),
      bookings: () => {
        const make = counts[i++]
        if (!make) throw new Error('測試沒有準備這麼多次數人數')
        return make()
      },
    },
    {
      auto_cancel_group_slot:
        cancel ?? (() => fakeBuilder({ data: [affectedRow('stu-1')], error: null })),
    },
  )
  createSupabaseAdminClient.mockReturnValue(admin)
  return admin
}

const count =
  (n: number | null, error: { message: string } | null = null) =>
  () =>
    fakeBuilder({ count: n, error })

const req = () =>
  new Request('http://localhost/api/cron/auto-cancel-group-class', {
    headers: { authorization: 'Bearer s3cret' },
  })

describe('團體課自動取消排程路由', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    vi.stubEnv('CRON_SECRET', 's3cret')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    createSupabaseAdminClient.mockReset()
    notifyGroupAutoCancel.mockReset()
    notifyGroupAutoCancel.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('過了取消期限、人數不足 → 取消並通知', async () => {
    const admin = setup({ data: [slot('s1', IN_2H)], error: null }, [count(2)])

    const res = await GET(req())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(admin.rpc).toHaveBeenCalledWith('auto_cancel_group_slot', { p_slot_id: 's1' })
    expect(notifyGroupAutoCancel).toHaveBeenCalledWith('stu-1', 'coach-1', '團體課', IN_2H)
    expect(body).toMatchObject({ evaluated: 1, cancelled: 1, countFailed: 0, timedOut: false })
  })

  it('人數足夠 → 不取消', async () => {
    const admin = setup({ data: [slot('s1', IN_2H)], error: null }, [count(3)])

    const body = await (await GET(req())).json()

    expect(admin.rpc).not.toHaveBeenCalled()
    expect(body).toMatchObject({ cancelled: 0 })
  })

  it('還沒到取消期限、一對一 → 連人數都不數', async () => {
    const admin = setup(
      { data: [slot('s1', IN_40H, 3, 24), slot('s2', IN_2H, 1, 24)], error: null },
      [],
    )

    const body = await (await GET(req())).json()

    expect(admin.from).toHaveBeenCalledTimes(1) // 只有掃時段那一句
    expect(admin.rpc).not.toHaveBeenCalled()
    expect(body).toMatchObject({ evaluated: 1, cancelled: 0 })
  })

  it('數人數的查詢回錯誤 → 不取消這堂課，下一個時段照常處理', async () => {
    const admin = setup({ data: [slot('s1', IN_2H), slot('s2', IN_2H)], error: null }, [
      count(null, { message: 'timeout' }),
      count(1),
    ])

    const body = await (await GET(req())).json()

    expect(admin.rpc).toHaveBeenCalledTimes(1)
    expect(admin.rpc).toHaveBeenCalledWith('auto_cancel_group_slot', { p_slot_id: 's2' })
    expect(body).toMatchObject({ cancelled: 1, countFailed: 1 })
  })

  it('數人數沒有回數字（也沒有錯誤）→ 一樣不取消', async () => {
    const admin = setup({ data: [slot('s1', IN_2H)], error: null }, [count(null)])

    const body = await (await GET(req())).json()

    expect(admin.rpc).not.toHaveBeenCalled()
    expect(body).toMatchObject({ cancelled: 0, countFailed: 1 })
  })

  it('掃時段失敗 → 500', async () => {
    setup({ data: null, error: { message: 'db down' } }, [])
    expect((await GET(req())).status).toBe(500)
  })

  it('超過總時限 → 不再開始下一個時段；已經取消的那堂照樣通知；回 503', async () => {
    const slowCount = () =>
      fakeBuilder(
        () =>
          new Promise((resolve) => setTimeout(() => resolve({ count: 1, error: null }), 50_000)),
      )
    const admin = setup({ data: [slot('s1', IN_2H), slot('s2', IN_2H)], error: null }, [slowCount])

    const pending = GET(req())
    await vi.advanceTimersByTimeAsync(50_000)
    const res = await pending
    const body = await res.json()

    expect(res.status).toBe(503)
    expect(admin.rpc).toHaveBeenCalledTimes(1) // s1 已數完、人數不足 → 取消
    expect(notifyGroupAutoCancel).toHaveBeenCalledTimes(1)
    expect(body).toMatchObject({ cancelled: 1, timedOut: true })
    // s2 沒有被數人數：bookings 只查過一次
    expect(admin.from.mock.calls.filter(([t]) => t === 'bookings')).toHaveLength(1)
  })

  it('取消課的那一句不帶時限（中途放棄會拿不到要通知的名單）', async () => {
    const cancelBuilder = fakeBuilder({ data: [affectedRow('stu-1')], error: null })
    setup({ data: [slot('s1', IN_2H)], error: null }, [count(0)], () => cancelBuilder)

    await GET(req())

    expect(cancelBuilder.abortSignal).not.toHaveBeenCalled()
  })

  it('同一台主機上一輪還在跑 → 這一輪直接跳過；上一輪結束後恢復正常', async () => {
    const slowCount = () =>
      fakeBuilder(
        () =>
          new Promise((resolve) => setTimeout(() => resolve({ count: 5, error: null }), 10_000)),
      )
    setup({ data: [slot('s1', IN_2H)], error: null }, [slowCount])

    const first = GET(req())
    await vi.advanceTimersByTimeAsync(1_000)

    const second = await GET(req())
    expect(await second.json()).toEqual({ skipped: true, reason: 'previous_run_in_progress' })
    expect(createSupabaseAdminClient).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(10_000)
    expect((await first).status).toBe(200)

    setup({ data: [], error: null }, [])
    expect((await GET(req())).status).toBe(200)
  })
})
