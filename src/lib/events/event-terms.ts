// src/lib/events/event-terms.ts
// 活動報名的畫面用語與數字上限（規格 §2、§3、§5.1、§5.2）。
// 畫面、通知、匯出一律從這裡取用語；數字上限一律從這裡取，不在各頁各寫一份。
// 這個檔不含伺服器端專用程式，瀏覽器端元件也可以 import。
import type { EventDisplayState } from './event-status'

export const EVENT_STATUSES = ['draft', 'open', 'closed', 'cancelled'] as const
export type EventStatus = (typeof EVENT_STATUSES)[number]

export const SIGNUP_STATUSES = [
  'waitlisted',
  'awaiting_transfer',
  'transfer_reported',
  'registered',
  'paid',
  'expired',
  'cancelled',
] as const
export type SignupStatus = (typeof SIGNUP_STATUSES)[number]

export const REFUND_STATES = ['pending', 'refunded', 'not_refunded'] as const
export type RefundState = (typeof REFUND_STATES)[number]

export const PAYMENT_METHODS = ['free', 'transfer', 'onsite'] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

export const QUESTION_KINDS = [
  'short_text',
  'paragraph',
  'single',
  'multi',
  'dropdown',
  'scale',
  'date',
  'time',
  'number',
] as const
export type QuestionKind = (typeof QUESTION_KINDS)[number]

// ---------- 畫面用語 ----------

/** 活動狀態（規格 §3.1，教練端） */
export const EVENT_STATUS_LABEL: Record<EventStatus, string> = {
  draft: '草稿',
  open: '開放報名',
  closed: '停止報名',
  cancelled: '已取消',
}

/**
 * 活動的顯示狀態（eventDisplayState 的結果）→ 教練端的文字（活動清單的卡片等）。
 * not_found：教練端只會傳進自己的活動，會得到這個結果的只有草稿，所以顯示「草稿」。
 * full、full_waitlist：教練端一律顯示「額滿」（報名者看的「額滿，可排候補」另外寫在公開端）。
 */
export const EVENT_DISPLAY_STATE_LABEL_TENANT: Record<EventDisplayState, string> = {
  not_found: EVENT_STATUS_LABEL.draft,
  cancelled: EVENT_STATUS_LABEL.cancelled,
  ended: '已結束',
  closed: EVENT_STATUS_LABEL.closed,
  signup_closed: '報名已截止',
  full_waitlist: '額滿',
  full: '額滿',
  open: EVENT_STATUS_LABEL.open,
}

/** 報名狀態，教練端（規格 §3.2）。registered 依付款方式不同，請用 signupStatusLabelTenant */
export const SIGNUP_STATUS_LABEL_TENANT: Record<SignupStatus, string> = {
  waitlisted: '候補',
  awaiting_transfer: '待付款',
  transfer_reported: '待核對',
  registered: '已報名',
  paid: '已收款',
  expired: '逾期釋出',
  cancelled: '已取消',
}

/** 報名狀態，報名者看的（規格 §3.2）。registered、waitlisted 請用 signupStatusLabelPublic */
export const SIGNUP_STATUS_LABEL_PUBLIC: Record<SignupStatus, string> = {
  waitlisted: '候補中',
  awaiting_transfer: '等你轉帳並填末 5 碼',
  transfer_reported: '已收到末 5 碼，等教練核對',
  registered: '報名成功',
  paid: '已收款，報名完成',
  expired: '名額已釋出',
  cancelled: '已取消',
}

/** 活動開始後還在候補的報名（規格 §5.5）；判斷用 event-status.ts 的 isWaitlistNotPromoted */
export const NOT_PROMOTED_LABEL = '未遞補'

/**
 * 教練端的報名狀態文字。registered 依付款方式：
 * 現場付款 →「現場付款・未收」；免費 →「已報名（免費）」。
 * 狀態請先經 effectiveSignupStatus（期限已過的待付款顯示「逾期釋出」）。
 */
