import { test, expect, type Page } from '@playwright/test'
import { login } from './helpers'
import {
  P2_SVC,
  cleanupBfv2P2E2e,
  countBfv2P2E2eLeftovers,
  setupBfv2P2E2e,
  type Bfv2P2E2e,
} from './bfv2-p2-fixture'

/**
 * 預約流程改版 v2 第 2 階段（請假與改期）e2e——計畫任務 34 的 9 個案例。
 *
 * ★ 尚未實作、尚未執行。
 *   - 9 個案例全部用 test.fixme 標記：Playwright 會列為「略過」，不會算成通過。
 *     每個案例的內容在要等的畫面處呼叫 waitsFor()，它一定丟錯——
 *     就算有人把 fixme 拿掉，也只會失敗，不會默默通過。
 *   - 測試資料的函式（bfv2-p2-fixture.ts）目前也只會丟「尚未實作」，不連資料庫、不寫資料。
 *   - 要等包 3a／3b／4a／4b 合併進整合分支、第 2 階段的 SQL 在正式庫執行並部署後，由包 6 補完。
 *
 * ★ 會寫正式資料庫（實作後）：用最高權限金鑰建立／刪除 bfv2e2e-p2- 開頭的測試租戶與帳號。
 *   - 不可加進 .github/workflows/e2e.yml 的白名單（那份白名單只放不寫資料的檔）。
 *   - 要跑必須先向司令登記 e2e 席位，並經 terry 同意；不可與整合測試或其他 e2e 同時跑（登入頻率上限）。
 *
 * 測試資料、清理方式、對真實使用者的影響：docs/superpowers/plans/2026-12-02-bfv2-pr3-pkg6-prep.md 第 3 節。
 * 每個案例的註解寫：依賴哪一包的畫面、對應的人工實測項目（計畫的 H 幾）、前置資料、步驟、要驗證的畫面與資料。
 */

let ctx: Bfv2P2E2e

test.beforeAll(async () => {
  test.setTimeout(180_000)
  ctx = await setupBfv2P2E2e()
})

test.afterAll(async () => {
  test.setTimeout(120_000)
  await cleanupBfv2P2E2e()
  // 清完要真的是 0（第 1 階段的 countBfv2E2eLeftovers 寫了但沒有任何測試呼叫，這一支補上）
  expect(await countBfv2P2E2eLeftovers()).toEqual({ tenants: 0, users: 0, leaveRequests: 0 })
})

type Who = 'owner' | 'staff' | 'customerA' | 'customerB'

/** 從畫面登入（走 /login 表單，算一次密碼登入；整支預估次數見文件第 3 節） */
async function loginAs(page: Page, who: Who) {
  await login(page, ctx[who].email)
}

/**
 * 標明「這一步要等某一包的畫面合併後才寫得出來」。一定丟錯。
 * 選擇器與畫面文字一律等那一包合併後照實際畫面寫，現在不猜。
 */
function waitsFor(pkg: '3a' | '3b' | '4a' | '4b', what: string): never {
  throw new Error(`尚未實作：要等包 ${pkg} 合併後補上——${what}`)
}

test.fixme(`1. 兩位學員先後預約同一個團班時段：第二位在公開頁看得到、人數正確；預約後雙方看到已成班（${P2_SVC.groupFormation}）`, async ({
  page,
}) => {
  // 依賴：包 3b（公開頁、確認頁、我的預約卡片的成班顯示）
  // 對應：H1、H3（學員那一半）
  // 前置（fixture）：團班服務（名額 4、開班 2、取消期限 24 小時），8 天後一個時段；
  //   學員 A、B 各一筆 5 堂的購買；學員 A 已用資料庫函式預約（1/4，尚未成班）。
  // 步驟：
  //   1. 學員 B 登入 → 公開頁帶 service 與 date → 時段按鈕顯示「1/4」→ 前往預約 → 確認頁送出
  //   2. 學員 B 的我的預約：這張卡片是已確認、已成班
  //   3. 學員 A 另開一個 browser context 登入：同一張卡片也顯示已成班
  // 驗證（資料）：時段 formed_at 有值；兩筆預約都是 confirmed；兩筆購買各用 1 堂、明細加總一致。
  const c = ctx.cases.groupFormation
  await loginAs(page, 'customerB')
  await page.goto(`/${ctx.tenantSlug}?service=${c.serviceId}&date=${c.slot.dateUtc}`)
  waitsFor('3b', '公開頁時段按鈕的人數文字、確認頁送出按鈕名稱、卡片「已成班」的寫法')
})

