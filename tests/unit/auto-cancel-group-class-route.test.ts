// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAdmin, fakeBuilder, type FakeBuilder } from './helpers/fake-supabase'

/**
 * 團體課人數不足自動取消的排程路由（預約流程 v2 第 2 階段起）：
 *   - 挑時段與取消都由資料庫函式 auto_cancel_unformed_slots() 做完，路由只依回傳的名單發通知
 *   - 函式失敗 → 500 並記錄；不發任何通知
 *   - 已經取消的一定通知（函式那句與通知都不套時限）
 *   - 同一台主機上一輪還在跑就跳過
 * 第 1 階段「路由自己數人數」的案例（數不出人數不可當 0 人、時限到了不數下一個時段）已不適用：
 * 路由不再數人數，人數判斷在資料庫函式裡（以成班時間為準）。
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

const affectedRow = (slotId: string, customerId: string) => ({
  slot_id: slotId,
  affected_customer_id: customerId,
  affected_member_user_id: 'coach-1',
  service_name: '團體課',
  slot_start_at: IN_2H,
})

function setup(cancel: () => FakeBuilder) {
  const admin = fakeAdmin({}, { auto_cancel_unformed_slots: cancel })
  createSupabaseAdminClient.mockReturnValue(admin)
  return admin
}

const rows = (data: unknown[]) => () => fakeBuilder({ data, error: null })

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

  it('呼叫 auto_cancel_unformed_slots，依回傳的每一列通知學員與教練', async () => {
    const admin = setup(
      rows([affectedRow('s1', 'stu-1'), affectedRow('s1', 'stu-2'), affectedRow('s2', 'stu-3')]),
    )

    const res = await GET(req())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(admin.rpc).toHaveBeenCalledTimes(1)
    expect(admin.rpc).toHaveBeenCalledWith('auto_cancel_unformed_slots')
    expect(notifyGroupAutoCancel).toHaveBeenCalledTimes(3)
    expect(notifyGroupAutoCancel).toHaveBeenCalledWith('stu-1', 'coach-1', '團體課', IN_2H)
    expect(notifyGroupAutoCancel).toHaveBeenCalledWith('stu-3', 'coach-1', '團體課', IN_2H)
    expect(body).toMatchObject({ cancelledSlots: 2, affectedBookings: 3, overBudget: false })
  })

  it('時段沒有綁定帳號的教練（教練 id 為空）→ 學員照常通知', async () => {
    setup(rows([{ ...affectedRow('s1', 'stu-1'), affected_member_user_id: null }]))

    const res = await GET(req())

    expect(res.status).toBe(200)
    expect(notifyGroupAutoCancel).toHaveBeenCalledWith('stu-1', null, '團體課', IN_2H)
  })

  it('密鑰不對 → 401，不呼叫資料庫函式', async () => {
    const admin = setup(rows([]))
    const res = await GET(
      new Request('http://localhost/api/cron/auto-cancel-group-class', {
        headers: { authorization: 'Bearer wrong' },
      }),
    )
    expect(res.status).toBe(401)
    expect(admin.rpc).not.toHaveBeenCalled()
  })

  it('路由不再自己掃時段、數人數（不查任何資料表）', async () => {
    const admin = setup(rows([]))

    const body = await (await GET(req())).json()

    expect(admin.from).not.toHaveBeenCalled()
    expect(notifyGroupAutoCancel).not.toHaveBeenCalled()
    expect(body).toMatchObject({ cancelledSlots: 0, affectedBookings: 0 })
  })

  it('函式回錯誤 → 500、記錄、不發通知', async () => {
    setup(() => fakeBuilder({ data: null, error: { message: 'SETTING_MISSING' } }))

    const res = await GET(req())

    expect(res.status).toBe(500)
    expect(notifyGroupAutoCancel).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('auto_cancel_unformed_slots'),
      'SETTING_MISSING',
    )
  })

  it('取消的那一句不帶時限（中途放棄會拿不到要通知的名單）', async () => {
    const cancelBuilder = fakeBuilder({ data: [affectedRow('s1', 'stu-1')], error: null })
    setup(() => cancelBuilder)

    await GET(req())

    expect(cancelBuilder.abortSignal).not.toHaveBeenCalled()
  })

  it('取消跑超過總時限 → 已經取消的照樣全部通知；回應標明超過時限', async () => {
    setup(() =>
      fakeBuilder(
        () =>
          new Promise((resolve) =>
            setTimeout(
              () =>
                resolve({
                  data: [affectedRow('s1', 'stu-1'), affectedRow('s1', 'stu-2')],
                  error: null,
                }),
              55_000,
            ),
          ),
      ),
    )

    const pending = GET(req())
    await vi.advanceTimersByTimeAsync(55_000)
    const res = await pending
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(notifyGroupAutoCancel).toHaveBeenCalledTimes(2)
    expect(body).toMatchObject({ affectedBookings: 2, overBudget: true })
  })

  it('通知很慢也等它送完（不套時限）', async () => {
    setup(rows([affectedRow('s1', 'stu-1')]))
    notifyGroupAutoCancel.mockReturnValue(
      new Promise<void>((resolve) => setTimeout(resolve, 70_000)),
    )

    let settled = false
    const pending = GET(req()).then((r) => {
      settled = true
      return r
    })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(10_000)
    expect((await pending).status).toBe(200)
  })

  it('同一台主機上一輪還在跑 → 這一輪直接跳過；上一輪結束後恢復正常', async () => {
    setup(
      () =>
        fakeBuilder(
          () =>
            new Promise((resolve) => setTimeout(() => resolve({ data: [], error: null }), 10_000)),
        ) as FakeBuilder,
    )

    const first = GET(req())
    await vi.advanceTimersByTimeAsync(1_000)

    const second = await GET(req())
    expect(await second.json()).toEqual({ skipped: true, reason: 'previous_run_in_progress' })
    expect(createSupabaseAdminClient).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(10_000)
    expect((await first).status).toBe(200)

    setup(rows([]))
    expect((await GET(req())).status).toBe(200)
  })

  it('上一輪出錯結束 → 記號有清掉，下一輪照常跑', async () => {
    createSupabaseAdminClient.mockImplementationOnce(() => {
      throw new Error('boom')
    })
    await expect(GET(req())).rejects.toThrow('boom')

    setup(rows([]))
    expect((await GET(req())).status).toBe(200)
  })
})
