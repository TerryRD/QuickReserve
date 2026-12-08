// 讀「可能超過 1000 筆」的查詢用的共用寫法。
// 資料庫一次最多回 1000 筆（supabase/config.toml 的 max_rows），超過時不報錯、只回前 1000 筆；
// 所以會超過的查詢要分頁讀到底。另外 .in('欄位', ids) 會把 id 放進查詢網址，id 太多網址會太長而失敗，
// 所以 id 要分批（每批 IN_ID_CHUNK 個）。
// 任何一頁、任何一批失敗都丟 onError 給的錯誤，不回部分或空的結果。

/** 資料庫一次最多回幾筆 */
export const DB_PAGE_SIZE = 1000
/** .in() 一次帶幾個 id（uuid 每個約 37 字元，200 個約 7.4 KB，網址不會太長） */
export const IN_ID_CHUNK = 200

export type PageResult<T> = { data: T[] | null; error: unknown }

/**
 * 分頁讀到底：每次讀 DB_PAGE_SIZE 筆，讀到不足一頁為止。
 * fetchPage 拿到這一頁的起訖（含）列號，回傳查詢結果（通常是 `query.range(from, to)`）。
 * 查詢必須有穩定的排序（最後一個排序欄位要唯一，例如 id），否則分頁之間可能重複或漏掉。
 * 任何一頁出錯（或沒有資料）就丟 onError(error) 回傳的錯誤。
 */
export async function readAllPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
  onError: (error: unknown) => Error,
): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += DB_PAGE_SIZE) {
    const { data, error } = await fetchPage(from, from + DB_PAGE_SIZE - 1)
    if (error || !data) throw onError(error)
    rows.push(...data)
    if (data.length < DB_PAGE_SIZE) break
  }
  return rows
}

/** 把 id 切成每批最多 size 個（給 .in() 用）；空陣列回空陣列 */
export function chunkIds<T>(ids: readonly T[], size: number = IN_ID_CHUNK): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new Error('chunkIds：每批個數必須是正整數')
  const chunks: T[][] = []
  for (let i = 0; i < ids.length; i += size) chunks.push(ids.slice(i, i + size))
  return chunks
}

/**
 * id 分批、每批分頁讀到底，依批次順序合起來。ids 是空的直接回空陣列，不查資料庫。
 * 不同批的 id 不重疊，所以同一個 id 底下的資料順序就是查詢的排序。
 */
export async function readAllPagesByIdChunks<Id, T>(
  ids: readonly Id[],
  fetchPage: (chunk: Id[], from: number, to: number) => PromiseLike<PageResult<T>>,
  onError: (error: unknown) => Error,
): Promise<T[]> {
  const rows: T[] = []
  for (const chunk of chunkIds(ids)) {
    rows.push(...(await readAllPages((from, to) => fetchPage(chunk, from, to), onError)))
  }
  return rows
}
