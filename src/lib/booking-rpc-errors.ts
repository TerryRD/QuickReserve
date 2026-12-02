// src/lib/booking-rpc-errors.ts
import { AppError } from '@/lib/errors'

const GENERIC_MESSAGE = '操作失敗，請稍後再試'

/** 預約相關 RPC 的錯誤代碼 → 給使用者看的白話訊息 */
export const BOOKING_RPC_ERROR_MESSAGE = {
  REASON_REQUIRED: '請填寫原因',
  REASON_TOO_LONG: '原因請不要超過 500 字',
  FORBIDDEN: '你沒有權限操作這筆預約',
  BOOKING_NOT_FOUND: '找不到這筆預約',
  INVALID_STATE: '這筆預約目前的狀態無法進行這個操作',
  SLOT_STARTED: '課程已經開始，無法取消或改期',
  SERVICE_MISMATCH: '只能改到同一個服務的時段',
  SAME_SLOT: '這就是目前的時段，請選其他時段',
  SLOT_UNAVAILABLE: '這個時段已經無法預約',
  SLOT_NOT_FOUND: '找不到這個時段',
  SLOT_FULL: '這個時段名額已滿',
  SLOT_PAST: '這個時段已經過了',
  CROSS_TENANT: '不能改到其他教練的時段',
  NO_BALANCE: '目前沒有可用的剩餘堂數，請先購買',
  PURCHASE_INVALID: '選擇的堂數已無法使用，請重新選擇',
  CUSTOMER_BLOCKED: '這位教練目前不接受您的預約',
  ALREADY_CHECKED_IN: '已經簽到過了',
  NOT_CONFIRMED: '這筆預約尚未確認，無法簽到',
  CHECKIN_TOO_EARLY: '尚未開放簽到（開課前 30 分鐘起）',
  CHECKIN_CLOSED: '課程已結束，無法簽到',
  // 預約流程 v2 第 2 階段：取消、改期、成班、關閉時段（20261203100200_bfv2_p2_booking_functions.sql）
  PAST_CANCEL_DEADLINE: '已過取消期限，無法自己取消或改期。請改送請假申請，由教練決定',
  GROUP_MIN_LOCKED: '這堂課目前剛好達到開班人數，取消或改期需要教練同意。請改送請假申請',
  PENDING_CANNOT_RESCHEDULE: '尚未確認的預約不能改期，請先取消再重新預約',
  PURCHASE_EXPIRES_BEFORE_CLASS: '這堂課的上課時間晚於堂數的到期日，請選到期日之前的時段',
  ALREADY_BOOKED: '你已經預約過這個時段',
  LATE_CANCEL_NO_REBOOK: '這個時段無法再預約',
  NOT_IN_LATE_WINDOW: '只有在取消期限之後、開課之前才能登記學員臨時取消',
  SLOT_ALREADY_CLOSED: '這個時段已經關閉',
  SLOT_HAS_ATTENDANCE: '這堂課已有學員簽到，無法關閉時段',
  SETTING_MISSING: GENERIC_MESSAGE,
  // 預約流程 v2 第 2 階段：請假申請（20261203100300_bfv2_p2_leave_functions.sql）
  LEAVE_NOT_NEEDED: '這筆預約目前可以直接取消或改期，不需要送請假申請',
  LEAVE_ALREADY_PENDING: '這筆預約已經有一筆審核中的請假申請',
  LEAVE_ALREADY_REJECTED: '教練已回覆不同意，這筆預約無法再送請假申請',
  LEAVE_SLOT_INVALID: '想改去的時段已經無法預約，請重新選擇或不附時段',
  LEAVE_NO_SLOT: '學員沒有附上想改去的時段，無法同意改期',
  LEAVE_NOT_FOUND: '找不到這筆請假申請',
  INVALID_DECISION: GENERIC_MESSAGE,
  // 活動擋住同時間的時段（20261204100000_event_slot_blocking.sql）。不寫活動名稱（terry 已定）
  SLOT_EVENT_BLOCKED: '這個時間有活動，不能預約',
} as const satisfies Record<string, string>

export type BookingRpcErrorCode = keyof typeof BOOKING_RPC_ERROR_MESSAGE

/** 這些代碼表示系統設定或程式送錯參數，畫面只顯示通用訊息，但要留下紀錄供排查 */
const LOGGED_CODES: ReadonlySet<BookingRpcErrorCode> = new Set<BookingRpcErrorCode>([
  'SETTING_MISSING',
  'INVALID_DECISION',
])

// 較長的代碼先比對，避免短代碼剛好是長代碼的一部分時誤判
const CODES_LONGEST_FIRST = (Object.keys(BOOKING_RPC_ERROR_MESSAGE) as BookingRpcErrorCode[]).sort(
  (a, b) => b.length - a.length,
)

/** 把 RPC 錯誤轉成給使用者看的 AppError。未知錯誤回傳通用訊息，並用 console.error 留下原始訊息供除錯。 */
export function toBookingAppError(error: { message?: string } | null | undefined): AppError {
  const message = error?.message ?? ''
  const code = CODES_LONGEST_FIRST.find((c) => message.includes(c))
  if (code) {
    if (LOGGED_CODES.has(code)) console.error('[booking-rpc]', error)
    return new AppError(code, BOOKING_RPC_ERROR_MESSAGE[code])
  }
  console.error('[booking-rpc]', error)
  return new AppError('UNKNOWN', GENERIC_MESSAGE)
}
