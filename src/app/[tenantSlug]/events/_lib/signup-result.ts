// 資料庫 event_signup_get 回傳的 JSON → 型別明確的結果頁資料。
// 形狀對不上（資料被改壞、函式改版）時回 null，呼叫端當成讀取失敗，不可當成「找不到」。
import {
  EVENT_STATUSES,
  PAYMENT_METHODS,
  REFUND_STATES,
  SIGNUP_STATUSES,
  type EventStatus,
  type PaymentMethod,
  type RefundState,
  type SignupStatus,
} from '@/lib/events/event-terms'

export type SignupResultBank = {
  bank_name: string
  bank_code: string
  account_number: string
  account_name: string
}

export type SignupResult = {
  signup: {
    id: string
    signup_code: string
    name: string
    phone: string
    headcount: number
    status: SignupStatus
    payment_method: PaymentMethod
    amount: number
    transfer_last5: string | null
    hold_expires_at: string | null
    paid_at: string | null
    cancelled_at: string | null
    cancelled_by: 'self' | 'tenant' | 'event' | null
    cancel_reason: string | null
    refund_state: RefundState | null
    /** 教練登記「已退款／不退款」的時間 */
    refund_marked_at: string | null
    created_at: string
    waitlist_position: number | null
  }
  event: {
    id: string
    tenant_id: string
    code: string
    title: string
    description: string
    location: string
    start_at: string
    end_at: string
    time_changed_at: string | null
    status: EventStatus
    cancel_reason: string | null
    fee: number
    payment_method: PaymentMethod
    no_refund_days: number
    refund_note: string
  }
  /** 只有「轉帳的活動、狀態是待付款或逾期釋出」而且教練有設定時才有值（資料庫決定）；其他狀態一律是 null */
  bank: SignupResultBank | null
  /** 待付款或逾期釋出、該給收款帳號但教練沒有設定；其他狀態一律是 false */
  bank_missing: boolean
}

type Obj = Record<string, unknown>

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function str(o: Obj, k: string): string {
  const v = o[k]
  if (typeof v !== 'string') throw new TypeError(k)
  return v
}

function strOrNull(o: Obj, k: string): string | null {
  const v = o[k]
  if (v === null || v === undefined) return null
  if (typeof v !== 'string') throw new TypeError(k)
  return v
}

function num(o: Obj, k: string): number {
  const v = typeof o[k] === 'string' ? Number(o[k]) : o[k]
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(k)
  return v
}

function oneOf<T extends string>(list: readonly T[], o: Obj, k: string): T {
  const v = o[k]
  if (typeof v !== 'string' || !(list as readonly string[]).includes(v)) throw new TypeError(k)
  return v as T
}

function parseBank(v: unknown): SignupResultBank | null {
  if (v === null || v === undefined) return null
  if (!isObj(v)) throw new TypeError('bank')
  return {
    bank_name: str(v, 'bank_name'),
    bank_code: str(v, 'bank_code'),
    account_number: str(v, 'account_number'),
    account_name: str(v, 'account_name'),
  }
}

export function parseSignupResult(raw: unknown): SignupResult | null {
  try {
    if (!isObj(raw) || !isObj(raw.signup) || !isObj(raw.event)) return null
    const s = raw.signup
    const e = raw.event
    const cancelledBy = s.cancelled_by
    const refund = s.refund_state
    const position = s.waitlist_position
    return {
      signup: {
        id: str(s, 'id'),
        signup_code: str(s, 'signup_code'),
        name: str(s, 'name'),
        phone: str(s, 'phone'),
        headcount: num(s, 'headcount'),
        status: oneOf(SIGNUP_STATUSES, s, 'status'),
        payment_method: oneOf(PAYMENT_METHODS, s, 'payment_method'),
        amount: num(s, 'amount'),
        transfer_last5: strOrNull(s, 'transfer_last5'),
        hold_expires_at: strOrNull(s, 'hold_expires_at'),
        paid_at: strOrNull(s, 'paid_at'),
        cancelled_at: strOrNull(s, 'cancelled_at'),
        cancelled_by:
          cancelledBy === 'self' || cancelledBy === 'tenant' || cancelledBy === 'event'
            ? cancelledBy
            : null,
        cancel_reason: strOrNull(s, 'cancel_reason'),
        refund_state:
          typeof refund === 'string' && (REFUND_STATES as readonly string[]).includes(refund)
            ? (refund as RefundState)
            : null,
        refund_marked_at: strOrNull(s, 'refund_marked_at'),
        created_at: str(s, 'created_at'),
        waitlist_position: typeof position === 'number' ? position : null,
      },
      event: {
        id: str(e, 'id'),
        tenant_id: str(e, 'tenant_id'),
        code: str(e, 'code'),
        title: str(e, 'title'),
        description: strOrNull(e, 'description') ?? '',
        location: strOrNull(e, 'location') ?? '',
        start_at: str(e, 'start_at'),
        end_at: str(e, 'end_at'),
        time_changed_at: strOrNull(e, 'time_changed_at'),
        status: oneOf(EVENT_STATUSES, e, 'status'),
        cancel_reason: strOrNull(e, 'cancel_reason'),
        fee: num(e, 'fee'),
        payment_method: oneOf(PAYMENT_METHODS, e, 'payment_method'),
        no_refund_days: num(e, 'no_refund_days'),
        refund_note: strOrNull(e, 'refund_note') ?? '',
      },
      bank: parseBank(raw.bank),
      bank_missing: raw.bank_missing === true,
    }
  } catch {
    return null
  }
}
