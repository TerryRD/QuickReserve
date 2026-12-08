// 教練端預約管理清單的分頁（terry 2026-12-03 看板第 1 題）：一頁 20 筆，頁數記在網址。
// 純資料進、純資料出；資料庫查詢在 page.tsx。
// 為什麼要分頁：資料庫一次最多回 1000 筆，以前一次列全部，超過時較舊的預約會不見、而且沒有提示。

/** 一頁幾筆 */
export const BOOKINGS_PAGE_SIZE = 20

/** 網址的 page 參數 → 頁數。不是正整數（空白、0、負數、小數、文字）一律當第 1 頁。 */
export function parsePage(raw: string | undefined): number {
  if (!raw || !/^\d+$/.test(raw)) return 1
  const n = Number(raw)
  return Number.isSafeInteger(n) && n >= 1 ? n : 1
}

/** 第幾頁要讀的列號範圍（從 0 起算、含頭含尾，給資料庫的 range 用） */
export function pageRange(page: number): { from: number; to: number } {
  const from = (page - 1) * BOOKINGS_PAGE_SIZE
  return { from, to: from + BOOKINGS_PAGE_SIZE - 1 }
}

/** 總共幾頁（0 筆也算 1 頁，畫面顯示「尚無預約」） */
export function totalPages(total: number): number {
  return Math.max(1, Math.ceil(total / BOOKINGS_PAGE_SIZE))
}

export type PageSummary = {
  page: number
  totalPages: number
  total: number
  /** 這一頁是第幾筆到第幾筆（從 1 起算）；0 筆時兩個都是 0 */
  firstNo: number
  lastNo: number
  hasPrev: boolean
  hasNext: boolean
}

/** 這一頁在畫面上要顯示的頁碼與筆數。page 應該已經落在 1～總頁數之間（page.tsx 會先處理超過的情況）。 */
export function pageSummary(page: number, total: number, rowsOnPage: number): PageSummary {
  const pages = totalPages(total)
  const firstNo = rowsOnPage === 0 ? 0 : (page - 1) * BOOKINGS_PAGE_SIZE + 1
  return {
    page,
    totalPages: pages,
    total,
    firstNo,
    lastNo: rowsOnPage === 0 ? 0 : firstNo + rowsOnPage - 1,
    hasPrev: page > 1,
    hasNext: page < pages,
  }
}

/** 預約管理清單的網址：篩選是「全部」時不帶 status，第 1 頁時不帶 page */
export function bookingsHref(filter: string, page: number): string {
  const qs = new URLSearchParams()
  if (filter !== 'all') qs.set('status', filter)
  if (page > 1) qs.set('page', String(page))
  const s = qs.toString()
  return `/bookings${s ? `?${s}` : ''}`
}
