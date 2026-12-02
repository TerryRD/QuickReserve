// 名單頁（示意圖 E8、E8a、E8b、E8c）的資料整理與顯示規則。全部是純函式，不碰資料庫；
// 「現在」一律由參數傳入。瀏覽器端元件也可以 import（只有 import type 用到伺服器端的檔）。
//
// - 傳給瀏覽器的報名資料一律經 toRosterSignups 明確挑欄位：不含報名連結的隨機字串與來源雜湊，
//   也不含教練的使用者 id（換成顯示名稱）。
// - 狀態顯示一律經 effectiveSignupStatus（期限已過的待付款＝逾期釋出）與 signupStatusLabelTenant。
// - 「哪個狀態能按哪些動作」只寫在 signupActions，畫面只讀它的結果（規格 §5.8，以資料庫函式的實際行為為準）。
import type { TenantSignupRow } from '@/lib/events/queries'
import {
  PAYMENT_METHODS,
  REFUND_STATES,
  REFUND_STATE_LABEL_TENANT,
  SIGNUP_STATUSES,
  SIGNUP_STATUS_LABEL_TENANT,
  signupStatusLabelTenant,
  type EventStatus,
  type PaymentMethod,
  type RefundState,
  type SignupStatus,
} from '@/lib/events/event-terms'
import {
  effectiveSignupStatus,
  isInNoRefundWindow,
  noRefundDeadline,
  seatsLeft,
  signupCode,
  signupOccupiesSeat,
} from '@/lib/events/event-status'
import { formatTaipeiDateTime } from '@/lib/taipei-time'

// TODO(D→QR-B)：「未遞補」（規格 §5.5：活動開始後還在候補的報名）不在 event-terms.ts 的用語表，
// 先在這裡放一份；共用基礎補上後改用那裡的常數。
export const NOT_PROMOTED_LABEL = '未遞補'

// ---------- 型別與欄位挑選 ----------

export type CancelledBy = 'self' | 'tenant' | 'event'

/** 名單頁用的一筆報名（明確挑過欄位，可以傳給瀏覽器端元件） */
export type RosterSignup = {
  id: string
  signupNo: number
  /** 報名編號，例：B07 */
  code: string
  name: string
  phone: string
  headcount: number
  answers: Record<string, unknown>
  /** 資料庫裡的狀態 */
  status: SignupStatus
  /** 畫面要顯示的狀態（待付款而期限已到＝逾期釋出） */
  effectiveStatus: SignupStatus
  paymentMethod: PaymentMethod
  amount: number
  transferLast5: string | null
  transferReportedAt: string | null
  holdExpiresAt: string | null
  promotedAt: string | null
  /** 按「轉成正式報名」的教練名稱；查不到（帳號已刪除、不是在職成員）是 null */
  promotedByName: string | null
  statusBeforePaid: SignupStatus | null
  paidAt: string | null
  /** 按「已收款」的教練名稱；查不到（例如帳號已刪除）是 null */
  paidByName: string | null
  cancelledAt: string | null
  cancelledBy: CancelledBy | null
  /** 教練取消這筆、或取消整場活動時按下去的教練名稱；報名者自己取消、或查不到是 null */
  cancelledByName: string | null
  cancelReason: string | null
  refundState: RefundState | null
  refundMarkedAt: string | null
  refundMarkedByName: string | null
  createdAt: string
  /** 候補順位（只有候補中的有值；照報名編號，也就是送出順序） */
  waitlistPosition: number | null
}

function oneOf<T extends string>(list: readonly T[], value: string, what: string): T {
  if ((list as readonly string[]).includes(value)) return value as T
  throw new RangeError(`無法辨識的${what}`)
}

function optionalOneOf<T extends string>(
  list: readonly T[],
  value: string | null,
  what: string,
): T | null {
  return value === null ? null : oneOf(list, value, what)
}

