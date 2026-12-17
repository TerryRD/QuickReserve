import { NOTIFICATION_EVENTS, type NotificationEventKey } from '@/lib/notification-events'
import { taipeiParts } from '@/lib/taipei-time'

/**
 * 推播要不要送到裝置的判斷（純函式，不碰資料庫）。
 * 設定來源只有 notification_preferences 的 channels.web_push 與勿擾時段；
 * 四個舊開關（*_enabled）已停用，這裡不讀。
 */
export type PushPrefs = {
  webPush: Partial<Record<NotificationEventKey, boolean>>
  /** 'HH:MM' 或資料庫回傳的 'HH:MM:SS' */
  quietStart: string | null
  quietEnd: string | null
}

export type PushDecision = { push: true } | { push: false; why: 'event_off' | 'quiet_hours' }

const EVENT_KEYS = new Set<string>(NOTIFICATION_EVENTS.map((e) => e.key))

/** 'HH:MM' 或 'HH:MM:SS' → 當天第幾分鐘；格式不對回 null */
function toMinutes(time: string): number | null {
  const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(time)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return null
  return h * 60 + min
}

/**
 * 現在（台北時間）是否在勿擾時段內。
 * 開始含、結束不含；結束早於開始表示跨午夜；只設一邊（或格式不對）視為沒設。
 */
export function inQuietHours(start: string | null, end: string | null, now: Date): boolean {
  if (!start || !end) return false
  const s = toMinutes(start)
  const e = toMinutes(end)
  if (s === null || e === null) return false
  const p = taipeiParts(now)
  const cur = p.hour * 60 + p.minute
  if (s <= e) return cur >= s && cur < e
  // 跨午夜：例 22:00～07:00
  return cur >= s || cur < e
}

/**
 * 依序判斷：
 * 1. 不可關的事件 → 只看勿擾時段
 * 2. 勾選表裡這個事件是關的 → 不推播（沒有這個鍵、或 prefs 為 null 視為開）
 * 3. 現在在勿擾時段內 → 不推播
 * 4. 其餘推播
 * prefs 為 null（使用者沒存過設定）＝全部開、沒有勿擾時段。
 */
export function decidePush(
  prefs: PushPrefs | null,
  event: NotificationEventKey,
  now: Date,
): PushDecision {
  if (!prefs) return { push: true }
  const configurable = NOTIFICATION_EVENTS.some((e) => e.key === event && e.configurable)
  if (configurable && prefs.webPush[event] === false) return { push: false, why: 'event_off' }
  if (inQuietHours(prefs.quietStart, prefs.quietEnd, now)) {
    return { push: false, why: 'quiet_hours' }
  }
  return { push: true }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * 把資料庫的一列轉成 PushPrefs；沒有設定列回 null。
 * channels 形狀不對時當作全開並記錄錯誤（勿擾時段照用）。
 * 清單以外的鍵（例如已移除的 pre_event、daily_reminder）直接忽略。
 */
export function toPushPrefs(
  row: {
    channels: unknown
    quiet_hours_start: string | null
    quiet_hours_end: string | null
  } | null,
): PushPrefs | null {
  if (!row) return null
  const webPush: Partial<Record<NotificationEventKey, boolean>> = {}
  const raw = isPlainObject(row.channels) ? row.channels.web_push : undefined
  if (!isPlainObject(raw)) {
    console.error('[push-prefs] 推播設定的格式不對，當作全部開啟', row.channels)
  } else {
    let malformed = false
    for (const [key, value] of Object.entries(raw)) {
      if (!EVENT_KEYS.has(key)) continue
      if (typeof value !== 'boolean') {
        malformed = true
        continue
      }
      webPush[key as NotificationEventKey] = value
    }
    if (malformed) {
      console.error('[push-prefs] 推播設定有不是開／關的值，該項當作開啟', raw)
    }
  }
  return {
    webPush,
    quietStart: row.quiet_hours_start,
    quietEnd: row.quiet_hours_end,
  }
}
