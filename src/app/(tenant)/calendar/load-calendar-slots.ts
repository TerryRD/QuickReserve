// 教練端行事曆：查這段期間的時段與時段上的預約（page.tsx 用）。只能在伺服器端使用。
// 資料庫一次最多回 1000 筆（supabase/config.toml 的 max_rows），超過時不報錯、只回前 1000 筆。
// 月檢視一次抓 42 天，有團班或多位教練時很容易超過，所以兩個查詢都分頁讀到底；
// 預約那一查另外把時段 id 分批（每批 SLOT_ID_CHUNK 個），避免查詢網址太長。
// 任何一頁失敗都丟錯（整頁顯示讀取失敗），不回部分或空的結果。
// 分頁與分批的寫法共用 src/lib/supabase/read-all.ts。
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import {
  DB_PAGE_SIZE,
  IN_ID_CHUNK,
  readAllPages,
  readAllPagesByIdChunks,
} from '@/lib/supabase/read-all'
import type { SlotBookingRow } from './slot-roster'

type Client = SupabaseClient<Database>

/** 資料庫一次最多回 1000 筆 */
export const CALENDAR_PAGE_SIZE = DB_PAGE_SIZE
/** 預約那一查一次帶幾個時段 id */
export const SLOT_ID_CHUNK = IN_ID_CHUNK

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
  const data = await readAllPagesByIdChunks(
    input.slotIds,
    (chunk, from, to) =>
      input.supabase
        .from('bookings')
        .select('id, slot_id, status, cancel_category, cancel_deadline_at, customers(display_name)')
        .in('slot_id', chunk)
        .order('created_at')
        .order('id')
        .range(from, to),
    (error) => {
      console.error('[calendar] 讀取預約失敗', error)
      return new Error('讀取預約失敗')
    },
  )
  return data.map((b) => ({
    id: b.id,
    slot_id: b.slot_id,
    status: b.status,
    cancel_category: b.cancel_category,
    cancel_deadline_at: b.cancel_deadline_at,
    customerName: (b.customers as { display_name: string | null } | null)?.display_name ?? null,
  }))
}
