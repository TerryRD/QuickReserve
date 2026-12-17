// 學員端堂數的顯示（購課紀錄頁、預約確認頁的堂數選單共用；純函式）。示意圖 M5、M6。
import { formatTaipeiTime, taipeiParts } from '@/lib/taipei-time'

/** customer_purchases.origin：makeup＝補堂（退回時原購買已過期，改發的 1 堂） */
export function isMakeupPurchase(origin: string | null | undefined): boolean {
  return origin === 'makeup'
}

/** 堂數的名稱：補堂寫「補堂 1 堂」；其餘用方案名稱，沒有名稱時寫「N 堂課」 */
export function purchaseDisplayName(p: {
  origin?: string | null
  classes_total: number
  service_packages: { name: string } | null
}): string {
  if (isMakeupPurchase(p.origin)) return `補堂 ${p.classes_total} 堂`
  return p.service_packages?.name ?? `${p.classes_total} 堂課`
}

/** 補堂的來源說明，例：11/20（五）19:00 一對一重訓 的退回；讀不到來源預約時為 null */
export function makeupSourceText(
  source: { startAt: string | null; serviceName: string | null } | null,
): string | null {
  if (!source?.startAt) return null
  const p = taipeiParts(source.startAt)
  const when = `${p.month}/${p.day}（${p.weekday}）${formatTaipeiTime(source.startAt)}`
  return `${when}${source.serviceName ? ` ${source.serviceName}` : ''} 的退回`
}

/** 這筆堂數能不能用在這堂課：到期日不可早於上課時間（剛好等於可以，與資料庫 book_with_purchase 相同） */
export function purchaseUsableForSlot(expiresAt: string | null, slotStartAt: string): boolean {
  return expiresAt === null || new Date(expiresAt).getTime() >= new Date(slotStartAt).getTime()
}
