// @vitest-environment node
// 建立／編輯活動表單的檢查與鎖定規則（規格 §5.1、§5.2、§5.10、Review Focus 10）。
// 數字型的規則測「門檻 −1／剛好／+1」。
import { describe, expect, it } from 'vitest'
import {
  EVENT_CAPACITY_MAX,
  EVENT_FEE_MAX,
  EVENT_TITLE_MAX,
  NO_REFUND_DAYS_MAX,
  QUESTION_LIMIT,
  REFUND_NOTE_MAX,
} from '@/lib/events/event-terms'
import { defaultRefundNote } from '@/lib/events/refund-text'
import {
  CANCELLED_REASON,
  LOCK_REASON,
  PURGED_REASON,
  answerCountsByQuestion,
  changeQuestionKind,
  conflictCheckNeeded,
  defaultEventFormValues,
  duplicateQuestion,
  eventEditRules,
  eventPayloadIssues,
  eventRowToFormValues,
  formToPayload,
  intentAllowed,
  isoToTaipeiLocal,
  moveItem,
  needsConflictCheck,
  newEditableQuestion,
  purgeSummaryLines,
  questionRowToEditable,
  questionRules,
  questionSummary,
  questionToPayload,
  refundNoteAfterMethodChange,
  storedPaymentMethod,
  storedRefundNote,
  taipeiLocalToIso,
  timeChanged,
  type EventPayload,
  type ValidationContext,
} from '@/app/(tenant)/events/_components/event-form-logic'

