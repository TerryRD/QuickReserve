// 交給瀏覽器端元件的資料：一律從這裡逐欄挑出來，不把整筆活動資料往下傳。
// 收款帳號（bank_name、account_number…）不會出現在活動頁與公開頁——連型別都沒有這些欄位。
import type { PaymentMethod, QuestionKind } from '@/lib/events/event-terms'
import type { PublicEvent, PublicQuestion } from '@/lib/events/queries'

/** 報名表單上的一題（瀏覽器端） */
export type FormQuestion = {
  id: string
  label: string
  help_text: string
  kind: QuestionKind
  is_required: boolean
  options: string[]
  allow_other: boolean
  settings: Record<string, unknown>
}

/** 報名表單元件的 props（瀏覽器端） */
export type SignupFormProps = {
  tenantSlug: string
  code: string
  eventId: string
  capacity: number
  maxPerSignup: number
  fee: number
  paymentMethod: PaymentMethod
  /** 轉帳的活動名額保留幾小時 */
  transferHoldHours: number
  submitMode: 'signup' | 'waitlist'
  questions: FormQuestion[]
}

/** 查詢我的報名元件的 props（瀏覽器端） */
export type LookupFormProps = {
  tenantSlug: string
  code: string
  eventId: string
}

/** 公開頁活動卡（伺服器端畫，但一樣只帶要顯示的欄位） */
export type EventCardData = {
  code: string
  title: string
  startAt: string
  endAt: string
  location: string
  fee: number
  statusText: string
}

export function toFormQuestion(q: PublicQuestion): FormQuestion {
  return {
    id: q.id,
    label: q.label,
    help_text: q.help_text,
    kind: q.kind,
    is_required: q.is_required,
    options: [...q.options],
    allow_other: q.allow_other,
    settings: { ...q.settings },
  }
}

export function toSignupFormProps(input: {
  tenantSlug: string
  event: PublicEvent
  questions: PublicQuestion[]
  submitMode: 'signup' | 'waitlist'
}): SignupFormProps {
  const { event } = input
  return {
    tenantSlug: input.tenantSlug,
    code: event.code,
    eventId: event.id,
    capacity: event.capacity,
    maxPerSignup: event.max_per_signup,
    fee: event.fee,
    paymentMethod: event.payment_method,
    transferHoldHours: event.transfer_hold_hours,
    submitMode: input.submitMode,
    questions: input.questions.map(toFormQuestion),
  }
}

export function toLookupFormProps(tenantSlug: string, event: PublicEvent): LookupFormProps {
  return { tenantSlug, code: event.code, eventId: event.id }
}

export function toEventCardData(event: PublicEvent, statusText: string): EventCardData {
  return {
    code: event.code,
    title: event.title,
    startAt: event.start_at,
    endAt: event.end_at,
    location: event.location,
    fee: event.fee,
    statusText,
  }
}
