import { describe, expect, it } from 'vitest'
import {
  canCloseSlot,
  canDeleteSlot,
  closableBookingCount,
  closeSlotNeedsReason,
  conflictShowsReason,
  formationLabel,
  rosterRowActions,
  showReadOnlyNotice,
  type PopoverSlotFacts,
} from '@/app/(tenant)/calendar/slot-popover-rules'
import type { SlotRosterEntry } from '@/app/(tenant)/calendar/slot-roster'

/** 時段視窗的顯示判斷（示意圖 M11、terry 的決定 4） */
const NOW = new Date('2026-12-02T08:00:00Z')
const START = '2026-12-05T02:00:00Z' // 開課前
const PAST_START = '2026-12-02T07:00:00Z' // 已開課

function entry(over: Partial<SlotRosterEntry> = {}): SlotRosterEntry {
  return {
    bookingId: 'b1',
    customerName: '張小安',
    status: 'confirmed',
    lateCancelled: false,
    hasPendingLeave: false,
    cancelDeadlineAt: '2026-12-04T02:00:00Z',
    ...over,
  }
}

function slot(over: Partial<PopoverSlotFacts> = {}): PopoverSlotFacts {
  return {
    status: 'booked',
    isOwn: true,
    startAt: START,
    maxCapacity: 1,
    viewerRole: 'tenant_staff',
    roster: [entry()],
    activeCount: 1,
    minAttendance: 1,
    formedAt: null,
    hasBookingHistory: true,
    cancelDeadlineHours: 24,
    ...over,
  }
}

describe('rosterRowActions：名單上每一列的按鈕', () => {
  it('助教自己的時段、已確認、開課前 → 明細＋代改期', () => {
    expect(rosterRowActions(slot(), entry(), NOW)).toEqual({ detail: true, reschedule: true })
  })

  it('過了取消期限仍可代改期（代改期只看開課前）', () => {
    const e = entry({ cancelDeadlineAt: '2026-12-01T00:00:00Z' })
    expect(rosterRowActions(slot(), e, NOW).reschedule).toBe(true)
  })

  it('Owner 看別人的時段 → 明細＋代改期', () => {
    const s = slot({ isOwn: false, viewerRole: 'tenant_owner' })
    expect(rosterRowActions(s, entry(), NOW)).toEqual({ detail: true, reschedule: true })
  })

  it('助教看別人的時段 → 沒有明細、沒有代改期', () => {
    const s = slot({ isOwn: false, viewerRole: 'tenant_staff' })
    expect(rosterRowActions(s, entry(), NOW)).toEqual({ detail: false, reschedule: false })
  })

  it('已開課 → 只有明細', () => {
    const s = slot({ startAt: PAST_START })
    expect(rosterRowActions(s, entry(), NOW)).toEqual({ detail: true, reschedule: false })
  })

  it('開課時間剛好等於現在 → 算已開課，沒有代改期', () => {
    const s = slot({ startAt: NOW.toISOString() })
    expect(rosterRowActions(s, entry(), NOW).reschedule).toBe(false)
  })

  it.each([
    ['待確認', entry({ status: 'pending' })],
    ['學員臨時取消', entry({ status: 'cancelled', lateCancelled: true })],
    ['已出席', entry({ status: 'completed' })],
  ])('%s → 只有明細', (_label, e) => {
    expect(rosterRowActions(slot(), e, NOW)).toEqual({ detail: true, reschedule: false })
  })

  it('沒有開課時間或取消期限時數（舊的呼叫端）→ 不顯示代改期', () => {
    expect(rosterRowActions(slot({ startAt: undefined }), entry(), NOW).reschedule).toBe(false)
    expect(
      rosterRowActions(slot({ cancelDeadlineHours: undefined }), entry(), NOW).reschedule,
    ).toBe(false)
  })

  it('不知道看的人是誰 → 什麼都不顯示', () => {
    expect(rosterRowActions(slot({ viewerRole: undefined }), entry(), NOW)).toEqual({
      detail: false,
      reschedule: false,
    })
  })
})

describe('canCloseSlot：要不要顯示「關閉時段」', () => {
  it('自己的時段、開課前、還沒關閉 → 顯示', () => {
    expect(canCloseSlot(slot(), NOW)).toBe(true)
  })

  it('Owner 看別人的時段 → 顯示', () => {
    expect(canCloseSlot(slot({ isOwn: false, viewerRole: 'tenant_owner' }), NOW)).toBe(true)
  })

  it('助教看別人的時段 → 不顯示', () => {
    expect(canCloseSlot(slot({ isOwn: false }), NOW)).toBe(false)
  })

  it('已開課 → 不顯示', () => {
    expect(canCloseSlot(slot({ startAt: PAST_START }), NOW)).toBe(false)
  })

  it('已經關閉 → 不顯示', () => {
    expect(canCloseSlot(slot({ status: 'cancelled' }), NOW)).toBe(false)
  })

  it('已有學員簽到 → 不顯示（資料庫會擋下）', () => {
    const s = slot({ roster: [entry({ status: 'completed' })] })
    expect(canCloseSlot(s, NOW)).toBe(false)
  })

  it('曾有預約、現在沒有（全部取消過）→ 顯示（不能刪除，只能關閉）', () => {
    expect(canCloseSlot(slot({ status: 'available', roster: [] }), NOW)).toBe(true)
  })

  it('從來沒有預約過的自己的時段 → 不顯示，只給刪除時段', () => {
    const s = slot({ status: 'available', roster: [], hasBookingHistory: false })
    expect(canCloseSlot(s, NOW)).toBe(false)
    expect(canDeleteSlot(s)).toBe(true)
  })

  it('Owner 看別人從來沒有預約過的時段 → 顯示關閉（不能刪別人的時段）', () => {
    const s = slot({
      status: 'available',
      roster: [],
      hasBookingHistory: false,
      isOwn: false,
      viewerRole: 'tenant_owner',
    })
    expect(canCloseSlot(s, NOW)).toBe(true)
    expect(canDeleteSlot(s)).toBe(false)
  })

  it('新欄位都沒有（舊的呼叫端）→ 不顯示', () => {
    expect(canCloseSlot({ status: 'booked', isOwn: true, maxCapacity: 1 }, NOW)).toBe(false)
  })
})

