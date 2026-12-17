// src/lib/events/revalidate.ts
// 活動會擋住帶活動教練同時間的時段（規格 §13.1；資料庫 public_bookable_slots 查詢當下判斷）。
// 公開頁的時段清單有 60 秒快取（src/app/api/public/slots、slot-days），
// 活動的建立、更新、開放、停止、重新開放、刪除、取消一寫入成功就清掉這個教練團隊的快取，
// 學員才不會在快取期間看到剛被擋住、或看不到剛恢復的時段。
// 各個活動動作只呼叫這一支，不各寫一份。
import { revalidateTag } from 'next/cache'
import { publicSlotsTag } from '@/lib/cache-tags'

/** 活動寫入成功後呼叫：清這個教練團隊公開時段的快取 */
export function revalidateEventSlotBlocking(tenantId: string): void {
  revalidateTag(publicSlotsTag(tenantId))
}
