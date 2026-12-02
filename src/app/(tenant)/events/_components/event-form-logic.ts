// src/app/(tenant)/events/_components/event-form-logic.ts
// 建立／編輯活動表單的純函式（規格 §5.1、§5.2、§5.10、Review Focus 10）。
// 不碰資料庫、不碰畫面；伺服器端動作與瀏覽器端表單共用同一套檢查與鎖定規則。
// 數字上限、選項清單、用語一律取自 src/lib/events/，這裡不另寫一份。
import {
  CHOICE_OPTIONS_MAX,
  DROPDOWN_OPTIONS_MAX,
  EVENT_CAPACITY_DEFAULT,
  EVENT_CAPACITY_MAX,
  EVENT_CAPACITY_MIN,
  EVENT_DESCRIPTION_MAX,
  EVENT_FEE_MAX,
  EVENT_LOCATION_MAX,
  EVENT_TITLE_MAX,
  HOLD_HOURS_DEFAULT,
  HOLD_HOURS_OPTIONS,
  MAX_PER_SIGNUP_DEFAULT,
  MAX_PER_SIGNUP_MIN,
  NO_REFUND_DAYS_DEFAULT,
  NO_REFUND_DAYS_MAX,
  NUMBER_ANSWER_MAX,
  PARAGRAPH_MAX,
  QUESTION_KIND_LABEL,
  QUESTION_LIMIT,
  REFUND_NOTE_MAX,
  SCALE_MAX_MAX,
  SCALE_MAX_MIN,
  SHORT_TEXT_MAX,
  type EventStatus,
  type QuestionKind,
} from '@/lib/events/event-terms'
import { EVENT_RPC_ERROR_MESSAGE as EVENT_MSG } from '@/lib/events/event-rpc-errors'
import { charLength, QuestionInputSchema } from '@/lib/events/questions'
import { defaultRefundNote } from '@/lib/events/refund-text'
import { taipeiDateKey, taipeiDayStart, taipeiParts } from '@/lib/taipei-time'

const HOUR_MS = 3600 * 1000
const DAY_MS = 24 * HOUR_MS

// ---------- 頁面傳給畫面元件的資料型別 ----------

/** 帶活動的教練的選項 */
export type HostOption = { id: string; label: string }

/** 收款帳號摘要（表單上只顯示帳號末 4 碼） */
export type PaymentSummary = {
  bankName: string
  bankCode: string
  accountLast4: string
  accountName: string
}

/** 撞到的一筆預約 */
export type BookingConflict = {
  bookingId: string
  startAt: string
  endAt: string
  serviceName: string | null
  customerName: string | null
  hostMemberId: string
}

// ---------- 題型說明（新增題目時的選單；數字一律取自共用常數） ----------

export const QUESTION_KIND_HINT: Record<QuestionKind, string> = {
  short_text: `一行文字，最多 ${SHORT_TEXT_MAX} 字`,
  paragraph: `多行文字，最多 ${PARAGRAPH_MAX} 字`,
  single: '選一個，可以加「其他」',
  multi: '可以選好幾個，可以加「其他」',
  dropdown: `選一個，選項很多時用（最多 ${DROPDOWN_OPTIONS_MAX} 個）`,
  scale: '例如 1～5 選一個',
  date: '選一天',
  time: '選幾點幾分',
  number: `只能填整數（0～${NUMBER_ANSWER_MAX.toLocaleString('en-US')}）`,
}

export function isChoiceKind(kind: QuestionKind): boolean {
  return kind === 'single' || kind === 'multi' || kind === 'dropdown'
}

export function allowsOther(kind: QuestionKind): boolean {
  return kind === 'single' || kind === 'multi'
}

export function optionsMaxFor(kind: QuestionKind): number {
  return kind === 'dropdown' ? DROPDOWN_OPTIONS_MAX : CHOICE_OPTIONS_MAX
}

// ---------- 台灣時間的日期＋時間欄位 ----------

/** 「2026-12-20」＋「10:00」（台灣時間）→ ISO 字串；格式不對或日期不存在回 null */
export function taipeiLocalToIso(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null
  let dayStart: Date
  try {
    dayStart = taipeiDayStart(date)
  } catch {
    return null
  }
  const [h, m] = time.split(':').map(Number) as [number, number]
  return new Date(dayStart.getTime() + h * HOUR_MS + m * 60_000).toISOString()
}

