// @vitest-environment node
// 推播設定（教練端 /settings/notifications、學員端 /account/notifications 共用）：
// 透過 src/lib/notification-settings.ts 的讀寫函式，以登入者身分（受 RLS 約束）存取 notification_preferences。
//
// 前置條件：
//   - 會寫入資料庫：與其他整合測試、e2e 不可同時跑（共用同一個資料庫）。
//   - 不會被 `npm test` 執行（tests/integration/** 已排除），只用 `npm run test:integration` 跑。
//   - 不需要先執行 20261201100000_notification_prefs_unify.sql（本檔不依賴轉換結果）。
//
// 測試資料：setupBfv2 建立的獨立租戶與帳號；設定列隨使用者刪除一併刪掉（user_id 有 on delete cascade）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadNotificationSettings, saveNotificationSettings } from '@/lib/notification-settings'
import { admin, setupBfv2, teardownBfv2, type Bfv2Ctx } from './helpers/bfv2-fixture'

let ctx: Bfv2Ctx

beforeAll(async () => {
  ctx = await setupBfv2('notifprefs', ['owner', 'customer', 'otherCustomer'])
}, 120_000)

afterAll(async () => {
  await teardownBfv2(ctx)
}, 120_000)

/** 用 service role 直接讀某人的設定列（驗證實際寫進去的內容） */
async function readRow(userId: string) {
  const { data, error } = await admin
    .from('notification_preferences')
    .select(
      'channels, quiet_hours_start, quiet_hours_end, weekly_summary_enabled, booking_status_changes_enabled',
    )
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw new Error(`notification_preferences: ${error.message}`)
  return data
}

describe('推播設定：自己存、自己讀', () => {
  it('還沒有設定列 → 存進去後讀得回來（勿擾時段一起）', async () => {
    const { customer } = ctx
    expect(await readRow(customer.userId)).toBeNull()

    const r = await saveNotificationSettings(customer.client, customer.userId, {
      webPush: { booking_cancelled: false, weekly_summary: false },
      quietStart: '22:00',
      quietEnd: '07:00',
    })
    expect(r).toEqual({ ok: true })

    const init = await loadNotificationSettings(customer.client, customer.userId, 'customer')
    expect(init.webPush).toEqual({
      booking_confirmed: true,
      booking_cancelled: false,
      booking_rescheduled: true,
      package_approved: true,
      // 2026-12-03 包 6：「請假申請」從 NOT_YET_LAUNCHED 拿掉，學員端設定也有這一列
      leave_request: true,
      weekly_summary: false,
    })
    expect(init.quietStart?.slice(0, 5)).toBe('22:00')
    expect(init.quietEnd?.slice(0, 5)).toBe('07:00')
  })

  it('關掉勿擾時段 → 兩個時間都清空', async () => {
    const { customer } = ctx
    const r = await saveNotificationSettings(customer.client, customer.userId, {
      webPush: {},
      quietStart: null,
      quietEnd: null,
    })
    expect(r).toEqual({ ok: true })
    const row = await readRow(customer.userId)
    expect(row?.quiet_hours_start).toBeNull()
    expect(row?.quiet_hours_end).toBeNull()
  })

  it('既有的 in_app、畫面沒列出的 web_push 鍵、舊開關都不被動到', async () => {
    const { otherCustomer } = ctx
    const { error } = await admin.from('notification_preferences').insert({
      user_id: otherCustomer.userId,
      channels: {
        web_push: { pre_event: false, booking_cancelled: true },
        in_app: { booking_cancelled: false },
      },
      weekly_summary_enabled: false,
      booking_status_changes_enabled: false,
    })
    if (error) throw new Error(`seed: ${error.message}`)

    const r = await saveNotificationSettings(otherCustomer.client, otherCustomer.userId, {
      webPush: { booking_cancelled: false },
      quietStart: null,
      quietEnd: null,
    })
    expect(r).toEqual({ ok: true })

    const row = await readRow(otherCustomer.userId)
    expect(row?.channels).toEqual({
      web_push: { pre_event: false, booking_cancelled: false },
      in_app: { booking_cancelled: false },
    })
    expect(row?.weekly_summary_enabled).toBe(false)
    expect(row?.booking_status_changes_enabled).toBe(false)
  })
})

describe('推播設定：讀不到、改不到別人的', () => {
  it('讀別人的設定 → 讀不到（當作沒有設定列，不是別人的值）', async () => {
    const { data, error } = await ctx.otherCustomer.client
      .from('notification_preferences')
      .select('channels')
      .eq('user_id', ctx.customer.userId)
      .maybeSingle()
    expect(error).toBeNull()
    expect(data).toBeNull()
  })

  it('用別人的 user_id 存 → 失敗，別人的設定不變', async () => {
    const before = await readRow(ctx.customer.userId)
    const r = await saveNotificationSettings(ctx.otherCustomer.client, ctx.customer.userId, {
      webPush: { booking_confirmed: false },
      quietStart: '01:00',
      quietEnd: '02:00',
    })
    expect(r.ok).toBe(false)
    expect(await readRow(ctx.customer.userId)).toEqual(before)
  })
})

describe('推播設定：教練端與學員端是同一列同一組', () => {
  it('從教練端存的鍵與從學員端存的鍵合在同一列，兩端讀到同一組值', async () => {
    const { owner } = ctx
    // 教練端畫面送出（含只有教練會看到的「新預約」）
    expect(
      await saveNotificationSettings(owner.client, owner.userId, {
        webPush: { booking_created: false, booking_cancelled: true },
        quietStart: '23:00',
        quietEnd: '06:00',
      }),
    ).toEqual({ ok: true })
    // 同一人從學員端畫面送出（沒有「新預約」這一列）
    expect(
      await saveNotificationSettings(owner.client, owner.userId, {
        webPush: { booking_cancelled: false },
        quietStart: '23:00',
        quietEnd: '06:00',
      }),
    ).toEqual({ ok: true })

    const row = await readRow(owner.userId)
    const webPush = (row?.channels as { web_push: Record<string, boolean> }).web_push
    expect(webPush.booking_created).toBe(false) // 學員端存檔沒有洗掉教練端的鍵
    expect(webPush.booking_cancelled).toBe(false)

    const asTenant = await loadNotificationSettings(owner.client, owner.userId, 'tenant')
    const asCustomer = await loadNotificationSettings(owner.client, owner.userId, 'customer')
    expect(asTenant.webPush.booking_cancelled).toBe(false)
    expect(asCustomer.webPush.booking_cancelled).toBe(false)
    expect(asTenant.webPush.booking_created).toBe(false)
    expect(asTenant.quietStart).toBe(asCustomer.quietStart)
    expect(asTenant.quietEnd).toBe(asCustomer.quietEnd)
  })
})
