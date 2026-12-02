// src/app/(tenant)/events/_components/event-list-logic.ts
// 活動清單（示意圖 E1）的純函式：分類、每張卡的統計與狀態文字。
// 不碰資料庫；「現在」一律由參數傳入。
import {
  EVENT_DISPLAY_STATE_LABEL_TENANT,
  EVENT_STATUS_LABEL,
  PAYMENT_METHOD_LABEL,
  type EventStatus,
  type PaymentMethod,
} from '@/lib/events/event-terms'
import type { SignupStatRow } from '@/lib/events/queries'
import {
  effectiveSignupStatus,
  eventDisplayState,
  signupOccupiesSeat,
} from '@/lib/events/event-status'
import {
  formatTaipeiDateTime,
  formatTaipeiSlotRange,
  formatTaipeiTime,
  taipeiDateKey,
} from '@/lib/taipei-time'

/** 清單的分類（一次選一個） */
export const EVENT_LIST_TABS = [
  { id: 'active', label: '進行中' },
  { id: 'draft', label: EVENT_STATUS_LABEL.draft },
  { id: 'ended', label: EVENT_DISPLAY_STATE_LABEL_TENANT.ended },
  { id: 'cancelled', label: EVENT_STATUS_LABEL.cancelled },
] as const

export type EventListTab = (typeof EVENT_LIST_TABS)[number]['id']

export function parseEventListTab(value: string | undefined): EventListTab {
  return EVENT_LIST_TABS.some((t) => t.id === value) ? (value as EventListTab) : 'active'
}

export type EventListRow = {
  id: string
  code: string
  title: string
  start_at: string
  end_at: string
  status: EventStatus
  capacity: number
  fee: number
  payment_method: PaymentMethod
  signup_close_at: string | null
  waitlist_enabled: boolean
  signups_purged_at: string | null
  purge_summary: unknown
}

/** 這場活動屬於哪個分類：已取消 → 已取消；草稿 → 草稿；過了結束時間 → 已結束；其餘 → 進行中 */
export function eventTab(e: Pick<EventListRow, 'status' | 'end_at'>, now: Date): EventListTab {
  if (e.status === 'cancelled') return 'cancelled'
  if (e.status === 'draft') return 'draft'
  if (new Date(e.end_at).getTime() <= now.getTime()) return 'ended'
  return 'active'
}

// 統計用的報名欄位定義在共用的查詢（只用型別，瀏覽器端元件 import 這個檔不會帶進伺服器端程式）
export type { SignupStatRow }

export type EventStats = {
  seatsTaken: number
  waitlistCount: number
  toVerifyCount: number
  refundPendingCount: number
}

const EMPTY_STATS: EventStats = {
  seatsTaken: 0,
  waitlistCount: 0,
  toVerifyCount: 0,
  refundPendingCount: 0,
}

/**
 * 每場活動的統計。名額照人數算、只算有佔名額的（含保留期限，與資料庫同一條規則）；
 * 待核對、候補依畫面顯示的狀態（過期的待付款當成逾期釋出）。
 */
export function computeEventStats(rows: readonly SignupStatRow[], now: Date) {
  const map = new Map<string, EventStats>()
  for (const r of rows) {
    const s = map.get(r.event_id) ?? { ...EMPTY_STATS }
    if (signupOccupiesSeat(r, now)) s.seatsTaken += r.headcount
    const status = effectiveSignupStatus(r, now)
    if (status === 'waitlisted') s.waitlistCount += 1
    if (status === 'transfer_reported') s.toVerifyCount += 1
    if (r.refund_state === 'pending') s.refundPendingCount += 1
    map.set(r.event_id, s)
  }
  return map
}

/** 報名個資刪除後：用刪除前留下的統計（正式報名的人數） */
function purgedSeats(summary: unknown): number {
  if (!summary || typeof summary !== 'object') return 0
  const n = (summary as Record<string, unknown>).people_active
  return typeof n === 'number' && Number.isFinite(n) ? n : 0
}

export type StatusTone = 'ok' | 'warn' | 'off' | 'muted'

/** 卡片上的狀態文字 */
export function eventCardStatus(
  e: EventListRow,
  stats: EventStats,
  now: Date,
): { label: string; tone: StatusTone } {
  if (e.status === 'cancelled') return { label: EVENT_STATUS_LABEL.cancelled, tone: 'muted' }
  if (e.status === 'draft') return { label: EVENT_STATUS_LABEL.draft, tone: 'muted' }
  const state = eventDisplayState({
    event: e,
    seatsTaken: stats.seatsTaken,
    waitlistCount: stats.waitlistCount,
    now,
  })
  switch (state) {
    case 'ended':
      return { label: EVENT_DISPLAY_STATE_LABEL_TENANT.ended, tone: 'muted' }
    case 'closed':
      return { label: EVENT_STATUS_LABEL.closed, tone: 'off' }
    case 'signup_closed':
      return { label: EVENT_DISPLAY_STATE_LABEL_TENANT.signup_closed, tone: 'off' }
    case 'full':
    case 'full_waitlist':
      return { label: EVENT_DISPLAY_STATE_LABEL_TENANT[state], tone: 'off' }
    default:
      return { label: EVENT_STATUS_LABEL.open, tone: 'ok' }
  }
}