/** ISO 字串 → 台灣時間的日期與時間欄位值 */
export function isoToTaipeiLocal(iso: string): { date: string; time: string } {
  const p = taipeiParts(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return { date: taipeiDateKey(iso), time: `${pad(p.hour)}:${pad(p.minute)}` }
}

/** 預設時間（規格 §5.1）：開始＝下週同一天 10:00（台灣時間），結束＝開始後 2 小時 */
export function defaultEventTimes(now: Date): { startAt: string; endAt: string } {
  const start = taipeiDayStart(taipeiDateKey(now)).getTime() + 7 * DAY_MS + 10 * HOUR_MS
  return {
    startAt: new Date(start).toISOString(),
    endAt: new Date(start + 2 * HOUR_MS).toISOString(),
  }
}

// ---------- 表單狀態 ----------

/** 付款方式的選擇（費用是 0 時一律存成免費，這一欄不顯示） */
export type PaidMethod = 'transfer' | 'onsite'

/** 表單欄位（輸入框都是字串，送出前再轉數字） */
export type EventFormValues = {
  title: string
  description: string
  location: string
  startDate: string
  startTime: string
  endDate: string
  endTime: string
  hostMemberIds: string[]
  capacity: string
  maxPerSignup: string
  waitlistEnabled: boolean
  fee: string
  paymentMethod: PaidMethod
  holdHours: number
  noRefundDays: string
  refundNote: string
  /** 空字串＝沒有另外設定（＝活動開始時間） */
  signupCloseDate: string
  signupCloseTime: string
  notifyNewSignup: boolean
}

/** 一個選項；original＝這一題存進資料庫時就有的選項（有人報名後不可刪、不可改字） */
export type EditableOption = { key: string; text: string; original: boolean }

/** 編輯中的一題 */
export type EditableQuestion = {
  id: string
  /** 已經存進資料庫 */
  persisted: boolean
  label: string
  help_text: string
  kind: QuestionKind
  is_required: boolean
  options: EditableOption[]
  allow_other: boolean
  scaleMin: 0 | 1
  scaleMax: number
  minLabel: string
  maxLabel: string
  is_active: boolean
  /** 已經有幾筆報名回答了這一題（顯示用） */
  answerCount: number
}

/** 新活動的預設值（規格 §5.1） */
export function defaultEventFormValues(now: Date, selfMemberId: string): EventFormValues {
  const { startAt, endAt } = defaultEventTimes(now)
  const s = isoToTaipeiLocal(startAt)
  const e = isoToTaipeiLocal(endAt)
  const capacity = EVENT_CAPACITY_DEFAULT
  return {
    title: '',
    description: '',
    location: '',
    startDate: s.date,
    startTime: s.time,
    endDate: e.date,
    endTime: e.time,
    hostMemberIds: [selfMemberId],
    capacity: String(capacity),
    maxPerSignup: String(Math.min(MAX_PER_SIGNUP_DEFAULT, capacity)),
    waitlistEnabled: true,
    fee: '0',
    paymentMethod: 'transfer',
    holdHours: HOLD_HOURS_DEFAULT,
    noRefundDays: String(NO_REFUND_DAYS_DEFAULT),
    refundNote: defaultRefundNote('transfer'),
    signupCloseDate: '',
    signupCloseTime: '',
    notifyNewSignup: false,
  }
}

/** 已存在的活動 → 表單欄位 */
export type EventRowForForm = {
  title: string
  description: string
  location: string
  start_at: string
  end_at: string
  host_member_ids: string[]
  capacity: number
  max_per_signup: number
  waitlist_enabled: boolean
  fee: number
  payment_method: string
  transfer_hold_hours: number
  no_refund_days: number
  refund_note: string
  signup_close_at: string | null
  notify_new_signup: boolean
}

export function eventRowToFormValues(row: EventRowForForm): EventFormValues {
  const s = isoToTaipeiLocal(row.start_at)
  const e = isoToTaipeiLocal(row.end_at)
  const c = row.signup_close_at ? isoToTaipeiLocal(row.signup_close_at) : null
  const fee = Number(row.fee)
  const method: PaidMethod = row.payment_method === 'onsite' ? 'onsite' : 'transfer'
  return {
    title: row.title,
    description: row.description,
    location: row.location,
    startDate: s.date,
    startTime: s.time,
    endDate: e.date,
    endTime: e.time,
    hostMemberIds: [...row.host_member_ids],
    capacity: String(row.capacity),
    maxPerSignup: String(row.max_per_signup),
    waitlistEnabled: row.waitlist_enabled,
    fee: String(fee),
    paymentMethod: method,
    holdHours: row.transfer_hold_hours,
    noRefundDays: String(row.no_refund_days),
    // 免費活動存的是空字串；之後改成收費時帶入預設文字
    refundNote: fee === 0 ? defaultRefundNote(method) : row.refund_note,
    signupCloseDate: c?.date ?? '',
    signupCloseTime: c?.time ?? '',
    notifyNewSignup: row.notify_new_signup,
  }
}

/** 資料庫的題目 → 編輯中的題目 */
export type QuestionRowForForm = {
  id: string
  label: string
  help_text: string
  kind: string
  is_required: boolean
  options: unknown
  allow_other: boolean
  settings: unknown
  is_active: boolean
}

function settingNumber(settings: unknown, key: string): number | null {
  if (!settings || typeof settings !== 'object') return null
  const raw = (settings as Record<string, unknown>)[key]
  const n = typeof raw === 'string' ? Number(raw) : raw
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

function settingText(settings: unknown, key: string): string {
  if (!settings || typeof settings !== 'object') return ''
  const raw = (settings as Record<string, unknown>)[key]
  return typeof raw === 'string' ? raw : ''
}

export function questionRowToEditable(
  row: QuestionRowForForm,
  answerCount: number,
): EditableQuestion {
  const options = Array.isArray(row.options)
    ? row.options.filter((o): o is string => typeof o === 'string')
    : []
  const min = settingNumber(row.settings, 'min')
  return {
    id: row.id,
    persisted: true,
    label: row.label,
    help_text: row.help_text,
    kind: row.kind as QuestionKind,
    is_required: row.is_required,
    options: options.map((text, i) => ({ key: `${row.id}-${i}`, text, original: true })),
    allow_other: row.allow_other,
    scaleMin: min === 0 ? 0 : 1,
    scaleMax: settingNumber(row.settings, 'max') ?? 5,
    minLabel: settingText(row.settings, 'min_label'),
    maxLabel: settingText(row.settings, 'max_label'),
    is_active: row.is_active,
    answerCount,
  }
}

/** 新的一題（選題型後） */
export function newEditableQuestion(kind: QuestionKind, makeId: () => string): EditableQuestion {
  return {
    id: makeId(),
    persisted: false,
    label: '',
    help_text: '',
    kind,
    is_required: false,
    options: isChoiceKind(kind)
      ? [
          { key: makeId(), text: '', original: false },
          { key: makeId(), text: '', original: false },
        ]
      : [],
    allow_other: false,
    scaleMin: 1,
    scaleMax: 5,
    minLabel: '',
    maxLabel: '',
    is_active: true,
    answerCount: 0,
  }
}

/** 換題型：選項題至少留兩格、非選項題清掉選項；只有單選多選可以有「其他」 */
export function changeQuestionKind(
  q: EditableQuestion,
  kind: QuestionKind,
  makeId: () => string,
): EditableQuestion {
  let options = isChoiceKind(kind) ? q.options : []
  while (isChoiceKind(kind) && options.length < 2) {
    options = [...options, { key: makeId(), text: '', original: false }]
  }
  return { ...q, kind, options, allow_other: allowsOther(kind) ? q.allow_other : false }
}

/** 複製這一題：新的 id、還沒存、沒有回答；選項都算新的 */
export function duplicateQuestion(q: EditableQuestion, makeId: () => string): EditableQuestion {
  return {
    ...q,
    id: makeId(),
    persisted: false,
    answerCount: 0,
    options: q.options.map((o) => ({ key: makeId(), text: o.text, original: false })),
  }
}

/** 陣列裡第 index 個往上（-1）或往下（+1）移一格；超出邊界不動 */
export function moveItem<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return [...list]
  const next = [...list]
  const [item] = next.splice(index, 1)
  next.splice(target, 0, item as T)
  return next
}

/** 一題的摘要，例：「單選・必填・3 個選項（含「其他」）」「線性刻度 1～5・必填」 */
export function questionSummary(q: EditableQuestion): string {
  const parts: string[] = []
  if (q.kind === 'scale') parts.push(`${QUESTION_KIND_LABEL.scale} ${q.scaleMin}～${q.scaleMax}`)
  else parts.push(QUESTION_KIND_LABEL[q.kind])
  parts.push(q.is_required ? '必填' : '非必填')
  if (isChoiceKind(q.kind)) {
    const n = q.options.length + (q.allow_other ? 1 : 0)
    parts.push(`${n} 個選項${q.allow_other ? '（含「其他」）' : ''}`)
  }
  return parts.join('・')
}

// ---------- 送給伺服器的內容 ----------

export type QuestionPayload = {
  id: string
  label: string
  help_text: string
  kind: QuestionKind
  is_required: boolean
  options: string[]
  allow_other: boolean
  settings: Record<string, unknown>
  is_active: boolean
}

export type SaveIntent = 'draft' | 'open' | 'save'

export type EventPayload = {
  eventId: string
  intent: SaveIntent
  title: string
  description: string
  location: string
  /** 時間欄位填錯時是空字串 */
  startAt: string
  endAt: string
  hostMemberIds: string[]
  capacity: number
  maxPerSignup: number
  waitlistEnabled: boolean
  fee: number
  paymentMethod: PaidMethod
  holdHours: number
  noRefundDays: number
  refundNote: string
  /** null＝沒有另外設定；填錯時是空字串 */
  signupCloseAt: string | null
  notifyNewSignup: boolean
  questions: QuestionPayload[]
}

/** 數字欄位：空白或不是整數回 NaN（由檢查擋下） */
function toInt(text: string): number {
  const t = text.trim()
  if (!/^-?\d+$/.test(t)) return Number.NaN
  return Number(t)
}

export function questionToPayload(q: EditableQuestion): QuestionPayload {
  const settings: Record<string, unknown> = {}
  if (q.kind === 'scale') {
    settings.min = q.scaleMin
    settings.max = q.scaleMax
    if (q.minLabel.trim()) settings.min_label = q.minLabel.trim()
    if (q.maxLabel.trim()) settings.max_label = q.maxLabel.trim()
  }
  return {
    id: q.id,
    label: q.label,
    help_text: q.help_text,
    kind: q.kind,
    is_required: q.is_required,
    options: isChoiceKind(q.kind) ? q.options.map((o) => o.text) : [],
    allow_other: allowsOther(q.kind) ? q.allow_other : false,
    settings,
    is_active: q.is_active,
  }
}

export function formToPayload(
  eventId: string,
  intent: SaveIntent,
  v: EventFormValues,
  questions: readonly EditableQuestion[],
): EventPayload {
  const hasClose = v.signupCloseDate !== '' || v.signupCloseTime !== ''
  return {
    eventId,
    intent,
    title: v.title,
    description: v.description,
    location: v.location,
    startAt: taipeiLocalToIso(v.startDate, v.startTime) ?? '',
    endAt: taipeiLocalToIso(v.endDate, v.endTime) ?? '',
    hostMemberIds: v.hostMemberIds,
    capacity: toInt(v.capacity),
    maxPerSignup: toInt(v.maxPerSignup),
    waitlistEnabled: v.waitlistEnabled,
    fee: toInt(v.fee),
    paymentMethod: v.paymentMethod,
    holdHours: v.holdHours,
    noRefundDays: toInt(v.noRefundDays),
    refundNote: v.refundNote,
    signupCloseAt: hasClose ? (taipeiLocalToIso(v.signupCloseDate, v.signupCloseTime) ?? '') : null,
    notifyNewSignup: v.notifyNewSignup,
    questions: questions.map(questionToPayload),
  }
}

/** 存進資料庫的付款方式：費用 0 一律是免費（與 events_fee_payment_check 一致） */
export function storedPaymentMethod(p: Pick<EventPayload, 'fee' | 'paymentMethod'>) {
  return p.fee === 0 ? ('free' as const) : p.paymentMethod
}

/** 存進資料庫的取消與退費補充文字：免費活動不顯示這一欄，存空字串 */
export function storedRefundNote(p: Pick<EventPayload, 'fee' | 'refundNote'>): string {
  return p.fee === 0 ? '' : p.refundNote
}

// ---------- 檢查 ----------

export type ValidationContext = {
  now: Date
  /** 編輯時原本的開始時間；新活動是 null。開始時間沒改時不要求「在未來」 */
  originalStartAt: string | null
  /** 已佔名額；名額上限不可低於它（規格 §5.10） */
  seatsTaken: number
}

/** 欄位 → 錯誤訊息。題目的鍵是「questions.<題目 id>.<欄位>」；整份題目的是「questions」 */
export type FieldIssues = Record<string, string>

const trimmed = (s: string) => s.replace(/^\s+|\s+$/g, '')

/**
 * 表單檢查（規格 §5.1、§5.2）。瀏覽器端送出前、伺服器端寫入前各跑一次。
 * 資料庫的檢查仍是最後一道；這裡讓畫面能在欄位下方直接說原因。
 */
export function eventPayloadIssues(p: EventPayload, ctx: ValidationContext): FieldIssues {
  const issues: FieldIssues = {}
  const set = (key: string, msg: string) => {
    if (!(key in issues)) issues[key] = msg
  }

  const title = trimmed(p.title)
  if (title === '') set('title', '請填活動名稱')
  else if (charLength(title) > EVENT_TITLE_MAX)
    set('title', `活動名稱請在 ${EVENT_TITLE_MAX} 字以內`)
  if (charLength(p.description) > EVENT_DESCRIPTION_MAX)
    set('description', `說明請在 ${EVENT_DESCRIPTION_MAX} 字以內`)
  if (charLength(p.location) > EVENT_LOCATION_MAX)
    set('location', `地點請在 ${EVENT_LOCATION_MAX} 字以內`)

  const startMs = p.startAt ? new Date(p.startAt).getTime() : Number.NaN
  const endMs = p.endAt ? new Date(p.endAt).getTime() : Number.NaN
  if (Number.isNaN(startMs)) set('startAt', '請填開始的日期與時間')
  if (Number.isNaN(endMs)) set('endAt', '請填結束的日期與時間')
  if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs <= startMs)
    set('endAt', '結束時間要晚於開始時間')
  const startChanged =
    ctx.originalStartAt === null || new Date(ctx.originalStartAt).getTime() !== startMs
  if (!Number.isNaN(startMs) && startChanged && startMs <= ctx.now.getTime())
    set('startAt', '開始時間要在未來')

  if (p.hostMemberIds.length === 0) set('hostMemberIds', EVENT_MSG.HOST_INVALID)

  const capOk =
    Number.isInteger(p.capacity) &&
    p.capacity >= EVENT_CAPACITY_MIN &&
    p.capacity <= EVENT_CAPACITY_MAX
  if (!capOk) set('capacity', `名額上限請填 ${EVENT_CAPACITY_MIN}～${EVENT_CAPACITY_MAX}`)
  else if (p.capacity < ctx.seatsTaken)
    set('capacity', `${EVENT_MSG.CAPACITY_BELOW_TAKEN}（目前已佔 ${ctx.seatsTaken}）`)

  if (!Number.isInteger(p.maxPerSignup) || p.maxPerSignup < MAX_PER_SIGNUP_MIN)
    set('maxPerSignup', `每筆最多幾人請填 ${MAX_PER_SIGNUP_MIN} 以上的整數`)
  else if (capOk && p.maxPerSignup > p.capacity)
    set('maxPerSignup', `不能超過名額上限 ${p.capacity}`)

  if (!Number.isInteger(p.fee) || p.fee < 0 || p.fee > EVENT_FEE_MAX)
    set('fee', `每人費用請填 0～${EVENT_FEE_MAX.toLocaleString('en-US')} 的整數`)
  if (!(HOLD_HOURS_OPTIONS as readonly number[]).includes(p.holdHours))
    set('holdHours', '請選名額保留時間')
  if (
    !Number.isInteger(p.noRefundDays) ||
    p.noRefundDays < 0 ||
    p.noRefundDays > NO_REFUND_DAYS_MAX
  )
    set('noRefundDays', `請填 0～${NO_REFUND_DAYS_MAX} 天`)
  if (charLength(p.refundNote) > REFUND_NOTE_MAX)
    set('refundNote', `補充文字請在 ${REFUND_NOTE_MAX} 字以內`)

  if (p.signupCloseAt !== null) {
    const closeMs = p.signupCloseAt ? new Date(p.signupCloseAt).getTime() : Number.NaN
    if (Number.isNaN(closeMs)) set('signupCloseAt', '請填完整的報名截止日期與時間，或清除')
    else if (!Number.isNaN(startMs) && closeMs > startMs)
      set('signupCloseAt', '報名截止不可晚於活動開始')
  }

  if (p.questions.length > QUESTION_LIMIT) set('questions', EVENT_MSG.QUESTION_LIMIT)
  for (const q of p.questions) {
    const parsed = QuestionInputSchema.safeParse(q)
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] === undefined ? 'label' : String(issue.path[0])
        set(`questions.${q.id}.${field}`, issue.message)
      }
    }
  }
  return issues
}

