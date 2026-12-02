// 送出請假申請失敗時給學員看的訊息（純函式）。
// 送出時資料庫會再檢查「想改去的時段」，回傳與改期相同的錯誤代碼。booking-rpc-errors 的訊息是改期的口吻，
// 用在請假對話框語氣不對的幾個代碼在這裡覆寫；其餘一律沿用 booking-rpc-errors 的對照，對照不到時是通用訊息。
// 新代碼的對照加在 booking-rpc-errors（不要在這裡補一般的對照）。
import { AppError } from '@/lib/errors'
import type { BookingRpcErrorCode } from '@/lib/booking-rpc-errors'

const SUFFIX = '請改選別的時段，或不附時段直接送出'

/** 只放語氣不合的代碼 */
export const LEAVE_SUBMIT_ERROR_OVERRIDES: Partial<Record<BookingRpcErrorCode, string>> = {
  SLOT_PAST: `想改去的時段已經開始或過了，${SUFFIX}`,
  CROSS_TENANT: `想改去的時段不是這位教練的，${SUFFIX}`,
  LATE_CANCEL_NO_REBOOK: `你在想改去的時段有臨時取消的紀錄，不能再約這個時段，${SUFFIX}`,
  PURCHASE_EXPIRES_BEFORE_CLASS: `想改去的時段在你的堂數到期日之後，請改選到期日之前的時段，或不附時段直接送出`,
}

/** toBookingAppError 轉好的錯誤 → 請假對話框要顯示的錯誤（只換訊息，代碼不變） */
export function toLeaveSubmitError(error: AppError): AppError {
  const override = Object.hasOwn(LEAVE_SUBMIT_ERROR_OVERRIDES, error.code)
    ? LEAVE_SUBMIT_ERROR_OVERRIDES[error.code as BookingRpcErrorCode]
    : undefined
  return override ? new AppError(error.code, override) : error
}