test.fixme(`2. 學員預約一對一 → 直接顯示已確認（${P2_SVC.soloConfirm}）`, async ({ page }) => {
  // 依賴：包 3b（確認頁文字、送出後的卡片）
  // 對應：H2（學員那一半；教練收到「新預約」要看站內通知，可選擇一併驗）、H5（確認頁沒有「等教練確認」）
  // 前置（fixture）：一對一服務、7 天後一個時段、學員 A 一筆 5 堂的購買；沒有預約。
  // 步驟：學員 A 登入 → /book/{時段} → 確認頁不出現「等教練確認」「逾期取消不退回」→ 送出
  //   → 我的預約：這張卡片是已確認（不是待確認），有取消與改期。
  // 驗證（資料）：預約 status = confirmed；時段額滿（一對一）。
  await loginAs(page, 'customerA')
  await page.goto(`/book/${ctx.cases.soloConfirm.slot.slotId}`)
  waitsFor('3b', '確認頁的說明文字與送出按鈕名稱（H5）、卡片的狀態標記')
})

test.fixme(`3. 過取消期限的預約：只能請假申請；附時段送出 → 教練同意改期 → 學員看到新預約（${P2_SVC.leaveReschedule}）`, async ({
  page,
}) => {
  // 依賴：包 3a（請假申請對話框）、包 3b（卡片按鈕規則）、包 4a（教練端清單的標記、明細頁的處理按鈕）
  // 對應：H6、H11（送出附時段 → 同意改期）
  // 前置（fixture）：一對一服務；原時段 9 天後、學員 A 已預約；預約上存的取消期限改成「現在 − 1 小時」；
  //   同服務另一個 10 天後的空時段（改期目標）。
  // 步驟：
  //   1. 學員 A：卡片沒有「取消預約」與「改期」，有「請假申請」與說明 → 打開對話框、填原因、選改期目標 → 送出
  //   2. Owner 登入 → 預約管理清單：這張卡片有「請假申請」標記（篩選也找得到）→ 明細 → 同意改期
  //   3. 學員 A：原卡片顯示已轉到新預約；新時段的卡片是已確認
  // 驗證（資料）：申請 status = approved_reschedule；原預約 cancelled、新預約 confirmed 且
  //   rescheduled_from_booking_id 指向原預約；購買已用堂數不變（只是搬過去）。
  await loginAs(page, 'customerA')
  await page.goto('/my-bookings')
  waitsFor('3a', '請假申請對話框的欄位、改期目標的選法、送出按鈕')
})

test.fixme(`4. 請假申請：送出 → 撤回 → 再送 → 教練不同意 → 學員看到結果、不能再送（${P2_SVC.leaveReject}）`, async ({
  page,
}) => {
  // 依賴：包 3a（對話框、申請區塊的撤回）、包 3b（卡片）、包 4a（明細頁的不同意與處理說明）
  // 對應：H11（送出 → 撤回 → 再送；送出 → 不同意）
  // 前置（fixture）：一對一服務；時段 11 天後、學員 A 已預約；預約上存的取消期限改成「現在 − 1 小時」。
  // 步驟：
  //   1. 學員 A：送出請假申請（不附時段）→ 申請區塊顯示審核中 → 撤回 → 再送一次
  //   2. Owner：明細頁按不同意，處理說明必填（空白不能送）→ 送出
  //   3. 學員 A：申請區塊顯示不同意與教練的說明；卡片不再有「請假申請」按鈕
  // 驗證（資料）：這筆預約的申請依序是 withdrawn、rejected；預約仍是 confirmed。
  await loginAs(page, 'customerA')
  await page.goto('/my-bookings')
  waitsFor('3a', '申請區塊的狀態文字與撤回按鈕')
})

test.fixme(`5. Owner 登記學員臨時取消 → 學員端顯示不退回；公開頁該時段仍不開放（${P2_SVC.lateCancel}）`, async ({
  page,
}) => {
  // 依賴：包 4a（學員臨時取消對話框）、包 3b（卡片的取消摘要、公開頁）
  // 對應：H9（Owner 那一半；助教那一半在案例 6）
  // 前置（fixture）：一對一服務；時段 12 天後、學員 A 已預約；預約上存的取消期限改成「現在 − 1 小時」
  //   （落在「取消期限之後、開課之前」的臨時取消時間窗）。
  // 步驟：
  //   1. Owner 登入 → 預約管理 → 這張卡片按「學員臨時取消」→ 原因必填 → 送出
  //   2. 學員 A：卡片顯示已取消、學員臨時取消、不退回
  //   3. 未登入（或學員 B）開公開頁帶 service 與 date：這個時段不出現
  // 驗證（資料）：cancel_category = late_cancel、class_disposition = forfeited；時段仍額滿（名額繼續佔用）。
  await loginAs(page, 'owner')
  await page.goto('/bookings')
  await expect(page.getByRole('heading', { level: 1, name: '預約管理' })).toBeVisible()
  waitsFor('4a', '「學員臨時取消」按鈕與對話框')
})