// ---------- 鎖定（有人報名後、已取消、已刪除個資） ----------

export type EventEditState = {
  /** 新活動是 null */
  status: EventStatus | null
  /** 這場活動有任何一筆報名（含已取消、逾期釋出；與資料庫 events_guard 同一條件） */
  hasSignups: boolean
  /** 報名個資已經過 90 天刪除 */
  purged: boolean
}

export type StatusAction = 'close' | 'reopen' | 'delete'

export type EventEditRules = {
  /** 整頁唯讀 */
  readOnly: boolean
  readOnlyReason: string | null
  /** 費用、付款方式、幾天內不退費（規格 §5.10） */
  feeLocked: boolean
  paymentMethodLocked: boolean
  noRefundDaysLocked: boolean
  /** 鎖住時旁邊的說明 */
  lockReason: string | null
  /** 底部的儲存鈕 */
  submitIntents: SaveIntent[]
  /** 狀態相關的按鈕（取消活動在名單頁） */
  statusActions: StatusAction[]
}

export const LOCK_REASON =
  '已經有人報名，費用、付款方式、「幾天內不退費」不能再改——已報名的人是照這些條件報名、轉帳的。補充文字還可以改。'
export const CANCELLED_REASON = '這場活動已取消，不能再修改。'
export const PURGED_REASON = '這場活動的報名資料已刪除，只保留統計，不能再修改。'

