// 預約流程改版 v2 第 2 階段（請假與改期）e2e 專用測試資料——【骨架，尚未實作】
//
// 這個檔現在只有型別與函式簽章，每個函式一被呼叫就丟「尚未實作」，
// 不讀 .env.local、不建立資料庫連線、不寫任何資料。
// 實作時機：包 3a／3b／4a／4b 合併進整合分支、而且第 2 階段的 SQL 已在正式庫執行之後（包 6）。
// 設計（每個案例要建什麼、怎麼清、風險）寫在
//   docs/superpowers/plans/2026-12-02-bfv2-pr3-pkg6-prep.md 第 3 節。
//
// 實作時沿用 tests/e2e/bfv2-fixture.ts 的做法（不改那個檔，只照抄寫法或 import 它匯出的函式）：
//   - service role 直接寫：租戶、帳號、成員、服務、購買、時段，以及「把預約上存的取消期限改成過去」
//     與「把購買的到期日改成上課前」這兩個時間條件。
//   - 預約一律以學員身分呼叫 book_with_purchase（走資料庫函式，名額、成班、歷程、明細才會一致）。
//     學員登入走 generateLink＋verifyOtp，不走密碼登入（不吃畫面登入的頻率上限）。
//   - 請假申請、臨時取消、代改期、關閉時段一律從畫面操作，fixture 不預先做。
//   - slug 與 email 前綴 bfv2e2e-p2-（仍以 bfv2e2e- 開頭，既有的 cleanupBfv2E2e() 會一併清掉）。

/** 這一組測試資料的 slug 與 email 前綴（以 bfv2e2e- 開頭，既有清理函式涵蓋得到） */
export const P2_E2E_PREFIX = 'bfv2e2e-p2-'

/** 每個案例一個服務，畫面上用服務名稱找對應的卡片（同第 1 階段的做法） */
export const P2_SVC = {
  /** 案例 1：團班（名額 4、開班 2、取消期限 24 小時） */
  groupFormation: 'E2E 成班團班',
  /** 案例 2：一對一（名額 1、開班 1） */
  soloConfirm: 'E2E 一對一直接成立',
  /** 案例 3：一對一，預約上存的取消期限改成過去；另有一個同服務的空時段當改期目標 */
  leaveReschedule: 'E2E 請假改期',
  /** 案例 4：一對一，預約上存的取消期限改成過去 */
  leaveReject: 'E2E 請假不同意',
  /** 案例 5：一對一，預約上存的取消期限改成過去（落在臨時取消的時間窗） */
  lateCancel: 'E2E 學員臨時取消',
  /** 案例 6：一對一，Owner 的時段與助教的時段各一筆，取消期限都改成過去 */
  staffScope: 'E2E 助教操作範圍',
  /** 案例 7：一對一，原時段一筆預約＋同服務的空時段當改期目標 */
  coachReschedule: 'E2E 教練代改期',
  /** 案例 8：團班（名額 4、開班 2），兩位學員各一筆（已成班） */
  closeSlot: 'E2E 關閉時段',
  /** 案例 9：一對一，學員的購買到期日早於上課時間 */
  expiry: 'E2E 堂數快到期',
} as const

export type P2CaseKey = keyof typeof P2_SVC

type Account = { email: string; name: string; userId: string }
type MemberAccount = Account & { memberId: string }

/** 時段的定位資訊（公開頁用 service＋date 帶網址；行事曆用 week 帶網址、用 data-slot-id 找方塊） */
export type SlotRef = {
  slotId: string
  startAt: string
  /** 開始時間的 UTC 日期 yyyy-MM-dd（公開頁以這個日期分組，同 group-slot-visibility 的做法） */
  dateUtc: string
  /** 開始時間的台灣日期 yyyy-MM-dd（行事曆 /calendar?view=week&week= 用） */
  weekKey: string
}

