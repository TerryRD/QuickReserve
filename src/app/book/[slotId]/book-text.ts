// 預約確認頁的文字與堂數選單的整理（純函式；計畫任務 21、示意圖 M5）。
// 第 2 階段起用堂數預約一送出就成立，不再寫「待確認」「等教練確認」。
import { taipeiParts } from '@/lib/taipei-time'
import {
  purchaseDisplayName,
  purchaseUsableForSlot,
} from '@/app/[tenantSlug]/purchases/purchase-display'
import type { PurchaseOption } from './book-form'

export const BOOK_FORM_TEXT = {
  /** 頁首說明 */
  hint: '確認資訊後送出，預約立即成立。',
  rescheduleHint: '送出後原預約會取消，新預約立即成立。',
  /** 改期模式的提示框 */
  rescheduleNotice: 'ⓘ 您正在改期。原預約會取消，新預約立即成立，堂數不會多扣。',
  submit: '確認預約',
  footnote: '送出後預約立即成立。',
  rescheduleFootnote: '原預約會取消，新預約立即成立。',
  expiresBeforeClass: '到期日早於上課時間，這堂課不能用',
  allExpiredTitle: '你的堂數在這堂課之前就到期了',
} as const

/** 教練公開頁上方的說明（教練沒有填自我介紹時；計畫任務 21 Step 1b） */
export const PUBLIC_PAGE_DEFAULT_INTRO =
  '在下方選擇您想預訂的服務、日期與時段。選好時段送出，預約立即成立。'

/** 取消政策：開始前 N 小時以上可自己取消或改期，堂數退回；之後要送請假申請，由教練決定。 */
export function cancelPolicyText(hours: number): { before: string; strong: string; after: string } {
  return {
    before: '開始前',
    strong: `${hours} 小時`,
    after: '以上可自己取消或改期，堂數退回；之後要送請假申請，由教練決定。',
  }
}

/**
 * 「這個時段有沒有被活動擋住」的查詢結果（資料庫 slot_blocked_by_event）→ 確認頁要怎麼處理。
 * - 回 true：被擋，顯示不能預約；回 false：沒被擋，照常往下。
 * - 查詢錯誤、回傳不是 true／false：讀取失敗，擋下（不可當成沒被擋）。
 * - 唯一例外：資料庫還沒有這支函式（錯誤代碼 PGRST202）。那時資料庫也還沒有擋預約的檢查
 *   （兩者在同一個 SQL 檔），學員本來就約得到，「沒被擋」是事實，所以照常往下。
 */
export function slotEventBlockState(result: {
  data: unknown
  error: { code?: string } | null
}): 'blocked' | 'not_blocked' | 'load_failed' {
  if (result.error) return result.error.code === 'PGRST202' ? 'not_blocked' : 'load_failed'
  if (typeof result.data !== 'boolean') return 'load_failed'
  return result.data ? 'blocked' : 'not_blocked'
}

type PurchaseRow = {
  id: string
  origin?: string | null
  classes_total: number
  classes_used: number
  expires_at: string | null
  service_packages: { name: string } | null
}

/**
 * 堂數選單：每一筆標出這堂課能不能用；預設選「最快到期、而且到期日不早於上課時間」的那一筆
 * （rows 已依到期日由早到晚排序，沒有到期日的排最後）。一筆都不能用時 defaultPurchaseId 為 null。
 */
export function buildPurchaseOptions(
  rows: readonly PurchaseRow[],
  slotStartAt: string,
): { options: PurchaseOption[]; defaultPurchaseId: string | null } {
  const options = rows.map((p) => ({
    id: p.id,
    name: purchaseDisplayName(p),
    classes_total: p.classes_total,
    classes_used: p.classes_used,
    expires_at: p.expires_at,
    usable: purchaseUsableForSlot(p.expires_at, slotStartAt),
  }))
  return { options, defaultPurchaseId: options.find((o) => o.usable)?.id ?? null }
}

/** 每一筆都不能用時的說明：可以改選 {最晚到期日} 以前的時段，或先購買新的堂數。 */
export function allExpiredHint(options: readonly PurchaseOption[]): string {
  const latest = options
    .map((o) => o.expires_at)
    .filter((d): d is string => d !== null)
    .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0]
  if (!latest) return '請先購買新的堂數。'
  const p = taipeiParts(latest)
  return `可以改選 ${p.month}/${p.day} 以前的時段，或先購買新的堂數。`
}