/** 這個活動目前哪些欄位可改、有哪些按鈕 */
export function eventEditRules(s: EventEditState): EventEditRules {
  if (s.status === 'cancelled' || s.purged) {
    return {
      readOnly: true,
      readOnlyReason: s.status === 'cancelled' ? CANCELLED_REASON : PURGED_REASON,
      feeLocked: true,
      paymentMethodLocked: true,
      noRefundDaysLocked: true,
      lockReason: null,
      submitIntents: [],
      statusActions: [],
    }
  }
  const locked = s.hasSignups
  const isDraftLike = s.status === null || s.status === 'draft'
  const statusActions: StatusAction[] = []
  if (s.status === 'open') statusActions.push('close')
  if (s.status === 'closed') statusActions.push('reopen')
  if (s.status === 'draft' && !s.hasSignups) statusActions.push('delete')
  return {
    readOnly: false,
    readOnlyReason: null,
    feeLocked: locked,
    paymentMethodLocked: locked,
    noRefundDaysLocked: locked,
    lockReason: locked ? LOCK_REASON : null,
    submitIntents: isDraftLike ? ['draft', 'open'] : ['save'],
    statusActions,
  }
}

/** 這個儲存方式在目前狀態下能不能用（伺服器端再檢查一次） */
export function intentAllowed(status: EventStatus | null, intent: SaveIntent): boolean {
  if (status === null || status === 'draft') return intent === 'draft' || intent === 'open'
  if (status === 'open' || status === 'closed') return intent === 'save'
  return false
}

