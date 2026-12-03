// 教練端行事曆：查這段期間的時段與時段上的預約（page.tsx 用）。只能在伺服器端使用。
// 資料庫一次最多回 1000 筆（supabase/config.toml 的 max_rows），超過時不報錯、只回前 1000 筆。
// 月檢視一次抓 42 天，有團班或多位教練時很容易超過，所以兩個查詢都分頁讀到底；
// 預約那一查另外把時段 id 分批（每批 SLOT_ID_CHUNK 個），避免查詢網址太長。
// 任何一頁失敗都丟錯（整頁顯示讀取失敗），不回部分或空的結果。
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import type { SlotBookingRow } from './slot-roster'

type Client = SupabaseClient<Database>

/** 資料庫一次最多回 1000 筆 */
export const CALENDAR_PAGE_SIZE = 1000
/** 預約那一查一次帶幾個時段 id（每個約 37 字元，200 個約 7.4 KB，網址不會太長） */
export const SLOT_ID_CHUNK = 200

type PageResult<T> = { data: T[] | null; error: unknown }

/**
 * 分頁讀到底：每次讀 CALENDAR_PAGE_SIZE 筆，讀到不足一頁為止。
 * fetchPage 拿到這一頁的起訖（含）列號，回傳查詢結果；任何一頁出錯就丟 onError 給的錯誤。
 * 查詢必須有穩定的排序（最後一個排序欄位要唯一，例如 id），否則分頁之間可能重複或漏掉。
 */
async function readAllPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
  onError: (error: unknown) => Error,
): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += CALENDAR_PAGE_SIZE) {
    const { data, error } = await fetchPage(from, from + CALENDAR_PAGE_SIZE - 1)
    if (error || !data) throw onError(error)
    rows.push(...data)
    if (data.length < CALENDAR_PAGE_SIZE) break
  }
  return rows
}

const SLOT_COLUMNS =
  'id, start_at, end_at, status, member_id, service_id, formed_at, services(name, max_capacity, min_attendance, cancel_deadline_hours)'

/**
 * 這些成員在這段期間（開始時間 from 含、to 不含）的所有時段，依開始時間排序。
 * memberIds 是空的直接回空陣列，不查資料庫。
 */
export async function loadCalendarSlots(input: {
  supabase: Client
  memberIds: readonly string[]
  from: Date
  to: Date
}) {
  if (input.memberIds.length === 0) return []
  return readAllPages(
    (from, to) =>
      input.supabase
        .from('availability_slots')
        .select(SLOT_COLUMNS)
        .in('member_id', [...input.memberIds])
        .gte('start_at', input.from.toISOString())
        .lt('start_at', input.to.toISOString())
        .order('start_at')
        .order('id')
        .range(from, to),
    (error) => {
      console.error('[calendar] 讀取時段失敗', error)
      return new Error('讀取時段失敗')
    },
  )
}

/**
 * 這些時段上的所有預約（所有狀態，含已取消的；已取消的用來判斷時段能不能刪除）。
 * 同一個時段的預約依建立時間排序（名單的順序）；不同批的時段不重疊，所以合起來每個時段的順序不變。
 * slotIds 是空的直接回空陣列，不查資料庫。
 */
export async function loadSlotBookingRows(input: {
  supabase: Client
  slotIds: readonly string[]
}): Promise<SlotBookingRow[]> {
  const rows: SlotBookingRow[] = []
  for (let i = 0; i < input.slotIds.length; i += SLOT_ID_CHUNK) {
    const chunk = input.slotIds.slice(i, i + SLOT_ID_CHUNK)
    const data = await readAllPages(
      (from, to) =>
        input.supabase
          .from('bookings')
          .select(
            'id, slot_id, status, cancel_category, cancel_deadline_at, customers(display_name)',
          )
          .in('slot_id', chunk)
          .order('created_at')
          .order('id')
          .range(from, to),
      (error) => {
        console.error('[calendar] 讀取預約失敗', error)
        return new Error('讀取預約失敗')
      },
    )
    for (const b of data) {
      rows.push({
        id: b.id,
        slot_id: b.slot_id,
        status: b.status,
        cancel_category: b.cancel_category,
        cancel_deadline_at: b.cancel_deadline_at,
        customerName: (b.customers as { display_name: string | null } | null)?.display_name ?? null,
      })
    }
  }
  return rows
}
