// 請假申請通知的文案（純函式）
import { describe, expect, it } from 'vitest'
import {
  buildLeaveAutoRejectedNotice,
  buildLeaveReminderNotice,
  buildLeaveResolvedNotice,
  buildLeaveSubmittedNotice,
  type LeaveNoticeInput,
} from '@/lib/notify-leave'
import type { NoticeCopy } from '@/lib/notify-booking'
import { FORBIDDEN_TERMS, REASON_PREVIEW_MAX } from '@/lib/booking-terms'

const TIME = '2026/12/03（四）19:00'
const NEW_TIME = '2026/12/06（日）14:00'
const LONG = '這'.repeat(REASON_PREVIEW_MAX + 10)
const PREVIEW = `${'這'.repeat(REASON_PREVIEW_MAX)}…`

const base: LeaveNoticeInput = {
  tenantName: '羽球王教練',
  customerName: '陳小明',
  serviceName: '一對一基礎課',
  startAt: TIME,
  reason: '家裡臨時有事',
  requestedStartAt: NEW_TIME,
}

function expectClean(copy: NoticeCopy) {
  for (const text of [copy.title, copy.body]) {
    for (const term of FORBIDDEN_TERMS) expect(text).not.toContain(term)
    expect(text).not.toContain('退還')
    expect(text).not.toMatch(/[a-z]+_[a-z]+/)
  }
}

function expectCustomerFacing(copy: NoticeCopy) {
  expectClean(copy)
  for (const text of [copy.title, copy.body]) {
    for (const word of ['Owner', '助教', '負責人']) expect(text).not.toContain(word)
  }
}

describe('送出請假申請（給教練）', () => {
  it('含學員、時間、服務、原因、想改去的時段，提醒開課前處理', () => {
    expect(buildLeaveSubmittedNotice(base)).toEqual({
      title: '請假申請',
      body: `陳小明 對 ${TIME} 的 一對一基礎課 送出請假申請，請在開課前處理。原因：家裡臨時有事。想改到 ${NEW_TIME}。`,
    })
    expectClean(buildLeaveSubmittedNotice(base))
  })

  it('沒附時段時不寫「想改到」', () => {
    const n = buildLeaveSubmittedNotice({ ...base, requestedStartAt: null })
    expect(n.body).not.toContain('想改到')
  })

  it('原因過長截斷', () => {
    const n = buildLeaveSubmittedNotice({ ...base, reason: LONG })
    expect(n.body).toContain(`原因：${PREVIEW}。`)
    expect(n.body).not.toContain(LONG)
  })
})

describe('第二次提醒（給教練）', () => {
  it('含學員、時間、服務，說明開課前沒處理就視為不同意', () => {
    const n = buildLeaveReminderNotice(base)
    expect(n).toEqual({
      title: '請假申請尚未處理',
      body: `陳小明 對 ${TIME} 的 一對一基礎課 的請假申請還沒處理，開課前沒處理就視為不同意。`,
    })
    expectClean(n)
  })
})

describe('教練處理結果（給學員）', () => {
  const resolved = { ...base, handleNote: '這週可以改到週日' }

  it('同意改期：含新舊時間與處理說明', () => {
    const n = buildLeaveResolvedNotice({ ...resolved, status: 'approved_reschedule' })
    expect(n).toEqual({
      title: '請假申請已同意（改期）',
      body: `羽球王教練 同意了您的請假申請，一對一基礎課 從 ${TIME} 改到 ${NEW_TIME}。處理說明：這週可以改到週日。`,
    })
    expectCustomerFacing(n!)
  })

  it('同意退回：已退回 1 堂；沒填處理說明時不出現「處理說明：」', () => {
    const n = buildLeaveResolvedNotice({ ...resolved, handleNote: null, status: 'approved_refund' })
    expect(n).toEqual({
      title: '請假申請已同意（退回）',
      body: `羽球王教練 同意了您的請假申請，${TIME} 的 一對一基礎課 已取消。已退回 1 堂。`,
    })
    expectCustomerFacing(n!)
  })

  it('同意退回、原購買已過期 → 改寫補堂與到期日', () => {
    const n = buildLeaveResolvedNotice({
      ...resolved,
      status: 'approved_refund',
      refund: { kind: 'makeup', expiresAt: '2027-01-10T04:00:00Z' },
    })
    expect(n?.body).toContain('原本的堂數已過期，改發補堂 1 堂，請在 2027/01/10 前使用。')
    expect(n?.body).not.toContain('已退回 1 堂')
  })

  it('同意退回、補堂查不到結果 → 不寫堂數結果', () => {
    const n = buildLeaveResolvedNotice({
      ...resolved,
      handleNote: null,
      status: 'approved_refund',
      refund: { kind: 'unknown' },
    })
    expect(n?.body).toBe(`羽球王教練 同意了您的請假申請，${TIME} 的 一對一基礎課 已取消。`)
  })

  it('不同意：預約維持不變，含處理說明', () => {
    const n = buildLeaveResolvedNotice({
      ...resolved,
      handleNote: '名額已經排滿',
      status: 'rejected',
    })
    expect(n).toEqual({
      title: '請假申請未獲同意',
      body: `羽球王教練 不同意您對 ${TIME} 的 一對一基礎課 的請假申請，預約維持不變。處理說明：名額已經排滿。`,
    })
    expectCustomerFacing(n!)
  })

  it('處理說明過長截斷', () => {
    const n = buildLeaveResolvedNotice({ ...resolved, handleNote: LONG, status: 'rejected' })
    expect(n?.body).toContain(`處理說明：${PREVIEW}。`)
    expect(n?.body).not.toContain(LONG)
  })

  it('沒有租戶名稱時學員看到「教練」', () => {
    const n = buildLeaveResolvedNotice({ ...resolved, tenantName: null, status: 'rejected' })
    expect(n?.body.startsWith('教練 不同意')).toBe(true)
  })

  it.each(['pending', 'withdrawn', 'void', 'something_else'])('狀態 %s → 不產生通知', (status) => {
    expect(buildLeaveResolvedNotice({ ...resolved, status })).toBeNull()
  })
})

describe('系統自動不同意（給學員）', () => {
  it('說明教練開課前沒處理、預約維持不變', () => {
    const n = buildLeaveAutoRejectedNotice(base)
    expect(n).toEqual({
      title: '請假申請未獲同意',
      body: `羽球王教練 在開課前沒有處理您對 ${TIME} 的 一對一基礎課 的請假申請，系統已視為不同意，預約維持不變。`,
    })
    expectCustomerFacing(n)
  })
})