export type QuestionRules = {
  kindLocked: boolean
  canDelete: boolean
  /** 選項能不能刪、能不能改字 */
  optionLocked: (option: EditableOption) => boolean
  lockReason: string | null
}

export const QUESTION_LOCK_REASON =
  '已經有人回答了，不能刪題目、刪選項、改題型（已收到的回答會對不上）。不要這一題就按「停用」：表單上不再出現，舊的回答在名單和匯出照樣看得到。'

/**
 * 這一題哪些動作可做（規格 §5.2、資料庫 event_questions_guard）。
 * 有人報名後：已存的題目不可改題型、不可刪（只能停用），已存的選項不可刪、不可改字；
 * 可以改題目文字、說明、必填、「其他」、加選項、調整順序。還沒存的題目不受限。
 */
export function questionRules(
  q: Pick<EditableQuestion, 'persisted'>,
  hasSignups: boolean,
): QuestionRules {
  const locked = hasSignups && q.persisted
  return {
    kindLocked: locked,
    canDelete: !locked,
    optionLocked: (o) => locked && o.original,
    lockReason: locked ? QUESTION_LOCK_REASON : null,
  }
}

// ---------- 時間與撞期 ----------

export type TimeAndHosts = { startAt: string; endAt: string; hostMemberIds: readonly string[] }