test.fixme(`6. 助教：看不到「學員臨時取消」；別人時段的預約沒有任何按鈕（${P2_SVC.staffScope}）`, async ({
  page,
}) => {
  // 依賴：包 4a（教練端按鈕規則 tenantBookingActions 接上畫面）
  // 對應：H9（助教那一半）、H15
  // 前置（fixture）：一對一服務；Owner 的時段與助教的時段各一筆學員 A 的預約（13、14 天後），
  //   兩筆的取消期限都改成「現在 − 1 小時」（這樣 Owner 會看到臨時取消，助教看不到才有意義）。
  // 步驟：
  //   1. 助教登入 → 預約管理：Owner 時段那張卡片只有「明細」連結、沒有任何按鈕
  //   2. 助教自己時段那張：沒有「學員臨時取消」，有「取消」「代改期」
  //      （規則依 src/app/(tenant)/bookings/booking-display.ts 的 tenantBookingActions）
  //   3. 助教開 Owner 時段那筆的明細頁：沒有任何操作按鈕
  // 驗證：只看畫面（不送出任何動作）。
  await loginAs(page, 'staff')
  await page.goto('/bookings')
  await expect(page.getByRole('heading', { level: 1, name: '預約管理' })).toBeVisible()
  waitsFor('4a', '第 2 階段後助教卡片上的按鈕組合')
})

test.fixme(`7. 教練從行事曆時段視窗挑一位學員代改期（${P2_SVC.coachReschedule}）`, async ({
  page,
}) => {
  // 依賴：包 4b（時段視窗的學員名單與代改期入口）、包 4a（代改期畫面 /bookings/[bookingId]/reschedule）
  // 對應：H10（入口 C）
  // 前置（fixture）：一對一服務；原時段 15 天後、學員 A 已預約（還在取消期限內）；同服務 16 天後一個空時段。
  // 步驟：
  //   1. Owner 登入 → /calendar?view=week&week={原時段的台灣日期}
  //   2. 用 data-slot-id 找到原時段的方塊（week-grid.tsx 的 data-testid="week-slot"）→ 點開時段視窗
  //   3. 在學員名單挑學員 A → 代改期 → 選新時段、填原因 → 送出
  //   4. 學員 A：原卡片顯示已轉到新預約；新卡片已確認
  // 驗證（資料）：原預約 cancelled、新預約 confirmed、rescheduled_from_booking_id 指向原預約。
  const c = ctx.cases.coachReschedule
  await loginAs(page, 'owner')
  await page.goto(`/calendar?view=week&week=${c.slot.weekKey}`)
  await page.locator(`[data-testid="week-slot"][data-slot-id="${c.slot.slotId}"]`).first().click()
  waitsFor('4b', '時段視窗裡的學員名單與「代改期」入口')
})

test.fixme(`8. 關閉有 2 筆預約的時段 → 兩位學員的預約都顯示教練取消、已退回（${P2_SVC.closeSlot}）`, async ({
  page,
}) => {
  // 依賴：包 4b（時段視窗的「關閉時段」）、包 3b（卡片的取消摘要）
  // 對應：H12
  // 前置（fixture）：團班服務（名額 4、開班 2）；17 天後一個時段，學員 A、B 各已預約（2/4，已成班，
  //   不會被自動取消的排程挑到）。
  // 步驟：
  //   1. Owner 登入 → 行事曆週檢視 → 點這個時段 → 關閉時段 → 原因必填 → 送出
  //   2. 學員 A 登入：卡片顯示已取消、教練取消、已退回 1 堂
  //   3. 學員 B：看資料庫就好（省一次登入），或另開 context 看畫面
  // 驗證（資料）：兩筆預約 cancel_category = coach_cancelled、class_disposition = refunded；
  //   時段 status = cancelled；兩筆購買已用堂數回到 0、明細加總一致。
  const c = ctx.cases.closeSlot
  await loginAs(page, 'owner')
  await page.goto(`/calendar?view=week&week=${c.slot.weekKey}`)
  await page.locator(`[data-testid="week-slot"][data-slot-id="${c.slot.slotId}"]`).first().click()
  waitsFor('4b', '時段視窗的「關閉時段」按鈕與原因欄位')
})

test.fixme(`9. 堂數到期日早於上課時間 → 確認頁不能送出（${P2_SVC.expiry}）`, async ({ page }) => {
  // 依賴：包 3b（確認頁的到期提示，示意圖 M5）
  // 對應：H13
  // 前置（fixture）：一對一服務；18 天後一個時段；學員 A 在這個服務只有一筆購買，
  //   到期日直接寫成「上課時間 − 1 天」（還沒過期，但早於上課時間）。
  // 步驟：學員 A 登入 → /book/{時段} → 確認頁說明到期日早於上課時間、沒有可送出的按鈕（或按鈕停用）。
  // 驗證（資料）：這個時段沒有任何預約；購買已用堂數仍是 0。
  await loginAs(page, 'customerA')
  await page.goto(`/book/${ctx.cases.expiry.slot.slotId}`)
  waitsFor('3b', '確認頁對到期日的說明文字與按鈕狀態')
})
