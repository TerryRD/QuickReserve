import { describe, expect, it } from 'vitest'
import {
  SLOT_BLOCKED_BADGE,
  SLOT_STATUS_BADGE,
  slotEventBlock,
} from '@/app/(tenant)/calendar/slot-status-badge'

/** 被活動擋住的時段怎麼標：週檢視、列表、「+N」、時段視窗共用（規格 §13.1） */
describe('slotEventBlock', () => {
  it('沒被擋（沒有活動名稱）→ null', () => {
    expect(slotEventBlock({ bookingCount: 0 })).toBeNull()
    expect(slotEventBlock({ blockedByEventTitle: null, bookingCount: 0 })).toBeNull()
    expect(slotEventBlock({ blockedByEventTitle: null, bookingCount: 2 })).toBeNull()
  })

  it('被擋、沒人預約 → empty，滑過寫「活動期間不開放預約」', () => {
    expect(slotEventBlock({ blockedByEventTitle: '新春桌球體驗營', bookingCount: 0 })).toEqual({
      kind: 'empty',
      eventTitle: '新春桌球體驗營',
      hint: '活動期間不開放預約（新春桌球體驗營）',
    })
  })

  it('被擋、活動前就有預約 → booked，滑過寫已有的預約照常有效', () => {
    expect(slotEventBlock({ blockedByEventTitle: '新春桌球體驗營', bookingCount: 1 })).toEqual({
      kind: 'booked',
      eventTitle: '新春桌球體驗營',
      hint: '活動期間不再開放新的預約；已有的預約照常有效（新春桌球體驗營）',
    })
  })

  it('「不開放預約」小標與「已取消」同一個灰色', () => {
    expect(SLOT_BLOCKED_BADGE).toEqual({
      label: '不開放預約',
      cls: SLOT_STATUS_BADGE.cancelled.cls,
    })
  })
})