function sameMs(a: string, b: string): boolean {
  return new Date(a).getTime() === new Date(b).getTime()
}

/** 時間有沒有改（有人報名時要提醒「系統不會通知已報名的人」） */
export function timeChanged(original: TimeAndHosts | null, next: TimeAndHosts): boolean {
  if (!original || !next.startAt || !next.endAt) return false
  return !sameMs(original.startAt, next.startAt) || !sameMs(original.endAt, next.endAt)
}

/**
 * 儲存前要不要查「撞到已有的預約」（示意圖 E9 下半；草稿也查）：
 * 新活動、時間有改、帶活動的教練有改時查。
 */
export function needsConflictCheck(original: TimeAndHosts | null, next: TimeAndHosts): boolean {
  if (!original) return true
  if (timeChanged(original, next)) return true
  const a = new Set(original.hostMemberIds)
  const b = new Set(next.hostMemberIds)
  return a.size !== b.size || [...b].some((id) => !a.has(id))
}

/** 這次的動作：表單底部的存草稿／開放報名／儲存，加上停止報名、重新開放（表單與名單頁都有） */
export type ConflictCheckAction = SaveIntent | 'close' | 'reopen'

/**
 * 這次的動作要不要先查「撞到已有的預約」（示意圖 E9 下半；規格 §13.1）。表單與名單頁都用這一支判斷。
 * - 開放報名、重新開放：一律查。草稿不擋時段，草稿期間可能已經有人約進去，開放那一刻才開始擋；
 *   重新開放沒有表單，original 與 next 都傳資料庫裡這場活動現在存的時間與教練。
 * - 停止報名：不查。
 * - 存草稿、儲存：照 needsConflictCheck（新活動、時間改了、帶活動的教練改了才查）。
 */