export function signupStatusLabelTenant(
  status: SignupStatus,
  paymentMethod: PaymentMethod,
): string {
  if (status === 'registered') {
    if (paymentMethod === 'onsite') return '現場付款・未收'
    if (paymentMethod === 'free') return '已報名（免費）'
  }
  return SIGNUP_STATUS_LABEL_TENANT[status]
}

/**
 * 報名者看的報名狀態文字。
 * registered：現場付款 →「報名成功，當天現場付款」；免費 →「報名成功」。
 * waitlisted：有順位時 →「候補中，第 N 順位」。
 */
export function signupStatusLabelPublic(
  status: SignupStatus,
  paymentMethod: PaymentMethod,
  waitlistPosition?: number | null,
): string {
  if (status === 'registered' && paymentMethod === 'onsite') return '報名成功，當天現場付款'
  if (status === 'waitlisted' && waitlistPosition != null && waitlistPosition > 0) {
    return `候補中，第 ${waitlistPosition} 順位`
  }
  return SIGNUP_STATUS_LABEL_PUBLIC[status]
}

/** 退款紀錄，教練端（規格 §3.2）。空值不顯示 */
export const REFUND_STATE_LABEL_TENANT: Record<RefundState, string> = {
  pending: '待處理退款',
  refunded: '已退款',
  not_refunded: '不退款',
}

/** 退款紀錄，報名者看的（規格 §3.2）。空值顯示 SIGNUP_STATUS_LABEL_PUBLIC.cancelled */
export const REFUND_STATE_LABEL_PUBLIC: Record<RefundState, string> = {
  pending: '已取消，退費請等教練處理',
  refunded: '已取消，教練已退款',
  not_refunded: '已取消，依說明不退費',
}

/** 付款方式（規格 §2） */
export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  transfer: '報名後轉帳',
  onsite: '現場付款',
  free: '免費',
}

/** 九種題型（規格 §5.2） */
export const QUESTION_KIND_LABEL: Record<QuestionKind, string> = {
  short_text: '簡答',
  paragraph: '段落',
  single: '單選',
  multi: '多選',
  dropdown: '下拉選單',
  scale: '線性刻度',
  date: '日期',
  time: '時間',
  number: '數字',
}

// ---------- 數字上限（與資料庫的 check 一致；括號內是 constraint 或函式名稱） ----------

/** 名額保留時數的選項（events_hold_hours_check） */
export const HOLD_HOURS_OPTIONS = [2, 6, 12, 24, 48, 72] as const
export type HoldHours = (typeof HOLD_HOURS_OPTIONS)[number]
/** 名額保留時數預設（events.transfer_hold_hours default） */
export const HOLD_HOURS_DEFAULT: HoldHours = 24

/** 活動名稱 1～60 字，去頭尾空白後算（events_title_check） */
export const EVENT_TITLE_MAX = 60
/** 說明最多 2000 字（events_description_check） */
export const EVENT_DESCRIPTION_MAX = 2000
/** 地點最多 100 字（events_location_check） */
export const EVENT_LOCATION_MAX = 100
/** 名額上限 1～500（events_capacity_check） */
export const EVENT_CAPACITY_MIN = 1
export const EVENT_CAPACITY_MAX = 500
/** 名額上限預設（events.capacity default） */
export const EVENT_CAPACITY_DEFAULT = 10
/** 每筆最多幾人：最少 1、不得超過名額上限（events_max_per_signup_check） */
export const MAX_PER_SIGNUP_MIN = 1
/** 每筆最多幾人預設（events.max_per_signup default；名額上限比它小時改用名額上限） */
export const MAX_PER_SIGNUP_DEFAULT = 5
/** 每人費用 0～999,999 的整數（events_fee_check） */
export const EVENT_FEE_MAX = 999_999
/** 幾天內不退費 0～30（events_no_refund_days_check） */
export const NO_REFUND_DAYS_MAX = 30
/** 幾天內不退費預設（events.no_refund_days default） */
export const NO_REFUND_DAYS_DEFAULT = 3
/** 取消與退費說明的補充文字最多 500 字（events_refund_note_check） */
export const REFUND_NOTE_MAX = 500
/** 取消原因 1～200 字（events_cancel_reason_check、event_signups_cancel_reason_check） */
export const CANCEL_REASON_MAX = 200

