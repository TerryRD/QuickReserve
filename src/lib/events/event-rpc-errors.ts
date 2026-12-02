// src/lib/events/event-rpc-errors.ts
// 活動報名的資料庫函式與防線丟出的錯誤代碼 → 給使用者看的白話訊息（規格 §9.3）。
// 寫法照 src/lib/booking-rpc-errors.ts。這個檔不含伺服器端專用程式，瀏覽器端元件也可以 import。
import { AppError } from '@/lib/errors'

const GENERIC_MESSAGE = '操作失敗，請稍後再試'

/** 代碼 → 訊息。實際文字以這裡為準，規格 §9.3 要與這裡一致。訊息不可含代碼、欄位名、技術原因。 */
export const EVENT_RPC_ERROR_MESSAGE = {
  EVENT_NOT_FOUND: '找不到這場活動',
  EVENT_NOT_OPEN: '這場活動目前沒有開放報名',
  SIGNUP_CLOSED: '報名已截止',
  EVENT_FULL: '剛剛額滿了',
  EVENT_FULL_CAN_WAITLIST: '剛剛額滿了，要改排候補嗎？',
  NAME_INVALID: '請填姓名（30 字以內）',
  PHONE_INVALID: '請填 09 開頭的 10 碼手機號碼',
  // 有帶 ctx.maxPerSignup 時改成「這場活動一次最多報 N 人」
  HEADCOUNT_INVALID: '人數超過這場活動一次可以報的上限',
  PHONE_ALREADY_SIGNED: '這支電話已經報名過了',
  TOO_MANY_ATTEMPTS: '送出太頻繁，請稍後再試',
  ANSWER_REQUIRED: '這一題必填',
  ANSWER_INVALID: '這一題的回答格式不對',
  LAST5_INVALID: '請填 5 個數字',
  SIGNUP_NOT_FOUND: '找不到這筆報名',
  HOLD_EXPIRED_FULL: '名額已釋出，目前已額滿。如果你已經轉帳，請直接聯絡教練',
  ALREADY_PAID: '教練已經確認收款，不能再修改',
  CANCEL_NEEDS_COACH: '已付款的報名要取消，請聯絡教練',
  // 資料庫在「沒有權限」與「狀態已經變了」兩種情形都回這個代碼
  NOT_ALLOWED: '這個動作現在不能做，請重新整理後再試',
  PAYMENT_ACCOUNT_MISSING: '還沒有設定收款帳號，請先到設定頁填寫',
  // 以下是寫資料庫函式時新增的代碼
  REASON_REQUIRED: '請填原因（200 字以內）',
  OVER_CAPACITY: '會超過名額上限，仍要繼續嗎？',
  EVENT_LOCKED_FIELD: '已經有人報名，費用、付款方式與不退費天數不能再改',
  CAPACITY_BELOW_TAKEN: '名額上限不能比已報名的人數少',
  HOST_INVALID: '請至少選一位帶活動的教練',
  EVENT_NOT_DELETABLE: '已經開放過報名的活動不能刪除，請改用「取消活動」',
  QUESTION_LOCKED:
    '已經有人報名，這一題不能刪除、不能改題型，選項也不能刪或改字；不需要的題目請改成停用',
  QUESTION_LIMIT: '每場活動最多 30 題',
  // events_assign_prefix：同一個教練團隊的報名編號英文字（A～ZZ，共 702 個）用完
  EVENT_PREFIX_EXHAUSTED: '活動數量已達上限，無法再新增活動',
} as const satisfies Record<string, string>

export type EventRpcErrorCode = keyof typeof EVENT_RPC_ERROR_MESSAGE

export type EventErrorContext = {
  /** 這場活動一筆最多幾人；有帶時 HEADCOUNT_INVALID 的訊息會寫出數字 */
  maxPerSignup?: number
}

// 較長的代碼先比對，而且前後不可以接英文大寫或底線：
// EVENT_FULL 是 EVENT_FULL_CAN_WAITLIST 的一部分，兩道保險都要有才不會比對錯。
const CODES_LONGEST_FIRST = (Object.keys(EVENT_RPC_ERROR_MESSAGE) as EventRpcErrorCode[]).sort(
  (a, b) => b.length - a.length,
)
const CODE_PATTERNS = CODES_LONGEST_FIRST.map(
  (code) => [code, new RegExp(`(^|[^A-Z_])${code}($|[^A-Z_])`)] as const,
)

function findCode(error: { message?: string } | null | undefined): EventRpcErrorCode | null {
  const message = typeof error?.message === 'string' ? error.message : ''
  if (message === '') return null
  for (const [code, re] of CODE_PATTERNS) {
    if (re.test(message)) return code
  }
  return null
}

/**
 * 取出錯誤代碼，給畫面判斷要走特別流程的情形
 * （例如 EVENT_FULL_CAN_WAITLIST 要問「要改排候補嗎」、OVER_CAPACITY 要先確認）。
 * 對照不到回 null。
 */
export function eventErrorCode(
  error: { message?: string } | null | undefined,
): EventRpcErrorCode | null {
  return findCode(error)
}

/**
 * 對照不到的錯誤要留紀錄供除錯，但不可把個資寫進紀錄：
 * 資料庫的原始錯誤可能帶著輸入值（例如唯一索引衝突的 details 會列出電話、格式錯誤的訊息會引用輸入的字串）。
 * 所以只記錯誤類別代碼與訊息，不記 details／hint，訊息裡連續 5 個以上的數字、16 個以上的十六進位字元一律遮掉
 * （電話、末 5 碼、報名連結、來源雜湊、id）。
 */
export function safeErrorForLog(error: unknown): { code: string | null; message: string } {
  const o = typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : {}
  const code = typeof o.code === 'string' ? o.code : null
  const raw = typeof o.message === 'string' ? o.message : ''
  const message = raw
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '〈id〉')
    .replace(/[0-9a-f]{16,}/gi, '〈略〉')
    .replace(/[0-9]{5,}/g, '〈略〉')
    .slice(0, 300)
  return { code, message }
}

/** 把活動相關函式的錯誤轉成給使用者看的 AppError。對照不到回通用訊息，並記錄原始錯誤供除錯。 */
export function toEventAppError(
  error: { message?: string } | null | undefined,
  ctx?: EventErrorContext,
): AppError {
  const code = findCode(error)
  if (code === 'HEADCOUNT_INVALID' && ctx?.maxPerSignup != null && ctx.maxPerSignup >= 1) {
    return new AppError(code, `這場活動一次最多報 ${ctx.maxPerSignup} 人`)
  }
  if (code) return new AppError(code, EVENT_RPC_ERROR_MESSAGE[code])
  console.error('[event-rpc]', safeErrorForLog(error))
  return new AppError('UNKNOWN', GENERIC_MESSAGE)
}