export function conflictCheckNeeded(
  action: ConflictCheckAction,
  original: TimeAndHosts | null,
  next: TimeAndHosts,
): boolean {
  if (action === 'open' || action === 'reopen') return true
  if (action === 'close') return false
  return needsConflictCheck(original, next)
}

/** 換付款方式時：補充文字還是舊方式的預設（或空白）就換成新方式的預設；教練改過的保留 */
export function refundNoteAfterMethodChange(
  current: string,
  from: PaidMethod,
  to: PaidMethod,
): string {
  if (from === to) return current
  if (current.trim() === '' || current === defaultRefundNote(from)) return defaultRefundNote(to)
  return current
}

/** 數字是否是保留時數的選項之一 */
export function isHoldHours(n: number): boolean {
  return (HOLD_HOURS_OPTIONS as readonly number[]).includes(n)
}

export { SCALE_MAX_MAX, SCALE_MAX_MIN }

// ---------- 個資刪除後的統計（規格 §12.1；events.purge_summary） ----------

/** 刪除前留下的統計 → 給教練看的句子；沒有統計回空陣列 */
export function purgeSummaryLines(summary: unknown): string[] {
  if (!summary || typeof summary !== 'object' || Array.isArray(summary)) return []
  const s = summary as Record<string, unknown>
  const n = (key: string) => (typeof s[key] === 'number' ? (s[key] as number) : 0)
  return [
    `正式報名 ${n('signups_active')} 筆，共 ${n('people_active')} 人`,
    `已收款 ${n('paid_count')} 筆，共 NT$ ${n('paid_amount').toLocaleString('en-US')}`,
    `候補 ${n('waitlisted')} 筆、取消 ${n('cancelled')} 筆、逾期釋出 ${n('expired')} 筆`,
    `已退款 ${n('refunded')} 筆、不退款 ${n('not_refunded')} 筆、刪除時仍待處理退款 ${n('refund_pending')} 筆`,
  ]
}

/** 每一題已經有幾筆報名回答（回答是 { 題目 id: 值 }，空值不算） */
export function answerCountsByQuestion(
  signups: readonly { answers: unknown }[],
): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const s of signups) {
    if (!s.answers || typeof s.answers !== 'object' || Array.isArray(s.answers)) continue
    for (const [id, value] of Object.entries(s.answers as Record<string, unknown>)) {
      const empty =
        value === null ||
        value === undefined ||
        (typeof value === 'string' && value.trim() === '') ||
        (Array.isArray(value) && value.length === 0)
      if (!empty) counts[id] = (counts[id] ?? 0) + 1
    }
  }
  return counts
}