export type Bfv2P2E2e = {
  ts: number
  tenantId: string
  tenantSlug: string
  tenantName: string
  owner: MemberAccount
  staff: MemberAccount
  /** 主要學員：案例 1～9 都有他的資料 */
  customerA: Account
  /** 第二位學員：案例 1（從畫面預約成班）、案例 8（同時段第二筆） */
  customerB: Account
  cases: {
    groupFormation: { serviceId: string; slot: SlotRef; bookingIdA: string }
    soloConfirm: { serviceId: string; slot: SlotRef }
    leaveReschedule: { serviceId: string; slot: SlotRef; bookingId: string; target: SlotRef }
    leaveReject: { serviceId: string; slot: SlotRef; bookingId: string }
    lateCancel: { serviceId: string; slot: SlotRef; bookingId: string }
    staffScope: {
      serviceId: string
      ownerSlot: SlotRef
      ownerSlotBookingId: string
      staffSlot: SlotRef
      staffSlotBookingId: string
    }
    coachReschedule: { serviceId: string; slot: SlotRef; bookingId: string; target: SlotRef }
    closeSlot: { serviceId: string; slot: SlotRef; bookingIdA: string; bookingIdB: string }
    expiry: { serviceId: string; slot: SlotRef; purchaseId: string; purchaseExpiresAt: string }
  }
}

/** 直接讀資料庫的預約（驗證畫面操作真的寫進資料庫） */
export type P2BookingRow = {
  status: string
  slot_id: string
  cancel_category: string | null
  cancel_reason: string | null
  cancel_actor_role: string | null
  class_disposition: string | null
  rescheduled_from_booking_id: string | null
}

/** 直接讀資料庫的請假申請 */
export type P2LeaveRequestRow = {
  id: string
  status: string
  requested_slot_id: string | null
  handle_note: string | null
  handled_by_system: boolean
}

/** 清理後的殘留數（全部要是 0） */
export type P2Leftovers = { tenants: number; users: number; leaveRequests: number }

function notImplemented(what: string): never {
  throw new Error(
    `bfv2 第 2 階段 e2e：${what} 尚未實作（骨架，見 2026-12-02-bfv2-pr3-pkg6-prep.md）`,
  )
}

/** 先清掉前次中斷留下的 bfv2e2e- 資料，再建立第 3 節列的全部資料；建到一半失敗要清掉再丟錯 */
export async function setupBfv2P2E2e(): Promise<Bfv2P2E2e> {
  return notImplemented('setupBfv2P2E2e()')
}

/** 刪掉所有 bfv2e2e- 開頭的租戶（連帶刪掉請假申請等）與使用者；預計直接呼叫 cleanupBfv2E2e() */
export async function cleanupBfv2P2E2e(): Promise<void> {
  return notImplemented('cleanupBfv2P2E2e()')
}

/** 清理後的殘留數：租戶、使用者，以及 customer_id 屬於 bfv2e2e- 帳號的請假申請 */
export async function countBfv2P2E2eLeftovers(): Promise<P2Leftovers> {
  return notImplemented('countBfv2P2E2eLeftovers()')
}

export async function readBookingP2(bookingId: string): Promise<P2BookingRow> {
  return notImplemented(`readBookingP2(${bookingId})`)
}

/** 某學員在某時段未取消的預約（改期後找新預約用） */
export async function findActiveBookingP2(
  slotId: string,
  customerId: string,
): Promise<P2BookingRow & { id: string }> {
  return notImplemented(`findActiveBookingP2(${slotId}, ${customerId})`)
}

/** 某筆預約的請假申請，舊的在前 */
export async function readLeaveRequestsP2(bookingId: string): Promise<P2LeaveRequestRow[]> {
  return notImplemented(`readLeaveRequestsP2(${bookingId})`)
}

/** 時段的狀態與成班時間 */
export async function readSlotP2(
  slotId: string,
): Promise<{ status: string; formed_at: string | null }> {
  return notImplemented(`readSlotP2(${slotId})`)
}

/** 購買的已用堂數與明細加總（驗證「已用堂數＝−明細加總」） */
export async function purchaseUsageP2(
  purchaseId: string,
): Promise<{ classesUsed: number; ledgerSum: number }> {
  return notImplemented(`purchaseUsageP2(${purchaseId})`)
}
