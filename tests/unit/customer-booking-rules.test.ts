import { describe, expect, it } from 'vitest'
import {
  customerBookingActions,
  customerBookingNotes,
  formationLine,
  rescheduleBlockedReason,
  rescheduleGuardNotice,
  shortDateTime,
  type CustomerBookingRuleInput,
} from '@/app/(customer)/my-bookings/customer-booking-rules'
import { FORBIDDEN_TERMS } from '@/lib/booking-terms'

/**
 * 學員端卡片與明細頁的按鈕規則（示意圖 M1、M2；計畫任務 19）。
 * 時間：團體課 2026-12-05（六）10:00 台灣時間開課，取消期限開課前 24 小時（12/4（五）10:00）。
 */
const START = '2026-12-05T02:00:00.000Z'
const DEADLINE = '2026-12-04T02:00:00.000Z'
const BEFORE = new Date('2026-12-02T13:00:00.000Z')
const AT_DEADLINE = new Date(DEADLINE)
const AFTER_DEADLINE = new Date('2026-12-04T02:00:00.001Z')
const AT_START = new Date(START)

const oneOnOne: CustomerBookingRuleInput = {
  status: 'confirmed',
  startAt: START,
  cancelDeadlineAt: DEADLINE,
  deadlineHours: 24,
  minAttendance: 1,
  formation: null,
  leaveRequests: [],
}
const group = (
  activeCount: number,
  formedAt: string | null,
  extra: Partial<CustomerBookingRuleInput> = {},
): CustomerBookingRuleInput => ({
  ...oneOnOne,
  minAttendance: 2,
  formation: { activeCount, minAttendance: 2, formedAt },
  ...extra,
})
const FORMED = '2026-12-01T10:20:00.000Z'

describe('customerBookingActions：customerChangeOptions 每一種結果 → 畫面', () => {
  it.each<[string, Date, CustomerBookingRuleInput, ReturnType<typeof customerBookingActions>]>([
    // 可以自己取消／改期
    ['一對一、期限內', BEFORE, oneOnOne, { kind: 'self', canReschedule: true }],
    ['剛好等於取消期限仍算期限內', AT_DEADLINE, oneOnOne, { kind: 'self', canReschedule: true }],
    ['團班未成班（1/2）', BEFORE, group(1, null), { kind: 'self', canReschedule: true }],
    [
      '團班已成班、人數比開班人數多（3/2）',
      BEFORE,
      group(3, FORMED),
      { kind: 'self', canReschedule: true },
    ],
    // 待確認：只能取消
    ['待確認', BEFORE, { ...oneOnOne, status: 'pending' }, { kind: 'self', canReschedule: false }],
    [
      '待確認即使過了期限也可以取消',
      AFTER_DEADLINE,
      { ...oneOnOne, status: 'pending' },
      { kind: 'self', canReschedule: false },
    ],
    // 只能送請假申請
    [
      '一對一、過了期限 1 毫秒',
      AFTER_DEADLINE,
      oneOnOne,
      { kind: 'leave', leaveReason: 'past_deadline' },
    ],
    [
      '團班已成班、剛好達到開班人數（2/2）',
      BEFORE,
      group(2, FORMED),
      { kind: 'leave', leaveReason: 'group_min' },
    ],
    [
      '兩個原因同時成立 → 已過取消期限',
      AFTER_DEADLINE,
      group(2, FORMED),
      { kind: 'leave', leaveReason: 'past_deadline' },
    ],
    // 什麼都不能做
    ['開課時間一到', AT_START, oneOnOne, { kind: 'none' }],
    ['已取消', BEFORE, { ...oneOnOne, status: 'cancelled' }, { kind: 'none' }],
    ['已出席', BEFORE, { ...oneOnOne, status: 'completed' }, { kind: 'none' }],
    ['未出席', BEFORE, { ...oneOnOne, status: 'no_show' }, { kind: 'none' }],
  ])('%s', (_label, now, input, expected) => {
    expect(customerBookingActions(now, input)).toEqual(expected)
  })
})