/** 活動時間：同一天「2026/12/20（日）10:00–12:00」，跨天兩端都寫日期 */
export function formatEventRange(startAt: string, endAt: string): string {
  if (taipeiDateKey(startAt) === taipeiDateKey(endAt)) return formatTaipeiSlotRange(startAt, endAt)
  return `${formatTaipeiDateTime(startAt, { withYear: true })}–${formatTaipeiDateTime(endAt, { withYear: true })}`
}

/** 不帶年份的活動時間：同一天「12/20（日）10:00–12:00」，跨天兩端都寫日期（撞期提醒用，照示意圖 E9） */
export function formatEventRangeShort(startAt: string, endAt: string): string {
  if (taipeiDateKey(startAt) === taipeiDateKey(endAt))
    return `${formatTaipeiDateTime(startAt)}–${formatTaipeiTime(endAt)}`
  return `${formatTaipeiDateTime(startAt)}–${formatTaipeiDateTime(endAt)}`
}

/** 費用：「NT$ 500・報名後轉帳」；免費「免費」 */
export function feeSummary(fee: number, method: PaymentMethod): string {
  if (fee === 0 || method === 'free') return PAYMENT_METHOD_LABEL.free
  return `NT$ ${fee.toLocaleString('en-US')}・${PAYMENT_METHOD_LABEL[method]}`
}

export type PaymentAccountWarning = 'none' | 'cannot_open' | 'live_missing'

/**
 * 轉帳的活動而教練團隊沒有收款帳號時，要顯示哪一種警告：
 * - 草稿、新活動 → cannot_open（還不能開放轉帳的活動）
 * - 開放報名、停止報名 → live_missing（報名的人現在看不到收款帳號，規格 §7）
 * - 已取消、不是轉帳、免費、有收款帳號 → none
 */
export function paymentAccountWarning(input: {
  status: EventStatus | null
  fee: number
  paymentMethod: PaymentMethod | 'transfer' | 'onsite'
  hasPaymentAccount: boolean
}): PaymentAccountWarning {
  const { status, fee, paymentMethod, hasPaymentAccount } = input
  if (hasPaymentAccount || !(fee > 0) || paymentMethod !== 'transfer') return 'none'
  if (status === null || status === 'draft') return 'cannot_open'
  if (status === 'open' || status === 'closed') return 'live_missing'
  return 'none'
}

/** 活動清單一張卡要顯示的資料（畫面元件只吃這個） */
export type EventCardData = {
  id: string
  title: string
  rangeText: string
  statusLabel: string
  statusTone: StatusTone
  seatsTaken: number
  capacity: number
  waitlistCount: number
  toVerifyCount: number
  refundPendingCount: number
  feeText: string
  /** 公開的活動頁路徑（/〈教練代號〉/events/〈代碼〉）；草稿沒有 */
  publicPath: string | null
  /** 名單頁；草稿沒有 */
  rosterHref: string | null
  editHref: string
  /** 已開放（或停止報名）的轉帳活動，而教練團隊沒有收款帳號：報名的人現在看不到收款帳號（規格 §7） */
  paymentMissing: boolean
}

export function buildEventCards(input: {
  events: readonly EventListRow[]
  stats: ReadonlyMap<string, EventStats>
  tab: EventListTab
  tenantSlug: string
  /** 教練團隊有沒有收款帳號（讀取失敗時頁面整頁顯示錯誤，不會傳到這裡） */
  hasPaymentAccount: boolean
  now: Date
}): EventCardData[] {
  const { events, stats, tab, tenantSlug, now, hasPaymentAccount } = input
  const inTab = events.filter((e) => eventTab(e, now) === tab)
  // 進行中、草稿：近的在前；已結束、已取消：新的在前
  const ascending = tab === 'active' || tab === 'draft'
  const sorted = [...inTab].sort((a, b) => {
    const d = new Date(a.start_at).getTime() - new Date(b.start_at).getTime()
    return ascending ? d : -d
  })
  return sorted.map((e) => {
    const s = e.signups_purged_at
      ? { ...EMPTY_STATS, seatsTaken: purgedSeats(e.purge_summary) }
      : (stats.get(e.id) ?? EMPTY_STATS)
    const status = eventCardStatus(e, s, now)
    const isDraft = e.status === 'draft'
    return {
      id: e.id,
      title: e.title,
      rangeText: formatEventRange(e.start_at, e.end_at),
      statusLabel: status.label,
      statusTone: status.tone,
      seatsTaken: s.seatsTaken,
      capacity: e.capacity,
      waitlistCount: s.waitlistCount,
      toVerifyCount: s.toVerifyCount,
      refundPendingCount: s.refundPendingCount,
      feeText: feeSummary(Number(e.fee), e.payment_method),
      publicPath: isDraft ? null : `/${tenantSlug}/events/${e.code}`,
      rosterHref: isDraft ? null : `/events/${e.id}`,
      editHref: `/events/${e.id}/edit`,
      paymentMissing:
        paymentAccountWarning({
          status: e.status,
          fee: Number(e.fee),
          paymentMethod: e.payment_method,
          hasPaymentAccount,
        }) === 'live_missing',
    }
  })
}