describe('關閉時要不要填原因、會取消幾筆（與 close_slot 相同）', () => {
  it('有待確認或已確認 → 要填原因；筆數只算這兩種', () => {
    const roster = [
      entry({ bookingId: 'a' }),
      entry({ bookingId: 'b', status: 'pending' }),
      entry({ bookingId: 'c', status: 'cancelled', lateCancelled: true }),
    ]
    expect(closableBookingCount(roster)).toBe(2)
    expect(closeSlotNeedsReason(roster)).toBe(true)
  })

  it('只剩學員臨時取消或沒有人 → 不用填原因', () => {
    expect(closeSlotNeedsReason([entry({ status: 'cancelled', lateCancelled: true })])).toBe(false)
    expect(closeSlotNeedsReason([])).toBe(false)
  })
})

describe('canDeleteSlot：要不要顯示「刪除時段」', () => {
  it('自己的、可預約、沒有任何預約紀錄 → 顯示', () => {
    expect(canDeleteSlot(slot({ status: 'available', hasBookingHistory: false }))).toBe(true)
  })

  it('有過預約紀錄 → 不顯示', () => {
    expect(canDeleteSlot(slot({ status: 'available', hasBookingHistory: true }))).toBe(false)
  })

  it('已關閉且從來沒有預約 → 顯示', () => {
    expect(canDeleteSlot(slot({ status: 'cancelled', hasBookingHistory: false }))).toBe(true)
  })

  it('別人的時段 → 不顯示', () => {
    expect(
      canDeleteSlot(
        slot({
          status: 'available',
          hasBookingHistory: false,
          isOwn: false,
          viewerRole: 'tenant_owner',
        }),
      ),
    ).toBe(false)
  })

  it('沒有傳是否有過預約紀錄（舊的呼叫端）→ 照改版前的規則', () => {
    expect(canDeleteSlot({ status: 'available', isOwn: true, maxCapacity: 1 })).toBe(true)
    expect(canDeleteSlot({ status: 'booked', isOwn: true, maxCapacity: 1 })).toBe(false)
  })
})

describe('formationLabel：成班那一列', () => {
  it('團班尚未成班 →「尚未成班（有效人數/開班人數）」', () => {
    const s = slot({ maxCapacity: 4, minAttendance: 2, activeCount: 1, formedAt: null })
    expect(formationLabel(s)).toBe('尚未成班（1/2）')
  })

  it('團班已成班 →「已成班」（之後人數掉下來也一樣）', () => {
    const s = slot({
      maxCapacity: 4,
      minAttendance: 2,
      activeCount: 1,
      formedAt: '2026-12-01T00:00:00Z',
    })
    expect(formationLabel(s)).toBe('已成班')
  })

  it('一對一、或開班人數 1 的團班 → 沒有這一列', () => {
    expect(formationLabel(slot())).toBeNull()
    expect(formationLabel(slot({ maxCapacity: 4, minAttendance: 1 }))).toBeNull()
  })

  it('沒有開班人數或有效人數（舊的呼叫端）→ 沒有這一列', () => {
    expect(formationLabel({ status: 'booked', isOwn: true, maxCapacity: 4 })).toBeNull()
  })
})

describe('showReadOnlyNotice：「這是其他成員的時段，您只能檢視。」', () => {
  it('助教看別人的時段 → 顯示', () => {
    expect(showReadOnlyNotice(slot({ isOwn: false }))).toBe(true)
  })

  it('自己的時段 → 不顯示', () => {
    expect(showReadOnlyNotice(slot())).toBe(false)
  })

  it('Owner 看別人的時段（可以操作）→ 不顯示', () => {
    expect(showReadOnlyNotice(slot({ isOwn: false, viewerRole: 'tenant_owner' }))).toBe(false)
  })

  it('不知道看的人是誰、別人的時段 → 顯示（與改版前相同）', () => {
    expect(showReadOnlyNotice({ status: 'available', isOwn: false, maxCapacity: 1 })).toBe(true)
  })
})

describe('conflictShowsReason：撞到不可用時段的 ⚠ 說明要不要帶原因（terry 看板第 8 題）', () => {
  it('助教看別的教練的時段 → 不帶（資料庫不給助教別人的原因）', () => {
    expect(conflictShowsReason(slot({ isOwn: false }))).toBe(false)
  })

  it('助教看自己的時段 → 帶', () => {
    expect(conflictShowsReason(slot())).toBe(true)
  })

  it('Owner 看別人的時段 → 帶', () => {
    expect(conflictShowsReason(slot({ isOwn: false, viewerRole: 'tenant_owner' }))).toBe(true)
  })

  it('沒帶看的人是誰（舊的呼叫端）→ 帶（與改版前相同）', () => {
    expect(conflictShowsReason({ status: 'available', isOwn: false, maxCapacity: 1 })).toBe(true)
  })
})
