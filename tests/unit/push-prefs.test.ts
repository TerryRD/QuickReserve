import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decidePush, inQuietHours, toPushPrefs, type PushPrefs } from '@/lib/push-prefs'

/** 台北時間 → Date（台北為 UTC+8，無日光節約） */
const taipei = (local: string) => new Date(`${local}+08:00`)

const NOON = taipei('2026-12-01T12:00:00')

function prefs(overrides: Partial<PushPrefs> = {}): PushPrefs {
  return { webPush: {}, quietStart: null, quietEnd: null, ...overrides }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('decidePush', () => {
  it('勾選表把這個事件關掉 → 不推播', () => {
    expect(
      decidePush(prefs({ webPush: { booking_cancelled: false } }), 'booking_cancelled', NOON),
    ).toEqual({ push: false, why: 'event_off' })
  })

  it('勾選表開著 → 推播', () => {
    expect(
      decidePush(prefs({ webPush: { booking_cancelled: true } }), 'booking_cancelled', NOON),
    ).toEqual({ push: true })
  })

  it('沒有設定（prefs 為 null）→ 推播', () => {
    expect(decidePush(null, 'weekly_summary', NOON)).toEqual({ push: true })
  })

  it('勾選表裡沒有這個事件 → 視為開，推播', () => {
    expect(
      decidePush(prefs({ webPush: { booking_created: false } }), 'booking_rescheduled', NOON),
    ).toEqual({ push: true })
  })

  it('不可關的事件（簽到三種）即使被寫成關也照推', () => {
    const p = prefs({
      webPush: { checkin_reminder: false, checkin_missing: false, checkin_done: false },
    })
    expect(decidePush(p, 'checkin_reminder', NOON)).toEqual({ push: true })
    expect(decidePush(p, 'checkin_missing', NOON)).toEqual({ push: true })
    expect(decidePush(p, 'checkin_done', NOON)).toEqual({ push: true })
  })

  it('勿擾時段內 → 不推播', () => {
    const p = prefs({ quietStart: '11:00', quietEnd: '13:00' })
    expect(decidePush(p, 'booking_confirmed', NOON)).toEqual({ push: false, why: 'quiet_hours' })
  })

  it('勿擾時段內，不可關的事件也不推播', () => {
    const p = prefs({ quietStart: '11:00', quietEnd: '13:00' })
    expect(decidePush(p, 'checkin_reminder', NOON)).toEqual({ push: false, why: 'quiet_hours' })
  })

  it('事件關掉又在勿擾時段 → 以事件關掉為理由', () => {
    const p = prefs({ webPush: { weekly_summary: false }, quietStart: '11:00', quietEnd: '13:00' })
    expect(decidePush(p, 'weekly_summary', NOON)).toEqual({ push: false, why: 'event_off' })
  })
})

describe('inQuietHours', () => {
  it('同日區間：中間算在內、區間外不算', () => {
    expect(inQuietHours('11:00', '13:00', NOON)).toBe(true)
    expect(inQuietHours('13:00', '15:00', NOON)).toBe(false)
  })

  it('跨午夜（22:00～07:00）：深夜與清晨算在內，中午不算', () => {
    expect(inQuietHours('22:00', '07:00', taipei('2026-12-01T23:30:00'))).toBe(true)
    expect(inQuietHours('22:00', '07:00', taipei('2026-12-02T06:59:00'))).toBe(true)
    expect(inQuietHours('22:00', '07:00', NOON)).toBe(false)
  })

  it('剛好等於開始 → 算在內', () => {
    expect(inQuietHours('12:00', '13:00', NOON)).toBe(true)
    expect(inQuietHours('22:00', '07:00', taipei('2026-12-01T22:00:00'))).toBe(true)
  })

  it('剛好等於結束 → 不算', () => {
    expect(inQuietHours('11:00', '12:00', NOON)).toBe(false)
    expect(inQuietHours('22:00', '07:00', taipei('2026-12-02T07:00:00'))).toBe(false)
  })

  it('只設一邊 → 視為沒設', () => {
    expect(inQuietHours('11:00', null, NOON)).toBe(false)
    expect(inQuietHours(null, '13:00', NOON)).toBe(false)
    expect(inQuietHours(null, null, NOON)).toBe(false)
  })

  it('以台北時間判斷：UTC 還是前一天、台北已換日', () => {
    // UTC 2026-12-01 16:30 ＝ 台北 2026-12-02 00:30
    const now = new Date('2026-12-01T16:30:00.000Z')
    expect(inQuietHours('00:00', '01:00', now)).toBe(true)
    expect(inQuietHours('16:00', '17:00', now)).toBe(false)
  })

  it('以台北時間判斷：台北換日前一刻', () => {
    // UTC 2026-12-01 15:59 ＝ 台北 2026-12-01 23:59
    const now = new Date('2026-12-01T15:59:00.000Z')
    expect(inQuietHours('23:00', '00:00', now)).toBe(true)
    expect(inQuietHours('00:00', '01:00', now)).toBe(false)
  })

  it('資料庫回傳的 HH:MM:SS 格式也認得', () => {
    expect(inQuietHours('11:00:00', '13:00:00', NOON)).toBe(true)
    expect(inQuietHours('22:00:00', '07:00:00', taipei('2026-12-01T23:30:00'))).toBe(true)
    expect(inQuietHours('11:00:00', '12:00:00', NOON)).toBe(false)
  })
})

describe('toPushPrefs', () => {
  it('正常形狀：取出 web_push 的開關與勿擾時段，忽略站內一組與清單以外的鍵', () => {
    expect(
      toPushPrefs({
        channels: {
          web_push: { booking_cancelled: false, weekly_summary: true, pre_event: false },
          in_app: { booking_cancelled: false },
        },
        quiet_hours_start: '22:00:00',
        quiet_hours_end: '07:00:00',
      }),
    ).toEqual({
      webPush: { booking_cancelled: false, weekly_summary: true },
      quietStart: '22:00:00',
      quietEnd: '07:00:00',
    })
    expect(console.error).not.toHaveBeenCalled()
  })

  it('沒有設定列（null）→ 回 null', () => {
    expect(toPushPrefs(null)).toBeNull()
  })

  it.each([
    ['不是物件', 'oops'],
    ['null', null],
    ['陣列', []],
    ['web_push 不是物件', { web_push: 'all' }],
    ['沒有 web_push', { in_app: {} }],
  ])('channels 形狀不對（%s）→ 當作全開並記錄錯誤，勿擾時段照用', (_label, channels) => {
    expect(toPushPrefs({ channels, quiet_hours_start: '22:00', quiet_hours_end: '07:00' })).toEqual(
      { webPush: {}, quietStart: '22:00', quietEnd: '07:00' },
    )
    expect(console.error).toHaveBeenCalled()
  })

  it('個別值不是開／關 → 該項當作開並記錄錯誤，其他項照用', () => {
    expect(
      toPushPrefs({
        channels: { web_push: { booking_cancelled: 'no', booking_confirmed: false } },
        quiet_hours_start: null,
        quiet_hours_end: null,
      }),
    ).toEqual({ webPush: { booking_confirmed: false }, quietStart: null, quietEnd: null })
    expect(console.error).toHaveBeenCalled()
  })
})