const NOW = new Date('2026-12-02T04:00:00Z') // 台灣 12/02（三）12:00
const CTX: ValidationContext = { now: NOW, originalStartAt: null, seatsTaken: 0 }
let seq = 0
const makeId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`

function payload(over: Partial<EventPayload> = {}): EventPayload {
  return {
    eventId: '11111111-1111-4111-8111-111111111111',
    intent: 'draft',
    title: '新春桌球體驗營',
    description: '',
    location: '',
    startAt: '2026-12-20T02:00:00.000Z',
    endAt: '2026-12-20T04:00:00.000Z',
    hostMemberIds: ['m1'],
    capacity: 12,
    maxPerSignup: 5,
    waitlistEnabled: true,
    fee: 500,
    paymentMethod: 'transfer',
    holdHours: 24,
    noRefundDays: 3,
    refundNote: '',
    signupCloseAt: null,
    notifyNewSignup: false,
    questions: [],
    ...over,
  }
}

describe('台灣時間的日期＋時間欄位', () => {
  it('台灣 2026-12-20 10:00 → UTC 02:00，不受執行環境時區影響', () => {
    expect(taipeiLocalToIso('2026-12-20', '10:00')).toBe('2026-12-20T02:00:00.000Z')
    expect(isoToTaipeiLocal('2026-12-20T02:00:00.000Z')).toEqual({
      date: '2026-12-20',
      time: '10:00',
    })
  })
  it('格式不對、日期不存在回 null', () => {
    expect(taipeiLocalToIso('', '10:00')).toBeNull()
    expect(taipeiLocalToIso('2026-02-30', '10:00')).toBeNull()
    expect(taipeiLocalToIso('2026-12-20', '24:00')).toBeNull()
    expect(taipeiLocalToIso('2026-12-20', '')).toBeNull()
  })
})

describe('新活動的預設值（規格 §5.1）', () => {
  it('開始＝下週同一天 10:00、結束＝開始後 2 小時；帶活動的教練預設自己', () => {
    const v = defaultEventFormValues(NOW, 'me')
    expect(v.startDate).toBe('2026-12-09')
    expect(v.startTime).toBe('10:00')
    expect(v.endDate).toBe('2026-12-09')
    expect(v.endTime).toBe('12:00')
    expect(v.hostMemberIds).toEqual(['me'])
    expect(v.capacity).toBe('10')
    expect(v.maxPerSignup).toBe('5')
    expect(v.waitlistEnabled).toBe(true)
    expect(v.fee).toBe('0')
    expect(v.paymentMethod).toBe('transfer')
    expect(v.holdHours).toBe(24)
    expect(v.noRefundDays).toBe('3')
    expect(v.refundNote).toBe(defaultRefundNote('transfer'))
    expect(v.notifyNewSignup).toBe(false)
  })
  it('台灣已經過午夜（UTC 還是前一天）時，用台灣的日期算下週', () => {
    const v = defaultEventFormValues(new Date('2026-12-01T16:30:00Z'), 'me') // 台灣 12/02 00:30
    expect(v.startDate).toBe('2026-12-09')
  })
})

describe('表單 → 送出內容', () => {
  it('數字欄位不是整數時變成 NaN，由檢查擋下', () => {
    const v = { ...defaultEventFormValues(NOW, 'me'), capacity: '1.5', fee: '' }
    const p = formToPayload('e', 'draft', v, [])
    expect(Number.isNaN(p.capacity)).toBe(true)
    expect(Number.isNaN(p.fee)).toBe(true)
  })
  it('報名截止：兩格都空＝沒設定（null）；只填一格＝填錯（空字串）', () => {
    const v = defaultEventFormValues(NOW, 'me')
    expect(formToPayload('e', 'draft', v, []).signupCloseAt).toBeNull()
    expect(
      formToPayload('e', 'draft', { ...v, signupCloseDate: '2026-12-08' }, []).signupCloseAt,
    ).toBe('')
  })
  it('費用 0 一律存免費、補充文字存空白；有費用照選的方式', () => {
    expect(storedPaymentMethod({ fee: 0, paymentMethod: 'onsite' })).toBe('free')
    expect(storedPaymentMethod({ fee: 1, paymentMethod: 'onsite' })).toBe('onsite')
    expect(storedRefundNote({ fee: 0, refundNote: 'x' })).toBe('')
    expect(storedRefundNote({ fee: 1, refundNote: 'x' })).toBe('x')
  })
})

describe('eventPayloadIssues：活動欄位', () => {
  it('合法的內容沒有錯誤', () => {
    expect(eventPayloadIssues(payload(), CTX)).toEqual({})
  })
  it('活動名稱 0 字、全空白被擋；60 字可以、61 字被擋', () => {
    expect(eventPayloadIssues(payload({ title: '' }), CTX).title).toBe('請填活動名稱')
    expect(eventPayloadIssues(payload({ title: '   ' }), CTX).title).toBe('請填活動名稱')
    expect(
      eventPayloadIssues(payload({ title: '字'.repeat(EVENT_TITLE_MAX) }), CTX).title,
    ).toBeUndefined()
    expect(
      eventPayloadIssues(payload({ title: '字'.repeat(EVENT_TITLE_MAX + 1) }), CTX).title,
    ).toBe('活動名稱請在 60 字以內')
  })
  it('結束要晚於開始（相等被擋）', () => {
    const i = eventPayloadIssues(payload({ endAt: '2026-12-20T02:00:00.000Z' }), CTX)
    expect(i.endAt).toBe('結束時間要晚於開始時間')
  })
  it('時間填錯（空字串）被擋', () => {
    const i = eventPayloadIssues(payload({ startAt: '', endAt: '' }), CTX)
    expect(i.startAt).toBe('請填開始的日期與時間')
    expect(i.endAt).toBe('請填結束的日期與時間')
  })
  it('新活動的開始要在未來：等於現在被擋、晚 1 分鐘可以', () => {
    const atNow = eventPayloadIssues(
      payload({ startAt: NOW.toISOString(), endAt: '2026-12-20T04:00:00.000Z' }),
      CTX,
    )
    expect(atNow.startAt).toBe('開始時間要在未來')
    const later = new Date(NOW.getTime() + 60_000).toISOString()
    expect(eventPayloadIssues(payload({ startAt: later }), CTX).startAt).toBeUndefined()
  })
  it('編輯已經開始過的活動、沒改開始時間時，不要求開始在未來', () => {
    const past = '2026-11-01T02:00:00.000Z'
    const i = eventPayloadIssues(payload({ startAt: past, endAt: '2026-11-01T04:00:00.000Z' }), {
      ...CTX,
      originalStartAt: past,
    })
    expect(i.startAt).toBeUndefined()
  })
  it('帶活動的教練至少一位', () => {
    expect(eventPayloadIssues(payload({ hostMemberIds: [] }), CTX).hostMemberIds).toBe(
      '請至少選一位帶活動的教練',
    )
  })
  it('名額上限 0 被擋、1 可以、500 可以、501 被擋', () => {
    const cap = (n: number) =>
      eventPayloadIssues(payload({ capacity: n, maxPerSignup: 1 }), CTX).capacity
    expect(cap(0)).toBe('名額上限請填 1～500')
    expect(cap(1)).toBeUndefined()
    expect(cap(EVENT_CAPACITY_MAX)).toBeUndefined()
    expect(cap(EVENT_CAPACITY_MAX + 1)).toBe('名額上限請填 1～500')
    expect(cap(Number.NaN)).toBe('名額上限請填 1～500')
  })
  it('名額上限不可低於已佔名額：佔 8 時 7 被擋、8 可以', () => {
    const ctx = { ...CTX, seatsTaken: 8 }
    expect(eventPayloadIssues(payload({ capacity: 7 }), ctx).capacity).toBe(
      '名額上限不能比已報名的人數少（目前已佔 8）',
    )
    expect(eventPayloadIssues(payload({ capacity: 8 }), ctx).capacity).toBeUndefined()
  })
  it('每筆最多幾人：0 被擋、等於名額上限可以、超過名額上限被擋並寫出上限', () => {
    const m = (n: number) =>
      eventPayloadIssues(payload({ capacity: 12, maxPerSignup: n }), CTX).maxPerSignup
    expect(m(0)).toBe('每筆最多幾人請填 1 以上的整數')
    expect(m(1)).toBeUndefined()
    expect(m(12)).toBeUndefined()
    expect(m(13)).toBe('不能超過名額上限 12')
  })
  it('費用 -1 被擋、0 與 999999 可以、1000000 被擋', () => {
    const f = (n: number) => eventPayloadIssues(payload({ fee: n }), CTX).fee
    expect(f(-1)).toBeDefined()
    expect(f(0)).toBeUndefined()
    expect(f(EVENT_FEE_MAX)).toBeUndefined()
    expect(f(EVENT_FEE_MAX + 1)).toBeDefined()
  })
  it('保留時數只能是共用清單的選項', () => {
    expect(eventPayloadIssues(payload({ holdHours: 24 }), CTX).holdHours).toBeUndefined()
    expect(eventPayloadIssues(payload({ holdHours: 5 }), CTX).holdHours).toBe('請選名額保留時間')
  })
  it('幾天內不退費 -1 被擋、0 與 30 可以、31 被擋', () => {
    const d = (n: number) => eventPayloadIssues(payload({ noRefundDays: n }), CTX).noRefundDays
    expect(d(-1)).toBeDefined()
    expect(d(0)).toBeUndefined()
    expect(d(NO_REFUND_DAYS_MAX)).toBeUndefined()
    expect(d(NO_REFUND_DAYS_MAX + 1)).toBe('請填 0～30 天')
  })
  it('補充文字 500 字可以、501 字被擋', () => {
    expect(
      eventPayloadIssues(payload({ refundNote: 'a'.repeat(REFUND_NOTE_MAX) }), CTX).refundNote,
    ).toBeUndefined()
    expect(
      eventPayloadIssues(payload({ refundNote: 'a'.repeat(REFUND_NOTE_MAX + 1) }), CTX).refundNote,
    ).toBeDefined()
  })
  it('報名截止：等於活動開始可以、晚 1 分鐘被擋、填錯被擋', () => {
    const start = '2026-12-20T02:00:00.000Z'
    expect(eventPayloadIssues(payload({ signupCloseAt: start }), CTX).signupCloseAt).toBeUndefined()
    expect(
      eventPayloadIssues(payload({ signupCloseAt: '2026-12-20T02:01:00.000Z' }), CTX).signupCloseAt,
    ).toBe('報名截止不可晚於活動開始')
    expect(eventPayloadIssues(payload({ signupCloseAt: '' }), CTX).signupCloseAt).toBeDefined()
  })
})

describe('eventPayloadIssues：題目', () => {
  it('題目超過 30 題被擋、剛好 30 題可以', () => {
    const q = (n: number) =>
      Array.from({ length: n }, () =>
        questionToPayload({ ...newEditableQuestion('short_text', makeId), label: '題' }),
      )
    expect(
      eventPayloadIssues(payload({ questions: q(QUESTION_LIMIT) }), CTX).questions,
    ).toBeUndefined()
    expect(eventPayloadIssues(payload({ questions: q(QUESTION_LIMIT + 1) }), CTX).questions).toBe(
      '每場活動最多 30 題',
    )
  })
  it('每一題的錯誤掛在那一題的欄位底下', () => {
    const blank = newEditableQuestion('single', makeId)
    const i = eventPayloadIssues(payload({ questions: [questionToPayload(blank)] }), CTX)
    expect(i[`questions.${blank.id}.label`]).toBe('請填題目')
    expect(i[`questions.${blank.id}.options`]).toBe('每個選項請填 1～50 字')
  })
  it('選項重複、用「其他：」開頭被擋', () => {
    const q = newEditableQuestion('multi', makeId)
    q.label = '想加強哪些？'
    q.options = [
      { key: 'a', text: '發球', original: false },
      { key: 'b', text: '發球', original: false },
    ]
    expect(
      eventPayloadIssues(payload({ questions: [questionToPayload(q)] }), CTX)[
        `questions.${q.id}.options`
      ],
    ).toBe('選項不能重複')
    q.options = [
      { key: 'a', text: '發球', original: false },
      { key: 'b', text: '其他：反手', original: false },
    ]
    expect(
      eventPayloadIssues(payload({ questions: [questionToPayload(q)] }), CTX)[
        `questions.${q.id}.options`
      ],
    ).toContain('不能用「其他：」開頭')
  })
  it('線性刻度存成 settings 的最小最大與兩端文字', () => {
    const q = {
      ...newEditableQuestion('scale', makeId),
      label: '程度',
      minLabel: ' 完全沒打過 ',
      maxLabel: '',
    }
    expect(questionToPayload(q).settings).toEqual({ min: 1, max: 5, min_label: '完全沒打過' })
    expect(eventPayloadIssues(payload({ questions: [questionToPayload(q)] }), CTX)).toEqual({})
  })
  it('非選項題不送選項、不可開「其他」', () => {
    const q = { ...newEditableQuestion('number', makeId), label: '幾年', allow_other: true }
    const p = questionToPayload(q)
    expect(p.options).toEqual([])
    expect(p.allow_other).toBe(false)
  })
})

describe('eventEditRules：哪些欄位可改、有哪些按鈕', () => {
  it('新活動：可以儲存草稿與開放報名；沒有鎖住的欄位', () => {
    const r = eventEditRules({ status: null, hasSignups: false, purged: false })
    expect(r.submitIntents).toEqual(['draft', 'open'])
    expect(r.statusActions).toEqual([])
    expect(r.feeLocked || r.paymentMethodLocked || r.noRefundDaysLocked).toBe(false)
    expect(r.readOnly).toBe(false)
  })
  it('草稿（沒有報名）：可以刪除', () => {
    const r = eventEditRules({ status: 'draft', hasSignups: false, purged: false })
    expect(r.submitIntents).toEqual(['draft', 'open'])
    expect(r.statusActions).toEqual(['delete'])
  })
  it('開放報名：儲存＋停止報名；有人報名後費用、付款方式、不退費天數鎖住並說明原因', () => {
    const r = eventEditRules({ status: 'open', hasSignups: true, purged: false })
    expect(r.submitIntents).toEqual(['save'])
    expect(r.statusActions).toEqual(['close'])
    expect(r.feeLocked && r.paymentMethodLocked && r.noRefundDaysLocked).toBe(true)
    expect(r.lockReason).toBe(LOCK_REASON)
  })
  it('開放報名但還沒有人報名：不鎖', () => {
    const r = eventEditRules({ status: 'open', hasSignups: false, purged: false })
    expect(r.feeLocked).toBe(false)
    expect(r.lockReason).toBeNull()
  })
  it('停止報名：儲存＋重新開放', () => {
    expect(
      eventEditRules({ status: 'closed', hasSignups: true, purged: false }).statusActions,
    ).toEqual(['reopen'])
  })
  it('已取消、個資已刪除：整頁唯讀、沒有任何按鈕', () => {
    const c = eventEditRules({ status: 'cancelled', hasSignups: true, purged: false })
    expect(c.readOnly).toBe(true)
    expect(c.readOnlyReason).toBe(CANCELLED_REASON)
    expect(c.submitIntents).toEqual([])
    expect(c.statusActions).toEqual([])
    const p = eventEditRules({ status: 'closed', hasSignups: false, purged: true })
    expect(p.readOnly).toBe(true)
    expect(p.readOnlyReason).toBe(PURGED_REASON)
  })
  it('intentAllowed：草稿只能存草稿或開放；開放／停止只能儲存；已取消都不行', () => {
    expect(intentAllowed(null, 'open')).toBe(true)
    expect(intentAllowed('draft', 'save')).toBe(false)
    expect(intentAllowed('open', 'draft')).toBe(false)
    expect(intentAllowed('closed', 'save')).toBe(true)
    expect(intentAllowed('cancelled', 'save')).toBe(false)
  })
})

describe('questionRules：這一題哪些動作可做', () => {
  const saved = { persisted: true }
  const fresh = { persisted: false }
  it('沒有人報名：題型可改、可以刪、選項可刪可改', () => {
    const r = questionRules(saved, false)
    expect(r.kindLocked).toBe(false)
    expect(r.canDelete).toBe(true)
    expect(r.optionLocked({ key: 'a', text: '葷', original: true })).toBe(false)
    expect(r.lockReason).toBeNull()
  })
  it('有人報名、已存的題目：題型鎖住、不可刪（只能停用）、原本的選項不可刪改、新加的選項可以', () => {
    const r = questionRules(saved, true)
    expect(r.kindLocked).toBe(true)
    expect(r.canDelete).toBe(false)
    expect(r.optionLocked({ key: 'a', text: '葷', original: true })).toBe(true)
    expect(r.optionLocked({ key: 'b', text: '蛋奶素', original: false })).toBe(false)
    expect(r.lockReason).toContain('停用')
  })
  it('有人報名後才新加的題目：不受限', () => {
    const r = questionRules(fresh, true)
    expect(r.kindLocked).toBe(false)
    expect(r.canDelete).toBe(true)
  })
})

describe('題目的編輯小工具', () => {
  it('資料庫的題目 → 編輯中：選項都標成原本就有的、刻度設定帶回來', () => {
    const q = questionRowToEditable(
      {
        id: 'q1',
        label: '程度',
        help_text: '',
        kind: 'scale',
        is_required: true,
        options: [],
        allow_other: false,
        settings: { min: 0, max: 7, min_label: '低', max_label: '高' },
        is_active: true,
      },
      4,
    )
    expect(q).toMatchObject({
      persisted: true,
      scaleMin: 0,
      scaleMax: 7,
      minLabel: '低',
      answerCount: 4,
    })
    const s = questionRowToEditable(
      {
        id: 'q2',
        label: '葷素',
        help_text: '',
        kind: 'single',
        is_required: false,
        options: ['葷', '素'],
        allow_other: true,
        settings: {},
        is_active: true,
      },
      0,
    )
    expect(s.options.every((o) => o.original)).toBe(true)
  })
  it('換題型：換成選項題補到兩格；換成非選項題清掉選項與「其他」', () => {
    const t = newEditableQuestion('short_text', makeId)
    expect(changeQuestionKind(t, 'dropdown', makeId).options).toHaveLength(2)
    const m = { ...newEditableQuestion('multi', makeId), allow_other: true }
    const n = changeQuestionKind(m, 'date', makeId)
    expect(n.options).toEqual([])
    expect(n.allow_other).toBe(false)
    expect(changeQuestionKind(m, 'dropdown', makeId).allow_other).toBe(false)
  })
  it('複製這一題：新 id、還沒存、選項都算新的', () => {
    const q = questionRowToEditable(
      {
        id: 'q2',
        label: '葷素',
        help_text: '',
        kind: 'single',
        is_required: false,
        options: ['葷', '素'],
        allow_other: false,
        settings: {},
        is_active: true,
      },
      3,
    )
    const c = duplicateQuestion(q, makeId)
    expect(c.id).not.toBe(q.id)
    expect(c.persisted).toBe(false)
    expect(c.answerCount).toBe(0)
    expect(c.options.map((o) => [o.text, o.original])).toEqual([
      ['葷', false],
      ['素', false],
    ])
  })
  it('上移下移：邊界不動', () => {
    expect(moveItem(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c'])
    expect(moveItem(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c'])
    expect(moveItem(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c'])
  })
  it('摘要：題型、必填、選項數（含「其他」）', () => {
    const q = { ...newEditableQuestion('single', makeId), is_required: true, allow_other: true }
    expect(questionSummary(q)).toBe('單選・必填・3 個選項（含「其他」）')
    expect(questionSummary(newEditableQuestion('scale', makeId))).toBe('線性刻度 1～5・非必填')
    expect(questionSummary(newEditableQuestion('number', makeId))).toBe('數字・非必填')
  })
  it('每題的回答數：空的回答不算', () => {
    expect(
      answerCountsByQuestion([
        { answers: { a: '葷', b: '' } },
        { answers: { a: '素', b: [] } },
        { answers: { b: ['發球'] } },
        { answers: null },
      ]),
    ).toEqual({ a: 2, b: 1 })
  })
})

describe('時間改了、撞期檢查', () => {
  const original = {
    startAt: '2026-12-20T02:00:00.000Z',
    endAt: '2026-12-20T04:00:00.000Z',
    hostMemberIds: ['m1'],
  }
  it('新活動一律查', () => {
    expect(needsConflictCheck(null, original)).toBe(true)
  })
  it('時間、帶活動的教練都沒改：不查；同一時間點不同寫法也算沒改', () => {
    expect(
      needsConflictCheck(original, { ...original, startAt: '2026-12-20T10:00:00+08:00' }),
    ).toBe(false)
    expect(timeChanged(original, original)).toBe(false)
  })
  it('時間改了、教練換了或多了：要查', () => {
    expect(needsConflictCheck(original, { ...original, endAt: '2026-12-20T05:00:00.000Z' })).toBe(
      true,
    )
    expect(needsConflictCheck(original, { ...original, hostMemberIds: ['m2'] })).toBe(true)
    expect(needsConflictCheck(original, { ...original, hostMemberIds: ['m1', 'm2'] })).toBe(true)
  })
  it('時間填錯時不顯示「時間已更改」的提醒', () => {
    expect(timeChanged(original, { ...original, startAt: '' })).toBe(false)
  })
})

describe('每個入口要不要查撞期（conflictCheckNeeded）', () => {
  const original = {
    startAt: '2026-12-20T02:00:00.000Z',
    endAt: '2026-12-20T04:00:00.000Z',
    hostMemberIds: ['m1'],
  }
  const sameTime = { ...original, startAt: '2026-12-20T10:00:00+08:00' }
  it('新活動存草稿：查', () => {
    expect(conflictCheckNeeded('draft', null, original)).toBe(true)
  })
  it('新活動直接開放報名：查', () => {
    expect(conflictCheckNeeded('open', null, original)).toBe(true)
  })
  it('編輯時改了時間：存草稿、開放報名、儲存都查', () => {
    const moved = { ...original, endAt: '2026-12-20T05:00:00.000Z' }
    for (const action of ['draft', 'open', 'save'] as const)
      expect(conflictCheckNeeded(action, original, moved)).toBe(true)
  })
  it('編輯時改了帶活動的教練：存草稿、開放報名、儲存都查', () => {
    const hosts = { ...original, hostMemberIds: ['m1', 'm2'] }
    for (const action of ['draft', 'open', 'save'] as const)
      expect(conflictCheckNeeded(action, original, hosts)).toBe(true)
  })
  it('草稿沒改時間與教練，按「開放報名」：查', () => {
    expect(conflictCheckNeeded('open', original, sameTime)).toBe(true)
  })
  it('重新開放（編輯頁、名單頁）：用資料庫現存的時間與教練查', () => {
    expect(conflictCheckNeeded('reopen', original, original)).toBe(true)
  })
  it('停止報名：不查', () => {
    expect(conflictCheckNeeded('close', original, original)).toBe(false)
  })
  it('草稿存草稿、時間與教練沒改：不查', () => {
    expect(conflictCheckNeeded('draft', original, sameTime)).toBe(false)
  })
  it('已開放的活動只改名稱等其他欄位（儲存）：不查', () => {
    expect(conflictCheckNeeded('save', original, sameTime)).toBe(false)
  })
})

describe('其他', () => {
  it('換付款方式：還是預設文字就跟著換、教練改過的保留', () => {
    expect(refundNoteAfterMethodChange(defaultRefundNote('transfer'), 'transfer', 'onsite')).toBe(
      defaultRefundNote('onsite'),
    )
    expect(refundNoteAfterMethodChange('', 'onsite', 'transfer')).toBe(
      defaultRefundNote('transfer'),
    )
    expect(refundNoteAfterMethodChange('我自己寫的', 'transfer', 'onsite')).toBe('我自己寫的')
  })
  it('已存在的活動 → 表單：免費活動的補充文字帶預設', () => {
    const v = eventRowToFormValues({
      title: 'x',
      description: '',
      location: '',
      start_at: '2026-12-20T02:00:00Z',
      end_at: '2026-12-20T04:00:00Z',
      host_member_ids: ['m1'],
      capacity: 10,
      max_per_signup: 5,
      waitlist_enabled: true,
      fee: 0,
      payment_method: 'free',
      transfer_hold_hours: 24,
      no_refund_days: 3,
      refund_note: '',
      signup_close_at: '2026-12-19T14:00:00Z',
      notify_new_signup: true,
    })
    expect(v.paymentMethod).toBe('transfer')
    expect(v.refundNote).toBe(defaultRefundNote('transfer'))
    expect(v.signupCloseDate).toBe('2026-12-19')
    expect(v.signupCloseTime).toBe('22:00')
  })
  it('個資刪除後的統計句子；沒有統計回空陣列', () => {
    const lines = purgeSummaryLines({
      signups_active: 9,
      people_active: 11,
      paid_count: 8,
      paid_amount: 4000,
      waitlisted: 1,
      expired: 2,
      cancelled: 3,
      refunded: 1,
      not_refunded: 0,
      refund_pending: 1,
    })
    expect(lines[0]).toBe('正式報名 9 筆，共 11 人')
    expect(lines[1]).toBe('已收款 8 筆，共 NT$ 4,000')
    expect(purgeSummaryLines(null)).toEqual([])
  })
})
