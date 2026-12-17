import { describe, expect, it } from 'vitest'
import {
  NOTIFICATION_EVENTS,
  configurableEventsFor,
  isLatestUnreadOnly,
  notificationLabel,
  toInAppUrl,
} from '@/lib/notification-events'

describe('NOTIFICATION_EVENTS', () => {
  it('鍵不重複', () => {
    const keys = NOTIFICATION_EVENTS.map((e) => e.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('每一筆都有名稱，且至少一個收件對象', () => {
    for (const e of NOTIFICATION_EVENTS) {
      expect(e.label.trim()).not.toBe('')
      expect(e.audience.length).toBeGreaterThan(0)
    }
  })

  it('只有每週摘要是「只留最新一則未讀」', () => {
    const latestOnly = NOTIFICATION_EVENTS.filter((e) => e.latestUnreadOnly).map((e) => e.key)
    expect(latestOnly).toEqual(['weekly_summary'])
    expect(isLatestUnreadOnly('weekly_summary')).toBe(true)
    expect(isLatestUnreadOnly('daily_reminder')).toBe(false)
    expect(isLatestUnreadOnly('pre_event')).toBe(false)
    expect(isLatestUnreadOnly('booking_status')).toBe(false)
    expect(isLatestUnreadOnly('亂給的')).toBe(false)
  })
})

describe('notificationLabel', () => {
  it('清單內的類型回名稱', () => {
    expect(notificationLabel('package_request')).toBe('購買申請')
    expect(notificationLabel('checkin_done')).toBe('學員已簽到')
  })

  it('活動報名的四種通知都有中文名稱', () => {
    expect(notificationLabel('event_transfer_reported')).toBe('活動報名待核對')
    expect(notificationLabel('event_full')).toBe('活動額滿')
    expect(notificationLabel('event_seat_freed')).toBe('活動有空位')
    expect(notificationLabel('event_new_signup')).toBe('新的活動報名')
  })

  it('活動報名的四種通知只給教練端、事件當下發出、不可關、不會只留最新一則', () => {
    for (const key of [
      'event_transfer_reported',
      'event_full',
      'event_seat_freed',
      'event_new_signup',
    ]) {
      const e = NOTIFICATION_EVENTS.find((x) => x.key === key)
      expect(e, key).toBeDefined()
      expect(e!.audience).toEqual(['tenant'])
      expect(e!.kind).toBe('event')
      expect(e!.configurable).toBe(false)
      expect(e!.latestUnreadOnly).toBe(false)
    }
  })

  it('改版前的舊類型也查得到名稱', () => {
    expect(notificationLabel('booking_status')).toBe('預約通知')
    expect(notificationLabel('purchase_request')).toBe('購買申請')
    expect(notificationLabel('recovery')).toBe('帳號回復')
  })

  it('已移除的課前提醒、每日提醒：舊紀錄仍顯示中文名稱，不回傳類型代碼', () => {
    expect(notificationLabel('pre_event')).toBe('課前提醒')
    expect(notificationLabel('daily_reminder')).toBe('每日提醒')
  })

  it('亂給的字串回「通知」，不回傳類型代碼', () => {
    expect(notificationLabel('something_weird')).toBe('通知')
    expect(notificationLabel('')).toBe('通知')
    expect(notificationLabel('toString')).toBe('通知')
  })
})

describe('toInAppUrl', () => {
  it.each([
    ['https://x', null],
    ['//x', null],
    ['/\\x', null],
    ['my-bookings', null],
    ['', null],
    [null, null],
    [undefined, null],
    ['/my-bookings/1', '/my-bookings/1'],
    ['/', '/'],
  ])('%s → %s', (input, expected) => {
    expect(toInAppUrl(input)).toBe(expected)
  })
})

describe('configurableEventsFor', () => {
  const keysFor = (audience: 'customer' | 'tenant') =>
    configurableEventsFor(audience).map((e) => e.key as string)

  it('學員的設定頁不含「新預約」「購買申請」', () => {
    const keys = keysFor('customer')
    expect(keys).not.toContain('booking_created')
    expect(keys).not.toContain('package_request')
    expect(keys).toContain('package_approved')
  })

  it('教練的設定頁不含「購買申請結果」', () => {
    const keys = keysFor('tenant')
    expect(keys).not.toContain('package_approved')
    expect(keys).toContain('booking_created')
    expect(keys).toContain('package_request')
  })

  it.each(['customer', 'tenant'] as const)('%s 都不含活動報名的四種通知（不可關）', (audience) => {
    const keys = keysFor(audience)
    for (const k of [
      'event_transfer_reported',
      'event_full',
      'event_seat_freed',
      'event_new_signup',
    ]) {
      expect(keys).not.toContain(k)
    }
  })

  it.each(['customer', 'tenant'] as const)('%s 都不含不可關的簽到三種', (audience) => {
    const keys = keysFor(audience)
    for (const k of ['checkin_reminder', 'checkin_missing', 'checkin_done']) {
      expect(keys).not.toContain(k)
    }
  })

  // 請假功能隨第 2 階段上線（包 6，司令決定 D-9）：兩端的設定頁都有「請假申請」這一列
  it.each(['customer', 'tenant'] as const)('%s 都含已上線的「請假申請」', (audience) => {
    const rows = configurableEventsFor(audience)
    expect(rows.map((r) => r.key)).toContain('leave_request')
    expect(rows.find((r) => r.key === 'leave_request')?.label).toBe('請假申請')
  })

  it('每一列都帶清單上的名稱', () => {
    for (const e of configurableEventsFor('tenant')) {
      expect(e.label).toBe(notificationLabel(e.key))
    }
  })
})
