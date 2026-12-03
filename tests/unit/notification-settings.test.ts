import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import {
  NotificationSettingsSchema,
  isQuietHoursPairValid,
  loadNotificationSettings,
  mergeWebPushIntoChannels,
  saveNotificationSettings,
  toNotificationSettingsInitial,
} from '@/lib/notification-settings'

describe('NotificationSettingsSchema', () => {
  it('接受可開關的事件鍵與 HH:MM／HH:MM:SS 時間', () => {
    const r = NotificationSettingsSchema.safeParse({
      webPush: { booking_created: false, package_approved: true, weekly_summary: false },
      quietStart: '22:00',
      quietEnd: '07:00:00',
    })
    expect(r.success).toBe(true)
  })

  it('接受空的 webPush 與兩個空的時間', () => {
    expect(
      NotificationSettingsSchema.safeParse({ webPush: {}, quietStart: null, quietEnd: null })
        .success,
    ).toBe(true)
  })

  it.each([
    ['不可關的事件', 'checkin_reminder'],
    ['已移除的課前提醒', 'pre_event'],
    ['已移除的每日提醒', 'daily_reminder'],
    ['亂打的鍵', 'whatever'],
  ])('拒絕%s的鍵', (_label, key) => {
    const r = NotificationSettingsSchema.safeParse({
      webPush: { [key]: false },
      quietStart: null,
      quietEnd: null,
    })
    expect(r.success).toBe(false)
  })

  it('拒絕不是開／關的值', () => {
    const r = NotificationSettingsSchema.safeParse({
      webPush: { booking_created: 'no' },
      quietStart: null,
      quietEnd: null,
    })
    expect(r.success).toBe(false)
  })

  it('拒絕格式不對的時間', () => {
    const r = NotificationSettingsSchema.safeParse({
      webPush: {},
      quietStart: '9:00',
      quietEnd: '07:00',
    })
    expect(r.success).toBe(false)
  })
})

describe('isQuietHoursPairValid', () => {
  it('兩個都設或兩個都空才算對', () => {
    expect(isQuietHoursPairValid('22:00', '07:00')).toBe(true)
    expect(isQuietHoursPairValid(null, null)).toBe(true)
    expect(isQuietHoursPairValid('22:00', null)).toBe(false)
    expect(isQuietHoursPairValid(null, '07:00')).toBe(false)
  })
})

describe('mergeWebPushIntoChannels', () => {
  it('保留 in_app 與畫面沒列出的 web_push 鍵，只覆寫送來的鍵', () => {
    const existing = {
      web_push: { booking_created: true, pre_event: false, package_approved: false },
      in_app: { booking_created: false },
    }
    expect(mergeWebPushIntoChannels(existing, { booking_created: false })).toEqual({
      web_push: { booking_created: false, pre_event: false, package_approved: false },
      in_app: { booking_created: false },
    })
  })

  it('保留 channels 其他頂層內容', () => {
    expect(mergeWebPushIntoChannels({ email: { x: true } }, { weekly_summary: false })).toEqual({
      email: { x: true },
      web_push: { weekly_summary: false },
    })
  })

  it('不改動傳入的物件', () => {
    const existing = { web_push: { booking_created: true } }
    mergeWebPushIntoChannels(existing, { booking_created: false })
    expect(existing).toEqual({ web_push: { booking_created: true } })
  })

  it.each([
    ['null', null],
    ['陣列', []],
    ['字串', 'oops'],
  ])('channels 是 %s → 從空的開始', (_label, existing) => {
    expect(mergeWebPushIntoChannels(existing, { booking_cancelled: false })).toEqual({
      web_push: { booking_cancelled: false },
    })
  })

  it('web_push 形狀不對 → 換成送來的鍵，其他內容保留', () => {
    expect(
      mergeWebPushIntoChannels({ web_push: 'bad', in_app: {} }, { booking_cancelled: true }),
    ).toEqual({ web_push: { booking_cancelled: true }, in_app: {} })
  })
})