function asAnswers(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/**
 * 從資料庫的報名列挑出名單要用的欄位。
 * 不認得的狀態、付款方式、退款紀錄會丟 RangeError（呼叫端當成讀取失敗，不可默默顯示成別的）。
 */
export function toRosterSignups(
  rows: readonly TenantSignupRow[],
  ctx: { signupPrefix: string; memberNameByUserId: ReadonlyMap<string, string>; now: Date },
): RosterSignup[] {
  const waitlistNos = rows
    .filter((r) => r.status === 'waitlisted')
    .map((r) => r.signup_no)
    .sort((a, b) => a - b)
  const nameOf = (userId: string | null) =>
    userId ? (ctx.memberNameByUserId.get(userId) ?? null) : null

  return rows.map((r) => {
    const status = oneOf(SIGNUP_STATUSES, r.status, '報名狀態')
    const position = status === 'waitlisted' ? waitlistNos.indexOf(r.signup_no) + 1 : null
    return {
      id: r.id,
      signupNo: r.signup_no,
      code: signupCode(ctx.signupPrefix, r.signup_no),
      name: r.name,
      phone: r.phone,
      headcount: r.headcount,
      answers: asAnswers(r.answers),
      status,
      effectiveStatus: effectiveSignupStatus(
        { status, hold_expires_at: r.hold_expires_at },
        ctx.now,
      ),
      paymentMethod: oneOf(PAYMENT_METHODS, r.payment_method, '付款方式'),
      amount: Number(r.amount),
      transferLast5: r.transfer_last5,
      transferReportedAt: r.transfer_reported_at,
      holdExpiresAt: r.hold_expires_at,
      promotedAt: r.promoted_at,
      promotedByName: nameOf(r.promoted_by),
      statusBeforePaid: optionalOneOf(SIGNUP_STATUSES, r.status_before_paid, '報名狀態'),
      paidAt: r.paid_at,
      paidByName: nameOf(r.paid_by),
      cancelledAt: r.cancelled_at,
      cancelledBy: optionalOneOf(['self', 'tenant', 'event'] as const, r.cancelled_by, '取消者'),
      cancelledByName: nameOf(r.cancelled_by_user_id),
      cancelReason: r.cancel_reason,
      refundState: optionalOneOf(REFUND_STATES, r.refund_state, '退款紀錄'),
      refundMarkedAt: r.refund_marked_at,
      refundMarkedByName: nameOf(r.refund_marked_by),
      createdAt: r.created_at,
      waitlistPosition: position,
    }
  })
}

// ---------- 分區、篩選、排序 ----------

export const ROSTER_FILTERS = ['all', 'active', 'waitlist', 'cancelled'] as const
export type RosterFilter = (typeof ROSTER_FILTERS)[number]
export type RosterGroup = Exclude<RosterFilter, 'all'>

/** 篩選的文字（「正式報名」＝不是候補、不是已取消，逾期釋出也在這一區） */
export const ROSTER_FILTER_LABEL: Record<RosterFilter, string> = {
  all: '全部',
  active: '正式報名',
  waitlist: SIGNUP_STATUS_LABEL_TENANT.waitlisted,
  cancelled: SIGNUP_STATUS_LABEL_TENANT.cancelled,
}

export const ROSTER_VIEWS = ['cards', 'table'] as const
export type RosterView = (typeof ROSTER_VIEWS)[number]

export function parseRosterFilter(value: string | string[] | undefined): RosterFilter {
  return typeof value === 'string' && (ROSTER_FILTERS as readonly string[]).includes(value)
    ? (value as RosterFilter)
    : 'all'
}

export function parseRosterView(value: string | string[] | undefined): RosterView {
  return value === 'table' ? 'table' : 'cards'
}

/** 這一筆在名單的哪一區（照資料庫狀態） */
export function signupGroup(s: Pick<RosterSignup, 'status'>): RosterGroup {
  if (s.status === 'waitlisted') return 'waitlist'
  if (s.status === 'cancelled') return 'cancelled'
  return 'active'
}

export function filterSignups<T extends Pick<RosterSignup, 'status'>>(
  list: readonly T[],
  filter: RosterFilter,
): T[] {
  return filter === 'all' ? [...list] : list.filter((s) => signupGroup(s) === filter)
}

/** 卡片的正式報名區：待核對的排最上面（示意圖 E8），其餘照報名編號 */
export function sortActiveForCards<T extends Pick<RosterSignup, 'effectiveStatus' | 'signupNo'>>(
  list: readonly T[],
): T[] {
  const rank = (s: T) => (s.effectiveStatus === 'transfer_reported' ? 0 : 1)
  return [...list].sort((a, b) => rank(a) - rank(b) || a.signupNo - b.signupNo)
}

export const SORT_KEYS = ['code', 'name', 'headcount', 'status', 'createdAt'] as const
export type SortKey = (typeof SORT_KEYS)[number]
export type SortDir = 'asc' | 'desc'

// 狀態排序：要處理的在前（待核對 → 待付款 → 現場付款・未收 → 已報名 → 已收款 → 逾期釋出 → 候補 → 已取消）
const STATUS_SORT_RANK: Record<SignupStatus, number> = {
  transfer_reported: 0,
  awaiting_transfer: 1,
  registered: 2,
  paid: 3,
  expired: 4,
  waitlisted: 5,
  cancelled: 6,
}

const nameCollator = new Intl.Collator('zh-Hant-TW')

/** 表格點欄位標題排序；同值時照報名編號 */
export function sortSignups<T extends RosterSignup>(
  list: readonly T[],
  key: SortKey,
  dir: SortDir,
): T[] {
  const sign = dir === 'asc' ? 1 : -1
  const compare = (a: T, b: T): number => {
    switch (key) {
      case 'code':
        return a.signupNo - b.signupNo
      case 'name':
        return nameCollator.compare(a.name, b.name)
      case 'headcount':
        return a.headcount - b.headcount
      case 'status':
        return STATUS_SORT_RANK[a.effectiveStatus] - STATUS_SORT_RANK[b.effectiveStatus]
      case 'createdAt':
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    }
  }
  return [...list].sort((a, b) => sign * compare(a, b) || a.signupNo - b.signupNo)
}

// ---------- 統計（規格 §5.4、示意圖 E8 上方） ----------

export type RosterStats = {
  /** 已佔名額＝佔用名額的報名「人數」加總（與資料庫 event_seats_taken 同一條規則） */
  seatsTaken: number
  capacity: number
  seatsLeft: number
  /** 待核對（已填末 5 碼）筆數 */
  toVerifyCount: number
  /** 已收款筆數與金額 */
  paidCount: number
  paidAmount: number
  /** 待付款而且還在保留期限內的筆數 */
  awaitingCount: number
  waitlistCount: number
  /** 已取消而且退款紀錄是待處理的筆數 */
  refundPendingCount: number
  /** 各區筆數 */
  groupCounts: Record<RosterFilter, number>
}

export function rosterStats(
  signups: readonly RosterSignup[],
  capacity: number,
  now: Date,
): RosterStats {
  let seatsTaken = 0
  let toVerifyCount = 0
  let paidCount = 0
  let paidAmount = 0
  let awaitingCount = 0
  let refundPendingCount = 0
  const groupCounts: Record<RosterFilter, number> = {
    all: signups.length,
    active: 0,
    waitlist: 0,
    cancelled: 0,
  }
  for (const s of signups) {
    groupCounts[signupGroup(s)] += 1
    if (signupOccupiesSeat({ status: s.status, hold_expires_at: s.holdExpiresAt }, now)) {
      seatsTaken += s.headcount
    }
    if (s.effectiveStatus === 'transfer_reported') toVerifyCount += 1
    if (s.effectiveStatus === 'awaiting_transfer') awaitingCount += 1
    if (s.status === 'paid') {
      paidCount += 1
      paidAmount += s.amount
    }
    if (s.status === 'cancelled' && s.refundState === 'pending') refundPendingCount += 1
  }
  return {
    seatsTaken,
    capacity,
    seatsLeft: seatsLeft(capacity, seatsTaken),
    toVerifyCount,
    paidCount,
    paidAmount,
    awaitingCount,
    waitlistCount: groupCounts.waitlist,
    refundPendingCount,
    groupCounts,
  }
}

// ---------- 動作鈕（規格 §5.8；以資料庫函式 event_signup_set_paid、event_signup_tenant_action 為準） ----------

export const SIGNUP_ACTIONS = [
  'mark_paid',
  'unmark_paid',
  'request_refill',
  'promote',
  'restore',
  'cancel',
  'refund_refunded',
  'refund_not_refunded',
  'refund_pending',
] as const
export type SignupAction = (typeof SIGNUP_ACTIONS)[number]

/** 動作鈕上的字 */
export const SIGNUP_ACTION_LABEL: Record<SignupAction, string> = {
  mark_paid: SIGNUP_STATUS_LABEL_TENANT.paid,
  unmark_paid: `取消${SIGNUP_STATUS_LABEL_TENANT.paid}`,
  request_refill: '請他重填末 5 碼',
  promote: '轉成正式報名',
  restore: '恢復報名',
  cancel: '取消報名',
  refund_refunded: REFUND_STATE_LABEL_TENANT.refunded,
  refund_not_refunded: REFUND_STATE_LABEL_TENANT.not_refunded,
  refund_pending: '改回待處理',
}

export type SignupActionInput = {
  status: SignupStatus
  holdExpiresAt: string | null
  paymentMethod: PaymentMethod
  statusBeforePaid: SignupStatus | null
  refundState: RefundState | null
}

export type SignupActionSet = {
  /** 直接顯示在卡片上的鈕 */
  primary: SignupAction[]
  /** 收在「更多」裡的鈕 */
  more: SignupAction[]
}

/**
 * 這一筆報名現在可以按哪些動作。
 * - 已收款：待核對、待付款（不論期限過了沒）、逾期釋出、現場付款・未收（event_signup_set_paid）。
 *   逾期釋出的放在「更多」（主要的鈕是恢復報名）。
 * - 取消已收款：已收款而且有記下按之前的狀態。
 * - 請他重填末 5 碼：待核對。
 * - 轉成正式報名：候補。
 * - 恢復報名：轉帳的報名，逾期釋出或待付款而期限已到。
 * - 取消報名：除了已取消以外。
 * - 已退款／不退款：已取消而且待處理退款；改回待處理：已退款或不退款。
 * - 活動已取消：名單唯讀，只剩登記退款（規格 §15.1「活動取消後」）。
 * 活動已結束不另外限制（資料庫函式不擋，當天收現金後才按已收款是常見情形）。
 */
export function signupActions(
  s: SignupActionInput,
  event: { status: EventStatus },
  now: Date,
): SignupActionSet {
  const primary: SignupAction[] = []
  const more: SignupAction[] = []

  if (s.status === 'cancelled') {
    if (s.refundState === 'pending') primary.push('refund_refunded', 'refund_not_refunded')
    else if (s.refundState === 'refunded' || s.refundState === 'not_refunded') {
      more.push('refund_pending')
    }
    return { primary, more }
  }

  if (event.status === 'cancelled') return { primary, more }

  const effective = effectiveSignupStatus(
    { status: s.status, hold_expires_at: s.holdExpiresAt },
    now,
  )

  switch (effective) {
    case 'transfer_reported':
      primary.push('mark_paid')
      more.push('request_refill')
      break
    case 'awaiting_transfer':
      primary.push('mark_paid')
      break
    case 'registered':
      if (s.paymentMethod === 'onsite') primary.push('mark_paid')
      break
    case 'paid':
      if (s.statusBeforePaid !== null) more.push('unmark_paid')
      break
    case 'expired':
      if (s.paymentMethod === 'transfer') primary.push('restore')
      more.push('mark_paid')
      break
    case 'waitlisted':
      primary.push('promote')
      break
  }
  more.push('cancel')
  return { primary, more }
}

/** 活動層級的動作（停止報名、重新開放、取消活動）；方向以資料庫 events_guard 為準 */
export function eventActions(event: { status: EventStatus }): {
  close: boolean
  reopen: boolean
  cancel: boolean
} {
  return {
    close: event.status === 'open',
    reopen: event.status === 'closed',
    cancel: event.status === 'open' || event.status === 'closed',
  }
}

// ---------- 報名個資刪除後留下的統計（規格 §12.1；資料庫 event_daily_cleanup 寫的 purge_summary） ----------

export type PurgeSummary = {
  /** 正式報名幾筆、幾人 */
  signupsActive: number
  peopleActive: number
  paidCount: number
  paidAmount: number
  waitlisted: number
  cancelled: number
  refunded: number
  /** 刪除時仍待處理退款 */
  refundPending: number
}

/** 讀 events.purge_summary；格式不對回 null（呼叫端當成讀取失敗，不可顯示成 0） */
export function parsePurgeSummary(value: unknown): PurgeSummary | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  const num = (key: string): number | null => {
    const n = typeof v[key] === 'string' ? Number(v[key]) : v[key]
    return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null
  }
  const fields = {
    signupsActive: num('signups_active'),
    peopleActive: num('people_active'),
    paidCount: num('paid_count'),
    paidAmount: num('paid_amount'),
    waitlisted: num('waitlisted'),
    cancelled: num('cancelled'),
    refunded: num('refunded'),
    refundPending: num('refund_pending'),
  }
  if (Object.values(fields).some((n) => n === null)) return null
  return fields as PurgeSummary
}