/** 每場題目最多 30 題，含停用的（event_questions_guard 的 QUESTION_LIMIT） */
export const QUESTION_LIMIT = 30
/** 題目文字 1～100 字，去頭尾空白後算（event_questions_label_check） */
export const QUESTION_LABEL_MAX = 100
/** 題目說明最多 200 字（event_questions_help_check） */
export const QUESTION_HELP_MAX = 200
/** 單選、多選 2～20 個選項（event_questions_options_count_check） */
export const CHOICE_OPTIONS_MIN = 2
export const CHOICE_OPTIONS_MAX = 20
/** 下拉選單 2～50 個選項（event_questions_options_count_check） */
export const DROPDOWN_OPTIONS_MIN = 2
export const DROPDOWN_OPTIONS_MAX = 50
/** 每個選項 1～50 字（規格 §5.2；資料庫沒有 check，由這裡檢查） */
export const OPTION_TEXT_MAX = 50
/** 線性刻度最小值只能是 0 或 1（event_questions_scale_check） */
export const SCALE_MIN_VALUES = [0, 1] as const
/** 線性刻度最大值 2～10（event_questions_scale_check） */
export const SCALE_MAX_MIN = 2
export const SCALE_MAX_MAX = 10
/**
 * 線性刻度兩端文字最多 20 字。
 * 規格與資料庫都沒有定這個上限，這是畫面端自己定的（待規格確認）。
 */
export const SCALE_LABEL_MAX = 20

/** 回答：簡答最多 100 字（event_signup_create 逐題檢查） */
export const SHORT_TEXT_MAX = 100
/** 回答：段落最多 1000 字（event_signup_create 逐題檢查） */
export const PARAGRAPH_MAX = 1000
/** 回答：「其他」後面填的文字 1～100 字（event_signup_create 逐題檢查） */
export const OTHER_TEXT_MAX = 100
/** 回答：數字題 0～99,999 的整數（event_signup_create 逐題檢查） */
export const NUMBER_ANSWER_MAX = 99_999

/** 報名者姓名 1～30 字（event_signups_name_check、event_signup_create） */
export const SIGNUP_NAME_MAX = 30
/** 每場候補最多 50 筆（event_signup_create） */
export const WAITLIST_LIMIT = 50

/** 收款帳號：銀行名稱、戶名 1～30 字（tenant_payment_bank_name_check、tenant_payment_account_name_check） */
export const BANK_NAME_MAX = 30
export const ACCOUNT_NAME_MAX = 30
/** 收款帳號：銀行代碼 3 碼（tenant_payment_bank_code_check） */
export const BANK_CODE_RE = /^[0-9]{3}$/
/** 收款帳號：帳號 6～16 碼數字（tenant_payment_account_number_check） */
export const ACCOUNT_NUMBER_RE = /^[0-9]{6,16}$/
/** 末 5 碼：剛好 5 個數字（event_signups_last5_check、event_signup_report_transfer） */
export const LAST5_RE = /^[0-9]{5}$/

/** 活動結束（已取消的從取消時間）滿幾天刪除報名個資（event_daily_cleanup） */
export const PURGE_AFTER_DAYS = 90
/** 刪除前幾天起在名單頁提醒（規格 §5.11） */
export const PURGE_WARNING_DAYS = 14

/** 讀取失敗時給使用者看的一句話（規格 §7）。不可顯示成「額滿」「找不到」「0 筆」。瀏覽器端元件也可以引用。 */
export const EVENT_READ_FAILED_MESSAGE = '目前無法取得資料，請稍後再試'
