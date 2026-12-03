// 活動報名公開端（活動頁、結果頁、查詢）共用的畫面文字與網址格式。
// 這個檔瀏覽器端元件也可以 import（不含伺服器端專用程式）。
import { EVENT_READ_FAILED_MESSAGE } from '@/lib/events/event-terms'
import { formatTaipeiDateTime, formatTaipeiTime, taipeiDateKey } from '@/lib/taipei-time'

/** 讀取失敗（規格 §7）：不可顯示成「額滿」「找不到」 */
export const READ_FAILED_MESSAGE = EVENT_READ_FAILED_MESSAGE
/** 對照不到原因的失敗 */
export const GENERIC_FAILED_MESSAGE = '操作失敗，請稍後再試'
/** 送出報名失敗、原因不明（規格 §7） */
export const SUBMIT_FAILED_MESSAGE = '送出失敗，請稍後再試'
export const EVENT_NOT_FOUND_MESSAGE = '找不到這場活動'
export const SIGNUP_NOT_FOUND_MESSAGE = '找不到這筆報名'
/** 報名資料已滿 90 天被刪除（規格 §7、§12.1） */
export const PURGED_MESSAGE = '這場活動已結束，報名資料已刪除'
/** 查詢我的報名：手機錯、姓名錯、完全沒有這筆，一律同一句（規格 §11、§20 第 18 條） */
export const LOOKUP_NOT_FOUND_MESSAGE = '找不到符合的報名，請確認手機號碼與姓名'
/** 結果頁固定一行（規格 §10.1） */
export const BOOKMARK_HINT = '之後要查詢或補填，請回到這一頁（建議加入書籤或截圖）'
/** 表單上固定一行（規格 §12） */
export const PRIVACY_NOTE =
  '您填的資料只提供給主辦的教練，用於這場活動的聯絡與核對付款，活動結束 90 天後會刪除。'
/** 轉帳的活動但收款帳號被清掉了（規格 §7） */
export const BANK_MISSING_MESSAGE = '教練尚未提供收款帳號，請直接聯絡教練'
/** 額滿可候補時表單上方的說明（示意圖 E5） */
export const WAITLIST_INFO = '目前額滿。排候補不用付款；有人取消、空出名額時，教練會打電話給您。'

/** 報名連結的隨機字串：32 個十六進位字元（資料庫 gen_random_uuid 去掉連字號） */
export const TOKEN_RE = /^[0-9a-f]{32}$/
/** 網址上的活動代碼 */
export const EVENT_CODE_RE = /^[A-Za-z0-9_-]{1,64}$/
/** 網址上的教練代號 */
export const TENANT_SLUG_RE = /^[A-Za-z0-9-]{1,100}$/

export function eventPagePath(tenantSlug: string, code: string): string {
  return `/${tenantSlug}/events/${code}`
}

export function resultPagePath(tenantSlug: string, code: string, token: string): string {
  return `/${tenantSlug}/events/${code}/s/${token}`
}

/** 金額顯示：NT$ 1,000 */
export function formatNtd(amount: number): string {
  return `NT$ ${Math.round(amount).toLocaleString('en-US')}`
}

/**
 * 活動時間（台灣時間）。同一天：2026/12/20（日）10:00–12:00；
 * 跨天：2026/12/20（日）22:00–2026/12/21（一）02:00。withYear 為 false 時不寫年份。
 */
export function formatEventRange(
  startAt: string,
  endAt: string,
  options: { withYear?: boolean } = { withYear: true },
): string {
  const start = formatTaipeiDateTime(startAt, options)
  if (taipeiDateKey(startAt) === taipeiDateKey(endAt)) return `${start}–${formatTaipeiTime(endAt)}`
  return `${start}–${formatTaipeiDateTime(endAt, options)}`
}

/** 每人費用：免費／NT$ 500 */
export function formatFee(fee: number): string {
  return fee > 0 ? formatNtd(fee) : '免費'
}

/** 手機顯示：0912-345-678（不是 10 碼就照原樣） */
export function formatTwMobile(phone: string): string {
  return /^[0-9]{10}$/.test(phone)
    ? `${phone.slice(0, 4)}-${phone.slice(4, 7)}-${phone.slice(7)}`
    : phone
}