describe('customerBookingActions：請假申請的進度', () => {
  const pending = { id: 'lr-1', status: 'pending', handledBySystem: false }
  it('審核中 → 只能撤回（不論期限內外）', () => {
    expect(
      customerBookingActions(AFTER_DEADLINE, { ...oneOnOne, leaveRequests: [pending] }),
    ).toEqual({
      kind: 'leave_pending',
      requestId: 'lr-1',
      leaveReason: 'past_deadline',
    })
    // 團班後來有人加入、不再卡開班人數：仍先顯示撤回
    expect(
      customerBookingActions(BEFORE, group(3, FORMED, { leaveRequests: [pending] })).kind,
    ).toBe('leave_pending')
  })
  it('被教練不同意過（含系統自動不同意）→ 不能再送', () => {
    for (const handledBySystem of [false, true]) {
      expect(
        customerBookingActions(AFTER_DEADLINE, {
          ...oneOnOne,
          leaveRequests: [{ id: 'lr-1', status: 'rejected', handledBySystem }],
        }),
      ).toEqual({ kind: 'leave_rejected' })
    }
  })
  it('撤回或失效過 → 可以再送', () => {
    for (const status of ['withdrawn', 'void']) {
      expect(
        customerBookingActions(AFTER_DEADLINE, {
          ...oneOnOne,
          leaveRequests: [{ id: 'lr-1', status, handledBySystem: false }],
        }),
      ).toEqual({ kind: 'leave', leaveReason: 'past_deadline' })
    }
  })
  it('被不同意過、但現在可以自己取消（團班又有人加入）→ 照可以自己取消', () => {
    expect(
      customerBookingActions(
        BEFORE,
        group(3, FORMED, {
          leaveRequests: [{ id: 'x', status: 'rejected', handledBySystem: false }],
        }),
      ),
    ).toEqual({ kind: 'self', canReschedule: true })
  })
})

describe('customerBookingActions：判斷依據讀不到 → 目前無法操作（不猜）', () => {
  it.each<[string, CustomerBookingRuleInput]>([
    ['團班讀不到人數', group(1, null, { formation: 'error' })],
    ['團班沒有成班資訊', group(1, null, { formation: null })],
    ['請假申請讀不到', { ...oneOnOne, leaveRequests: 'error' }],
    ['讀不到取消期限時數', { ...oneOnOne, deadlineHours: null }],
    ['讀不到開班人數', { ...oneOnOne, minAttendance: null }],
  ])('%s', (_label, input) => {
    expect(customerBookingActions(BEFORE, input)).toEqual({ kind: 'unavailable' })
  })
  it('已取消的預約讀不到也不影響（本來就沒有操作）', () => {
    expect(
      customerBookingActions(BEFORE, { ...oneOnOne, status: 'cancelled', leaveRequests: 'error' }),
    ).toEqual({ kind: 'none' })
  })
})

describe('成班說明（terry 2026-11-30：未成班要寫出時間點）', () => {
  const slot = { startAt: START, deadlineHours: 24 }
  it('未成班：寫出自動取消的時間點與開班人數', () => {
    expect(formationLine({ activeCount: 1, minAttendance: 2, formedAt: null }, slot, false)).toBe(
      '尚未成班（1/2）。12/4（五）10:00 前未達 2 人，這堂課會自動取消並退回 1 堂。',
    )
  })
  it('時間點＝開課時間 − 服務的取消期限時數（不寫死）', () => {
    expect(
      formationLine(
        { activeCount: 2, minAttendance: 3, formedAt: null },
        { startAt: START, deadlineHours: 2 },
        false,
      ),
    ).toBe('尚未成班（2/3）。12/5（六）08:00 前未達 3 人，這堂課會自動取消並退回 1 堂。')
  })
  it('已成班', () => {
    expect(formationLine({ activeCount: 3, minAttendance: 2, formedAt: FORMED }, slot, false)).toBe(
      '已成班，確定開課。',
    )
  })
  it('已成班、剛好達到開班人數（自己走了會低於開班人數）', () => {
    expect(formationLine({ activeCount: 2, minAttendance: 2, formedAt: FORMED }, slot, true)).toBe(
      '已成班。這堂課目前剛好達到開班人數，取消或改期需要教練同意。',
    )
  })
  it('日期格式：月、日不補零，含星期', () => {
    expect(shortDateTime('2026-12-04T02:00:00.000Z')).toBe('12/4（五）10:00')
  })
})

