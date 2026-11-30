// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import { fetchSentCheckinKeys, sentKey } from '@/lib/checkin-reminder-dedup'
import { fakeAdmin, fakeBuilder } from './helpers/fake-supabase'

const asAdmin = (a: ReturnType<typeof fakeAdmin>) => a as unknown as SupabaseClient<Database>

const logRow = (userId: string, type: string, relatedId: string, scheduledFor: string) => ({
  user_id: userId,
  type,
  related_id: relatedId,
  scheduled_for: scheduledFor,
})

describe('sentKey', () => {
  it('同一個時間、不同字串格式 → 同一把鑰匙', () => {
    const a = sentKey({
      userId: 'u1',
      type: 'checkin_reminder',
      relatedId: 'b1',
      scheduledFor: '2026-12-02T11:00:00Z',
    })
    const b = sentKey({
      userId: 'u1',
      type: 'checkin_reminder',
      relatedId: 'b1',
      scheduledFor: '2026-12-02T11:00:00+00:00',
    })
    const c = sentKey({
      userId: 'u1',
      type: 'checkin_reminder',
      relatedId: 'b1',
      scheduledFor: '2026-12-02T19:00:00.000+08:00',
    })
    expect(a).toBe(b)
    expect(a).toBe(c)
  })

  it('人、類型、對象、時間任何一個不同 → 不同鑰匙', () => {
    const base = {
      userId: 'u1',
      type: 'checkin_reminder',
      relatedId: 'b1',
      scheduledFor: '2026-12-02T11:00:00Z',
    }
    const k = sentKey(base)
    expect(sentKey({ ...base, userId: 'u2' })).not.toBe(k)
    expect(sentKey({ ...base, type: 'checkin_missing' })).not.toBe(k)
    expect(sentKey({ ...base, relatedId: 'b2' })).not.toBe(k)
    expect(sentKey({ ...base, scheduledFor: '2026-12-02T12:00:00Z' })).not.toBe(k)
  })
})

describe('fetchSentCheckinKeys', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('一句查詢撈完，只查排程會發的兩種類型', async () => {
    const builder = fakeBuilder({
      data: [logRow('u1', 'checkin_reminder', 'b1', '2026-12-02T11:00:00+00:00')],
      error: null,
    })
    const admin = fakeAdmin({ notification_log: () => builder })

    const keys = await fetchSentCheckinKeys(asAdmin(admin), ['b1', 'b2', 'b1'])

    expect(admin.from).toHaveBeenCalledTimes(1)
    expect(builder.in).toHaveBeenCalledWith('type', ['checkin_reminder', 'checkin_missing'])
    expect(builder.in).toHaveBeenCalledWith('related_id', ['b1', 'b2']) // 重複的對象只查一次
    expect(
      keys?.has(
        sentKey({
          userId: 'u1',
          type: 'checkin_reminder',
          relatedId: 'b1',
          scheduledFor: '2026-12-02T11:00:00Z',
        }),
      ),
    ).toBe(true)
    expect(keys?.size).toBe(1)
  })

  it('對象超過 200 個 → 分批查', async () => {
    const admin = fakeAdmin({ notification_log: () => fakeBuilder({ data: [], error: null }) })
    const ids = Array.from({ length: 450 }, (_, i) => `b${i}`)

    const keys = await fetchSentCheckinKeys(asAdmin(admin), ids)

    expect(admin.from).toHaveBeenCalledTimes(3)
    expect(keys?.size).toBe(0)
  })

  it('查詢回錯誤 → 回 null（呼叫端要照常送出）', async () => {
    const admin = fakeAdmin({
      notification_log: () => fakeBuilder({ data: null, error: { message: 'boom' } }),
    })
    expect(await fetchSentCheckinKeys(asAdmin(admin), ['b1'])).toBeNull()
  })

  it('查詢丟例外 → 回 null', async () => {
    const admin = fakeAdmin({
      notification_log: () =>
        fakeBuilder(() => {
          throw new Error('network down')
        }),
    })
    expect(await fetchSentCheckinKeys(asAdmin(admin), ['b1'])).toBeNull()
  })

  it('回來的列數達到上限（可能被截斷）→ 回 null', async () => {
    const rows = Array.from({ length: 1000 }, (_, i) =>
      logRow(`u${i}`, 'checkin_missing', 'b1', '2026-12-02T11:00:00Z'),
    )
    const admin = fakeAdmin({ notification_log: () => fakeBuilder({ data: rows, error: null }) })
    expect(await fetchSentCheckinKeys(asAdmin(admin), ['b1'])).toBeNull()
  })

  it('有帶中止訊號 → 傳給查詢', async () => {
    const builder = fakeBuilder({ data: [], error: null })
    const admin = fakeAdmin({ notification_log: () => builder })
    const signal = AbortSignal.timeout(1_000)

    await fetchSentCheckinKeys(asAdmin(admin), ['b1'], signal)

    expect(builder.abortSignal).toHaveBeenCalledWith(signal)
  })
})