// ---------- 顯示用 ----------

/** 名單上的狀態文字。活動開始後還在候補的顯示「未遞補」（規格 §5.5） */
export function signupStatusText(
  s: Pick<RosterSignup, 'status' | 'effectiveStatus' | 'paymentMethod'>,
  eventStartAt: string,
  now: Date,
): string {
  if (s.status === 'waitlisted' && new Date(eventStartAt).getTime() <= now.getTime()) {
    return NOT_PROMOTED_LABEL
  }
  return signupStatusLabelTenant(s.effectiveStatus, s.paymentMethod)
}

/** 付過錢（已收款或已填末 5 碼）的報名：取消後會進待處理退款 */
export function willNeedRefund(s: Pick<RosterSignup, 'status'>): boolean {
  return s.status === 'paid' || s.status === 'transfer_reported'
}

/**
 * 取消一筆付過錢的報名時，「在不在不退費期限內」的參考提示（規格 §5.9 (b)、示意圖 E8c）。
 * 只給「轉帳的活動、這筆已收款或已填末 5 碼」：現場付款的活動報名者看不到退費條文，免費的沒有錢的問題。
 * 不需要提示時回 null。
 */
export function refundWindowHint(
  s: Pick<RosterSignup, 'status' | 'paymentMethod'>,
  event: { start_at: string; no_refund_days: number },
  now: Date,
): string | null {
  if (s.paymentMethod !== 'transfer' || !willNeedRefund(s)) return null
  const deadline = noRefundDeadline(event.start_at, event.no_refund_days)
  if (deadline === null) return '依你的說明，報名完成後恕不退費。退不退由你決定，這只是參考。'
  const when = formatTaipeiDateTime(deadline)
  return isInNoRefundWindow(event, now)
    ? `依你的說明，這筆已在不退費期限內（活動開始前 ${event.no_refund_days} 天內，${when} 之後）。退不退由你決定，這只是參考。`
    : `依你的說明，這筆在不退費期限外（${when} 之前），照說明應全額退費。退不退由你決定，這只是參考。`
}