describe('customerBookingNotes：卡片與明細頁的說明（M1 ①～⑦）', () => {
  const notes = (now: Date, input: CustomerBookingRuleInput) =>
    customerBookingNotes(input, customerBookingActions(now, input))

  it('① 一對一期限內：沒有說明', () => {
    expect(notes(BEFORE, oneOnOne)).toEqual({ formation: null, action: null })
  })
  it('② 團班未成班：成班說明', () => {
    expect(notes(BEFORE, group(1, null)).formation).toContain('尚未成班（1/2）')
  })
  it('③ 團班已成班、人數多：已成班，確定開課', () => {
    expect(notes(BEFORE, group(3, FORMED))).toEqual({
      formation: '已成班，確定開課。',
      action: null,
    })
  })
  it('④ 已過取消期限', () => {
    expect(notes(AFTER_DEADLINE, oneOnOne)).toEqual({
      formation: null,
      action: '已過取消期限，取消或改期需要教練同意。',
    })
  })
  it('⑤ 團班剛好達到開班人數：說法寫在成班說明裡，不重複', () => {
    expect(notes(BEFORE, group(2, FORMED))).toEqual({
      formation: '已成班。這堂課目前剛好達到開班人數，取消或改期需要教練同意。',
      action: null,
    })
  })
  it('⑥ 請假申請審核中', () => {
    expect(
      notes(AFTER_DEADLINE, {
        ...oneOnOne,
        leaveRequests: [{ id: 'a', status: 'pending', handledBySystem: false }],
      }).action,
    ).toBe('已送出請假申請，等教練回覆。教練在開課前沒處理，就視為不同意。')
  })
  it('⑦ 請假申請被不同意', () => {
    expect(
      notes(AFTER_DEADLINE, {
        ...oneOnOne,
        leaveRequests: [{ id: 'a', status: 'rejected', handledBySystem: false }],
      }).action,
    ).toBe('教練不同意這次請假，這堂課照常上課。教練的說明請看明細。')
  })
  it('讀不到判斷依據：目前無法操作，請稍後再試（也不顯示成班說明）', () => {
    expect(notes(BEFORE, group(1, null, { leaveRequests: 'error' }))).toEqual({
      formation: null,
      action: '目前無法操作，請稍後再試',
    })
  })
  it('已取消、已開課：沒有說明', () => {
    expect(notes(AT_START, group(2, FORMED))).toEqual({ formation: null, action: null })
  })
})

describe('改期模式的入口檢查（計畫任務 21 Step 3）', () => {
  it('可以自己改期 → 不擋', () => {
    expect(rescheduleBlockedReason({ kind: 'self', canReschedule: true })).toBeNull()
    expect(rescheduleGuardNotice('b1', { kind: 'self', canReschedule: true })).toBeNull()
  })
  it.each([
    [{ kind: 'self', canReschedule: false } as const, '尚未確認的預約不能改期'],
    [{ kind: 'leave', leaveReason: 'past_deadline' } as const, '已過取消期限'],
    [{ kind: 'leave', leaveReason: 'group_min' } as const, '剛好達到開班人數'],
    [{ kind: 'leave_pending', requestId: 'x', leaveReason: null } as const, '已經送出請假申請'],
    [{ kind: 'leave_rejected' } as const, '教練不同意這次請假'],
    [{ kind: 'unavailable' } as const, '目前無法操作'],
    [{ kind: 'none' } as const, '已經無法改期'],
  ])('%o → 說明並帶回明細頁', (view, text) => {
    const notice = rescheduleGuardNotice('b1', view)
    expect(notice?.reason).toContain(text)
    expect(notice?.detailHref).toBe('/my-bookings/b1')
  })
  it('讀不到原預約 → 擋下（不當成可以改期）', () => {
    expect(rescheduleGuardNotice('b1', 'error')).toEqual({
      title: '暫時無法改期',
      reason: '目前無法取得改期資料，請稍後再試',
      detailHref: '/my-bookings/b1',
    })
    expect(rescheduleGuardNotice('b1', 'not_found')).toEqual({
      reason: '找不到要改期的預約。',
      detailHref: null,
    })
  })
})

describe('文字不含禁用詞、代碼', () => {
  it('所有說明', () => {
    const views = [
      { kind: 'self', canReschedule: false },
      { kind: 'leave', leaveReason: 'past_deadline' },
      { kind: 'leave', leaveReason: 'group_min' },
      { kind: 'leave_pending', requestId: 'x', leaveReason: null },
      { kind: 'leave_rejected' },
      { kind: 'unavailable' },
      { kind: 'none' },
    ] as const
    const texts = [
      ...views.map((v) => rescheduleBlockedReason(v) ?? ''),
      ...views.map((v) => JSON.stringify(customerBookingNotes(group(1, null), v))),
      formationLine(
        { activeCount: 2, minAttendance: 2, formedAt: FORMED },
        { startAt: START, deadlineHours: 24 },
        true,
      ),
    ].join('\n')
    for (const term of [...FORBIDDEN_TERMS, '退還', 'Owner', '助教'])
      expect(texts).not.toContain(term)
    expect(texts).not.toMatch(/[A-Z_]{4,}/)
  })
})
