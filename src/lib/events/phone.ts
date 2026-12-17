// src/lib/events/phone.ts
// 報名者電話：只收台灣手機（09 開頭共 10 碼，規格 §5.3）。
// 規則與資料庫 event_signup_create 相同：先去掉所有非 0～9 的字元，再比對格式。
// 這個檔瀏覽器端元件也可以 import。

/** 正規化之後的台灣手機格式（與 event_signups_phone_check 相同） */
export const TW_MOBILE_RE = /^09[0-9]{8}$/

/** 去掉空白、連字號等非數字後符合 09 開頭 10 碼就回傳數字字串；否則回 null */
export function normalizeTwMobile(input: string | null | undefined): string | null {
  const digits = (input ?? '').replace(/[^0-9]/g, '')
  return TW_MOBILE_RE.test(digits) ? digits : null
}

/**
 * 畫面上顯示手機號碼：0912345678 → 0912-345-678。
 * 不是 09 開頭 10 碼（例如已經有連字號、位數不對）就原樣回傳。
 * 只給畫面顯示用；匯出檔與複製電話照存進資料庫的原樣，不要經過這支。
 */
export function formatTwMobile(phone: string): string {
  return TW_MOBILE_RE.test(phone)
    ? `${phone.slice(0, 4)}-${phone.slice(4, 7)}-${phone.slice(7)}`
    : phone
}