/**
 * 轉成正式報名或恢復報名之後的保留期限（只給確認對話框預告用；真正的期限由資料庫 event_hold_deadline 算）。
 * 規則同 event_hold_deadline：活動還沒開始 → min(現在＋保留時數, 開始時間)；已開始 → 現在＋保留時數。
 */
// TODO(D→QR-B)：event-status.ts 沒有保留期限的計算，先在這裡照資料庫函式寫一份；共用基礎補上後改用那裡的。
export function estimateHoldDeadline(startAt: string, holdHours: number, now: Date): Date {
  const start = new Date(startAt).getTime()
  const byHours = now.getTime() + holdHours * 3_600_000
  return new Date(start <= now.getTime() ? byHours : Math.min(byHours, start))
}

/** 手機號碼顯示成 0912-345-678（不是 10 碼就照原樣） */
export function formatPhone(phone: string): string {
  return /^[0-9]{10}$/.test(phone)
    ? `${phone.slice(0, 4)}-${phone.slice(4, 7)}-${phone.slice(7)}`
    : phone
}

/** 金額顯示成 NT$ 1,000 */
export function formatNtd(amount: number): string {
  return `NT$ ${amount.toLocaleString('en-US')}`
}

/** 複製用的電話清單：一行一支，去掉重複 */
export function phoneListText(list: readonly Pick<RosterSignup, 'phone'>[]): string {
  return [...new Set(list.map((s) => s.phone))].join('\n')
}
