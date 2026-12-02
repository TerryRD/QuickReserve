import { describe, expect, it } from 'vitest'
import {
  isActiveBooking,
  occupiesSeat,
  summarizeSlotBookings,
  type SlotBookingRow,
} from '@/app/(tenant)/calendar/slot-roster'

/**
 * 行事曆頁的人數與名單（計畫 Task 28 Step 1）：
 * - 已佔名額＝ slot_taken_count：未取消的（含已出席、未出席）＋學員臨時取消
 * - 有效人數＝ slot_active_count：待確認＋已確認（學員臨時取消不算）
 * - 名單列佔名額的那些；其他已取消的不列
 */
function row(over: Partial<SlotBookingRow> & { id: string }): SlotBookingRow {
  return {
    slot_id: 'slot-1',
    status: 'confirmed',
    cancel_category: null,
    cancel_deadline_at: '2026-12-09T10:00:00Z',
    customerName: `學員${over.id}`,
    ...over,
  }
}

describe('occupiesSeat（與 slot_taken_count 相同）', () => {
  it.each([
    ['待確認', 'pending', null, true],
    ['已確認', 'confirmed', null, true],
    ['已出席', 'completed', null, true],
    ['未出席', 'no_show', null, true],
    ['學員臨時取消', 'cancelled', 'late_cancel', true],
    ['學員取消', 'cancelled', 'customer', false],
    ['教練取消', 'cancelled', 'coach_cancelled', false],
    ['改期', 'cancelled', 'rescheduled', false],
    ['請假', 'cancelled', 'leave', false],
    ['人數不足', 'cancelled', 'under_min', false],
    ['舊資料沒有類別', 'cancelled', null, false],
  ])('%s → %s', (_label, status, category, expected) => {
    expect(occupiesSeat({ status, cancel_category: category })).toBe(expected)
  })
})

describe('isActiveBooking（與 slot_active_count 相同）', () => {
  it.each([
    ['pending', null, true],
    ['confirmed', null, true],
    ['completed', null, false],
    ['no_show', null, false],
    ['cancelled', 'late_cancel', false],
    ['cancelled', 'customer', false],
  ])('%s／%s → %s', (status, category, expected) => {
    expect(isActiveBooking({ status, cancel_category: category })).toBe(expected)
  })
})

describe('summarizeSlotBookings', () => {
  const rows: SlotBookingRow[] = [
    row({ id: 'a', status: 'confirmed', customerName: '阿傑' }),
    row({ id: 'b', status: 'confirmed', customerName: '小美' }),
    row({ id: 'c', status: 'cancelled', cancel_category: 'late_cancel', customerName: '小安' }),
    row({ id: 'd', status: 'cancelled', cancel_category: 'customer', customerName: '已取消的人' }),
    row({ id: 'e', status: 'pending', customerName: '待確認的人' }),
    row({ id: 'x', slot_id: 'slot-2', status: 'cancelled', cancel_category: 'coach_cancelled' }),
  ]
  const result = summarizeSlotBookings(rows, new Set(['b']))
  const s1 = result.get('slot-1')!
  const s2 = result.get('slot-2')!

  it('已佔名額：學員臨時取消算，其他已取消的不算', () => {
    expect(s1.takenCount).toBe(4)
  })

  it('有效人數：學員臨時取消不算', () => {
    expect(s1.activeCount).toBe(3)
  })

  it('名單：列佔名額的（含學員臨時取消），其他已取消的不列；順序照查詢結果', () => {
    expect(s1.roster.map((r) => r.customerName)).toEqual(['阿傑', '小美', '小安', '待確認的人'])
    expect(s1.roster.find((r) => r.bookingId === 'c')).toMatchObject({
      lateCancelled: true,
      status: 'cancelled',
    })
    expect(s1.roster.find((r) => r.bookingId === 'a')?.lateCancelled).toBe(false)
  })

  it('請假申請：只標有審核中申請的那一筆', () => {
    expect(s1.roster.filter((r) => r.hasPendingLeave).map((r) => r.bookingId)).toEqual(['b'])
  })

  it('帶出每筆的取消期限（代改期判斷用）', () => {
    expect(s1.roster[0]?.cancelDeadlineAt).toBe('2026-12-09T10:00:00Z')
  })

  it('只有已取消紀錄的時段：人數 0、名單空，但算「有過預約紀錄」', () => {
    expect(s2).toMatchObject({
      takenCount: 0,
      activeCount: 0,
      roster: [],
      hasBookingHistory: true,
    })
  })

  it('清單檢視用的學員名稱：最後一位未取消的（與改版前相同）', () => {
    expect(s1.lastCustomerName).toBe('待確認的人')
    expect(s1.lastBookingId).toBe('e')
    expect(s2.lastCustomerName).toBeNull()
  })

  it('沒有任何預約的時段不會出現在結果裡（page.tsx 用空的摘要）', () => {
    expect(result.has('slot-3')).toBe(false)
  })
})