describe('toNotificationSettingsInitial', () => {
  it('沒有設定列 → 這個身分的事件全開、沒有勿擾時段', () => {
    expect(toNotificationSettingsInitial(null, 'customer')).toEqual({
      webPush: {
        booking_confirmed: true,
        booking_cancelled: true,
        booking_rescheduled: true,
        // 請假功能隨第 2 階段上線，兩端都有這一列（包 6，司令決定 D-9）
        leave_request: true,
        package_approved: true,
        weekly_summary: true,
      },
      quietStart: null,
      quietEnd: null,
    })
  })

  it('只帶這個身分看得到的事件；存過的值照用，沒存過的預設開', () => {
    const init = toNotificationSettingsInitial(
      {
        channels: {
          web_push: { booking_created: false, package_approved: false, pre_event: false },
          in_app: { booking_created: false },
        },
        quiet_hours_start: '22:00:00',
        quiet_hours_end: '07:00:00',
      },
      'tenant',
    )
    expect(init).toEqual({
      webPush: {
        booking_created: false,
        booking_confirmed: true,
        booking_cancelled: true,
        booking_rescheduled: true,
        leave_request: true,
        package_request: true,
        weekly_summary: true,
      },
      quietStart: '22:00:00',
      quietEnd: '07:00:00',
    })
  })

  it('不看 in_app：in_app 關掉的事件，畫面上仍是開', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const init = toNotificationSettingsInitial(
      {
        channels: { in_app: { booking_cancelled: false } },
        quiet_hours_start: null,
        quiet_hours_end: null,
      },
      'customer',
    )
    expect(init.webPush.booking_cancelled).toBe(true)
    vi.restoreAllMocks()
  })
})

/** 假的 Supabase client：記下 upsert 收到的內容，讀寫結果可指定 */
function fakeClient(o: {
  read?: { data: unknown; error: { message: string } | null }
  write?: { error: { message: string } | null }
}) {
  const upsert = vi.fn(async () => o.write ?? { error: null })
  const maybeSingle = vi.fn(async () => o.read ?? { data: null, error: null })
  const eq = vi.fn(() => ({ maybeSingle }))
  const select = vi.fn(() => ({ eq }))
  const from = vi.fn(() => ({ select, upsert }))
  return { client: { from } as unknown as SupabaseClient<Database>, upsert, select, eq }
}

describe('saveNotificationSettings', () => {
  const input = {
    webPush: { booking_cancelled: false },
    quietStart: '22:00',
    quietEnd: '07:00',
  } as const

  it('先讀現有 channels 再合併寫回；不寫舊開關', async () => {
    const { client, upsert, eq } = fakeClient({
      read: {
        data: { channels: { web_push: { weekly_summary: false }, in_app: { x: true } } },
        error: null,
      },
    })
    const r = await saveNotificationSettings(client, 'u1', { ...input })
    expect(r).toEqual({ ok: true })
    expect(eq).toHaveBeenCalledWith('user_id', 'u1')
    expect(upsert).toHaveBeenCalledWith(
      {
        user_id: 'u1',
        channels: {
          web_push: { weekly_summary: false, booking_cancelled: false },
          in_app: { x: true },
        },
        quiet_hours_start: '22:00',
        quiet_hours_end: '07:00',
      },
      { onConflict: 'user_id' },
    )
    const row = (upsert.mock.calls[0] as unknown[])[0] as Record<string, unknown>
    for (const legacy of [
      'weekly_summary_enabled',
      'booking_status_changes_enabled',
      'daily_reminder_enabled',
      'pre_event_enabled',
    ]) {
      expect(row).not.toHaveProperty(legacy)
    }
  })

  it('還沒有設定列 → 只寫送來的鍵', async () => {
    const { client, upsert } = fakeClient({ read: { data: null, error: null } })
    await saveNotificationSettings(client, 'u1', { ...input })
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ channels: { web_push: { booking_cancelled: false } } }),
      { onConflict: 'user_id' },
    )
  })

  it('讀取失敗 → 回失敗，不寫入', async () => {
    const { client, upsert } = fakeClient({ read: { data: null, error: { message: 'boom' } } })
    const r = await saveNotificationSettings(client, 'u1', { ...input })
    expect(r).toEqual({ ok: false, step: 'read', message: 'boom' })
    expect(upsert).not.toHaveBeenCalled()
  })

  it('寫入失敗 → 回失敗', async () => {
    const { client } = fakeClient({ write: { error: { message: 'denied' } } })
    const r = await saveNotificationSettings(client, 'u1', { ...input })
    expect(r).toEqual({ ok: false, step: 'write', message: 'denied' })
  })
})

describe('loadNotificationSettings', () => {
  it('讀取失敗 → 丟錯，不用「全部開」頂替', async () => {
    const { client } = fakeClient({ read: { data: null, error: { message: 'boom' } } })
    await expect(loadNotificationSettings(client, 'u1', 'tenant')).rejects.toThrow('boom')
  })

  it('讀到的列 → 轉成這個身分的初始值', async () => {
    const { client } = fakeClient({
      read: {
        data: {
          channels: { web_push: { package_approved: false } },
          quiet_hours_start: null,
          quiet_hours_end: null,
        },
        error: null,
      },
    })
    const init = await loadNotificationSettings(client, 'u1', 'customer')
    expect(init.webPush.package_approved).toBe(false)
    expect(init.webPush.booking_cancelled).toBe(true)
  })
})
