import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/lib/supabase/types'
import { NOTIFICATION_EVENTS, configurableEventsFor } from '@/lib/notification-events'
import { toPushPrefs } from '@/lib/push-prefs'

/**
 * 推播設定頁（教練端 /settings/notifications、學員端 /account/notifications）共用的讀寫規則。
 * 唯一的設定來源是 notification_preferences 的 channels.web_push 與勿擾時段；
 * 舊開關（*_enabled）與 channels.in_app 不讀不寫。
 * 這個檔不含 'use server'，可以直接寫單元測試與整合測試。
 */

type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number]

/** 使用者可以在設定頁開關的事件鍵 */
export type ConfigurableEventKey = Extract<NotificationEvent, { configurable: true }>['key']

const CONFIGURABLE_KEYS = NOTIFICATION_EVENTS.filter((e) => e.configurable).map((e) => e.key) as [
  ConfigurableEventKey,
  ...ConfigurableEventKey[],
]

const TimeOrNull = z
  .string()
  .regex(/^\d{2}:\d{2}(:\d{2})?$/, '時間格式錯誤 (HH:MM)')
  .nullable()

/** 儲存設定的輸入：webPush 只接受可開關的事件鍵，其他鍵一律拒絕 */
export const NotificationSettingsSchema = z.object({
  webPush: z.partialRecord(z.enum(CONFIGURABLE_KEYS), z.boolean()),
  quietStart: TimeOrNull,
  quietEnd: TimeOrNull,
})

export type NotificationSettingsInput = z.infer<typeof NotificationSettingsSchema>

/** 設定頁的初始值：webPush 只含這個身分會看到的事件（沒存過的預設開） */
export type NotificationSettingsInitial = {
  webPush: Partial<Record<ConfigurableEventKey, boolean>>
  quietStart: string | null
  quietEnd: string | null
}

/** 勿擾時段要嘛兩個都設、要嘛兩個都空 */
export function isQuietHoursPairValid(start: string | null, end: string | null): boolean {
  return (start === null) === (end === null)
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * 把畫面送來的開關合併進資料庫現有的 channels：
 * 保留 in_app 與 channels 其他內容、保留 web_push 裡畫面沒列出的鍵，只覆寫送來的鍵。
 * channels 是 null 或形狀不對時，從空的開始。
 */
export function mergeWebPushIntoChannels(
  existing: unknown,
  webPush: Partial<Record<ConfigurableEventKey, boolean>>,
): Record<string, unknown> {
  const base = isPlainObject(existing) ? existing : {}
  const prevWebPush = isPlainObject(base.web_push) ? base.web_push : {}
  return { ...base, web_push: { ...prevWebPush, ...webPush } }
}

/** 資料庫的一列 → 設定頁初始值；沒有設定列＝全部開、沒有勿擾時段 */
export function toNotificationSettingsInitial(
  row: {
    channels: unknown
    quiet_hours_start: string | null
    quiet_hours_end: string | null
  } | null,
  audience: 'customer' | 'tenant',
): NotificationSettingsInitial {
  const prefs = toPushPrefs(row)
  const webPush: Partial<Record<ConfigurableEventKey, boolean>> = {}
  for (const e of configurableEventsFor(audience)) {
    const key = e.key as ConfigurableEventKey
    webPush[key] = prefs?.webPush[key] ?? true
  }
  return {
    webPush,
    quietStart: prefs?.quietStart ?? null,
    quietEnd: prefs?.quietEnd ?? null,
  }
}

type Client = SupabaseClient<Database>

/**
 * 讀取某位使用者的設定頁初始值。讀取失敗直接丟錯（交給錯誤頁），
 * 不可用「全部開」頂替——否則使用者一按儲存就會把真正的設定蓋掉。
 */
export async function loadNotificationSettings(
  supabase: Client,
  userId: string,
  audience: 'customer' | 'tenant',
): Promise<NotificationSettingsInitial> {
  const { data, error } = await supabase
    .from('notification_preferences')
    .select('channels, quiet_hours_start, quiet_hours_end')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw new Error(`[notification-settings] 讀取推播設定失敗：${error.message}`)
  return toNotificationSettingsInitial(data, audience)
}

export type SaveNotificationSettingsResult =
  | { ok: true }
  | { ok: false; step: 'read' | 'write'; message: string }

/**
 * 儲存推播設定：先讀現有 channels、合併送來的 web_push 鍵，再寫回 channels 與勿擾時段。
 * 不寫舊開關。輸入請先經 NotificationSettingsSchema 與 isQuietHoursPairValid 檢查。
 */
export async function saveNotificationSettings(
  supabase: Client,
  userId: string,
  input: NotificationSettingsInput,
): Promise<SaveNotificationSettingsResult> {
  const { data: existing, error: readError } = await supabase
    .from('notification_preferences')
    .select('channels')
    .eq('user_id', userId)
    .maybeSingle()
  if (readError) return { ok: false, step: 'read', message: readError.message }

  const channels = mergeWebPushIntoChannels(existing?.channels ?? null, input.webPush)
  const { error: writeError } = await supabase.from('notification_preferences').upsert(
    {
      user_id: userId,
      channels: channels as Json,
      quiet_hours_start: input.quietStart,
      quiet_hours_end: input.quietEnd,
    },
    { onConflict: 'user_id' },
  )
  if (writeError) return { ok: false, step: 'write', message: writeError.message }
  return { ok: true }
}
