import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test as base, expect, type Browser, type Locator, type Page } from '@playwright/test'
import { login } from './helpers'
import {
  P2_SVC,
  cleanupBfv2P2E2e,
  countActiveBookingsP2,
  countBfv2P2E2eLeftovers,
  findActiveBookingP2,
  purchaseUsageP2,
  readBookingP2,
  readLeaveRequestsP2,
  readSlotP2,
  setupBfv2P2E2e,
  type Bfv2P2E2e,
  type P2Role,
} from './bfv2-p2-fixture'

/**
 * 預約流程改版 v2 第 2 階段（請假與改期）e2e——計畫任務 34 的 9 個案例。
 *
 * ★ 已寫好、尚未執行。
 *   - 第 2 階段的 SQL（20261203100000～100400）在正式庫執行並部署後才能跑。
 *   - 會寫正式資料庫：用最高權限金鑰建立／刪除 bfv2e2e-p2- 開頭的測試團隊與帳號（清單見 bfv2-p2-fixture.ts 檔頭）。
 *     afterAll 清掉後斷言團隊、帳號、請假申請三項殘留都是 0。
 *   - 不可加進 .github/workflows/e2e.yml 的白名單（那份白名單只放不寫資料的檔）。
 *   - 要跑必須先向司令登記 e2e 席位，並經 terry 同意（terry 2026-12-03 同意上線當天建、跑完清掉）；
 *     不可與整合測試或其他 e2e 同時跑（登入頻率上限）。
 *
 * 登入（司令決定 D-4）：beforeAll 每個角色從畫面登入一次（共 4 次密碼登入），登入狀態存到系統暫存資料夾
 *   （不在 repo 裡），每個案例用 openAs() 開一個帶登入狀態的分頁，不再重複登入；afterAll 刪掉暫存檔。
 *   某個案例失敗時 Playwright 會換一個 worker 跑後面的案例，beforeAll 會重跑（重建資料、再登入 4 次）。
 *
 * 選擇器與畫面文字一律照目前的畫面程式（每個案例的註解寫依據的檔案）。學員端的稱呼 terry 2026-12-03 定為「您」，
 *   含稱呼的學員端文字一律照「您」的版本寫（稱呼統一那張 PR 會比這張先合進整合分支）。
 */

/** 每個角色登入狀態的暫存檔位置（系統暫存資料夾，不進 repo） */
const STORAGE_DIR = join(tmpdir(), `quickreserve-bfv2e2e-p2-${process.pid}`)
const storagePath = (who: P2Role) => join(STORAGE_DIR, `${who}.json`)

let ctx: Bfv2P2E2e | undefined

/** 每個案例用的 openAs：開一個帶某角色登入狀態的分頁；anonymous 是沒登入的分頁。案例結束時一起關掉 */
const test = base.extend<{ openAs: (who: P2Role | 'anonymous') => Promise<Page> }>({
  openAs: async ({ browser, baseURL }, provide) => {
    const contexts: Awaited<ReturnType<Browser['newContext']>>[] = []
    await provide(async (who) => {
      const context = await browser.newContext({
        baseURL,
        ...(who === 'anonymous' ? {} : { storageState: storagePath(who) }),
      })
      contexts.push(context)
      return context.newPage()
    })
    for (const c of contexts) await c.close()
  },
})

function data(): Bfv2P2E2e {
  if (!ctx) throw new Error('測試資料沒有建立（beforeAll 失敗）')
  return ctx
}

test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(240_000)
  ctx = await setupBfv2P2E2e()
  await mkdir(STORAGE_DIR, { recursive: true })
  const baseURL = testInfo.project.use.baseURL
  for (const who of ['owner', 'staff', 'customerA', 'customerB'] as const) {
    const context = await browser.newContext({ baseURL })
    try {
      const page = await context.newPage()
      await login(page, ctx[who].email)
      await context.storageState({ path: storagePath(who) })
    } finally {
      await context.close()
    }
  }
})

test.afterAll(async () => {
  test.setTimeout(120_000)
  await rm(STORAGE_DIR, { recursive: true, force: true })
  const customerIds = ctx ? [ctx.customerA.userId, ctx.customerB.userId] : []
  await cleanupBfv2P2E2e()
  // 清完要真的是 0（團隊、帳號、這次學員名下的請假申請）
  expect(await countBfv2P2E2eLeftovers(customerIds)).toEqual({
    tenants: 0,
    users: 0,
    leaveRequests: 0,
  })
})

// ---------------------------------------------------------------------------
// 找畫面元素
// ---------------------------------------------------------------------------

/**
 * 學員端「我的預約」的一張卡片（用卡片上「查看明細」連到的預約 id 辨識；改期後新舊兩張是同一個服務名稱）。
 * 依據：src/app/(customer)/my-bookings/my-bookings-view.tsx 的 BookingCard。
 */
function customerCard(page: Page, bookingId: string): Locator {
  return page
    .locator('div.rounded-2xl')
    .filter({ has: page.locator(`a[href="/my-bookings/${bookingId}"]`) })
}

/** 學員端某個服務的卡片（只有一筆預約的服務用） */
function customerCardByService(page: Page, serviceName: string): Locator {
  return page
    .locator('div.rounded-2xl')
    .filter({ has: page.getByRole('heading', { level: 3, name: serviceName, exact: true }) })
}

/** 教練端「預約管理」的一張卡片（用「明細」連到的預約 id 辨識）。依據：src/app/(tenant)/bookings/page.tsx */
function tenantCard(page: Page, bookingId: string): Locator {
  return page
    .locator('[data-slot="card"]')
    .filter({ has: page.locator(`a[href="/bookings/${bookingId}"]`) })
}

/** 學員端卡片右上角的狀態標記（StatusBadge，文字來自 booking-terms 的 BOOKING_STATUS_LABEL） */
function statusBadge(card: Locator, label: '已確認' | '已取消'): Locator {
  return card.getByText(label, { exact: true })
}

/** 行事曆週檢視裡指定時段的方塊（src/app/(tenant)/calendar/week-grid.tsx 的 data-testid、data-slot-id） */
function weekSlot(page: Page, slotId: string): Locator {
  return page.locator(`[data-testid="week-slot"][data-slot-id="${slotId}"]`).first()
}

// ---------------------------------------------------------------------------
// 案例
// ---------------------------------------------------------------------------

test(`1. 兩位學員先後預約同一個團班時段：第二位在公開頁看得到、人數正確；預約後雙方看到已成班（${P2_SVC.groupFormation}）`, async ({
  openAs,
}) => {
  // 對應：H1、H3（學員那一半）
  // 前置（fixture）：團班服務（名額 4、開班 2、取消期限 24 小時），8 天後一個時段；
  //   學員 A、B 各一筆 5 堂的購買；學員 A 已用資料庫函式預約（1/4，尚未成班）。
  const d = data()
  const c = d.cases.groupFormation
  const page = await openAs('customerB')

  // 公開頁：時段按鈕（TimeChip，src/components/booking/time-chip.tsx）團班顯示「已報名/名額」
  await page.goto(`/${d.tenantSlug}?service=${c.serviceId}&date=${c.slot.dateKey}`)
  const chip = page.locator('button[aria-pressed]').filter({ hasText: '1/4' })
  await expect(chip).toHaveCount(1, { timeout: 15_000 })
  await chip.click()
  // slot-picker.tsx：選好時段後出現「前往預約」
  await page.getByRole('link', { name: '前往預約' }).click()
  await page.waitForURL(`**/book/${c.slot.slotId}`)

  // 確認頁（book-text.ts 的 BOOK_FORM_TEXT）：預約立即成立，按鈕是「確認預約」
  await expect(page.getByText('確認資訊後送出，預約立即成立。')).toBeVisible()
  await page.getByRole('button', { name: '確認預約', exact: true }).click()
  await page.waitForURL('**/my-bookings?booked=*')

  // 學員 B：已確認、已成班（customer-booking-rules.ts 的 formationLine：剛好達開班人數時寫「已成班。這堂課目前剛好達到開班人數…」）
  const cardB = customerCardByService(page, P2_SVC.groupFormation)
  await expect(statusBadge(cardB, '已確認')).toBeVisible()
  await expect(cardB.getByText(/^已成班/)).toBeVisible()

  // 學員 A：同一個時段的卡片也是已成班
  const pageA = await openAs('customerA')
  await pageA.goto('/my-bookings')
  const cardA = customerCard(pageA, c.bookingIdA)
  await expect(statusBadge(cardA, '已確認')).toBeVisible()
  await expect(cardA.getByText(/^已成班/)).toBeVisible()

  // 資料：時段成班時間有值；兩筆預約都是已確認；兩筆購買各用 1 堂、明細加總一致
  expect((await readSlotP2(c.slot.slotId)).formed_at).not.toBeNull()
  expect((await readBookingP2(c.bookingIdA)).status).toBe('confirmed')
  const bookingB = await findActiveBookingP2(c.slot.slotId, d.customerB.userId)
  expect(bookingB.status).toBe('confirmed')
  for (const purchaseId of [c.purchaseIdA, c.purchaseIdB]) {
    expect(await purchaseUsageP2(purchaseId)).toEqual({ classesUsed: 1, ledgerSum: -1 })
  }
})

test(`2. 學員預約一對一 → 直接顯示已確認（${P2_SVC.soloConfirm}）`, async ({ openAs }) => {
  // 對應：H2（學員那一半）、H5（確認頁沒有「等教練確認」）
  // 前置（fixture）：一對一服務、7 天後一個時段、學員 A 一筆 5 堂的購買；沒有預約。
  const d = data()
  const c = d.cases.soloConfirm
  const page = await openAs('customerA')

  await page.goto(`/book/${c.slot.slotId}`)
  // 確認頁（book-confirm-view.tsx、book-text.ts）
  await expect(page.getByText('確認資訊後送出，預約立即成立。')).toBeVisible()
  await expect(page.getByText('送出後預約立即成立。')).toBeVisible()
  const body = await page.locator('body').innerText()
  expect(body).not.toContain('等教練確認')
  expect(body).not.toContain('送出預約申請')
  await page.getByRole('button', { name: '確認預約', exact: true }).click()
  await page.waitForURL('**/my-bookings?booked=*')

  // 卡片：已確認（不是待確認），有「改期」與「取消預約」（booking-change-actions.tsx）
  const card = customerCardByService(page, P2_SVC.soloConfirm)
  await expect(statusBadge(card, '已確認')).toBeVisible()
  await expect(card.getByText('待確認', { exact: true })).toHaveCount(0)
  await expect(card.getByRole('link', { name: /改期/ })).toBeVisible()
  await expect(card.getByRole('button', { name: '取消預約', exact: true })).toBeVisible()

  // 資料：預約已確認；一對一時段額滿；用 1 堂
  const booking = await findActiveBookingP2(c.slot.slotId, d.customerA.userId)
  expect(booking.status).toBe('confirmed')
  expect((await readSlotP2(c.slot.slotId)).status).toBe('booked')
  expect(await purchaseUsageP2(c.purchaseId)).toEqual({ classesUsed: 1, ledgerSum: -1 })
})

test(`3. 過取消期限的預約：只能請假申請；附時段送出 → 教練同意改期 → 學員看到新預約（${P2_SVC.leaveReschedule}）`, async ({
  openAs,
}) => {
  // 對應：H6、H11（送出附時段 → 同意改期）
  // 前置（fixture）：一對一服務；原時段 9 天後、學員 A 已預約，預約上存的取消期限改成「現在 − 1 小時」；
  //   同服務 10 天後一個空時段（改期目標，在請假對話框的 14 天範圍內）。
  const d = data()
  const c = d.cases.leaveReschedule
  const page = await openAs('customerA')
  await page.goto('/my-bookings')

  // 1. 學員：卡片沒有「取消預約」與「改期」，有「請假申請」與說明（customer-booking-rules.ts 的 PAST_DEADLINE_TEXT）
  const card = customerCard(page, c.bookingId)
  await expect(card.getByText('已過取消期限，取消或改期需要教練同意。')).toBeVisible()
  await expect(card.getByRole('button', { name: '取消預約', exact: true })).toHaveCount(0)
  await expect(card.getByRole('link', { name: /改期/ })).toHaveCount(0)
  await card.getByRole('button', { name: '請假申請', exact: true }).click()

  // 對話框（src/components/bookings/leave-request-dialog.tsx）：原因必填、想改去的時段單選
  const dialog = page.getByRole('alertdialog')
  await expect(dialog.getByText('已過取消期限，要請教練同意。', { exact: false })).toBeVisible()
  const submit = dialog.getByRole('button', { name: '送出請假申請', exact: true })
  await expect(submit).toBeDisabled()
  const slotOption = dialog.getByRole('radio')
  await expect(slotOption).toHaveCount(1, { timeout: 15_000 })
  await dialog.getByRole('textbox', { name: /請假原因/ }).fill('家裡臨時有事，想改到隔天')
  await slotOption.click()
  await expect(slotOption).toHaveAttribute('aria-checked', 'true')
  await submit.click()
  await expect(dialog).toBeHidden()
  // 卡片：請假申請審核中（my-bookings-view.tsx 的標記）、可以撤回
  await expect(card.getByText('請假申請審核中', { exact: true })).toBeVisible()
  await expect(card.getByRole('button', { name: '撤回', exact: true })).toBeVisible()

  // 2. Owner：清單的「請假申請」篩選找得到，卡片有標記與「處理請假」（page.tsx、booking-actions.tsx）
  const owner = await openAs('owner')
  await owner.goto('/bookings?status=leave')
  const tCard = tenantCard(owner, c.bookingId)
  await expect(tCard.getByText('請假申請', { exact: true })).toBeVisible()
  await tCard.getByRole('link', { name: '處理請假', exact: true }).click()
  await owner.waitForURL(`**/bookings/${c.bookingId}`)
  // 明細頁的處理區塊（leave-resolve-actions.tsx）：選「同意改期」→ 送出處理
  await owner.getByRole('radio', { name: /^同意改期/ }).check()
  await owner.getByRole('button', { name: '送出處理', exact: true }).click()
  await expect
    .poll(async () => (await readLeaveRequestsP2(c.bookingId)).map((r) => r.status))
    .toEqual(['approved_reschedule'])

  // 資料：原預約取消（改期、堂數轉到新預約）；新預約已確認、指回原預約；堂數只是搬過去
  expect(await readBookingP2(c.bookingId)).toMatchObject({
    status: 'cancelled',
    cancel_category: 'rescheduled',
    class_disposition: 'transferred',
  })
  const moved = await findActiveBookingP2(c.target.slotId, d.customerA.userId)
  expect(moved).toMatchObject({ status: 'confirmed', rescheduled_from_booking_id: c.bookingId })
  expect((await readLeaveRequestsP2(c.bookingId))[0]?.requested_slot_id).toBe(c.target.slotId)
  expect(await purchaseUsageP2(c.purchaseId)).toEqual({ classesUsed: 1, ledgerSum: -1 })

  // 3. 學員：原卡片已取消、已改期（booking-display.ts 的 cancelSummaryLine：教練改期；cancel-outcome.ts：已改期）；新卡片已確認
  await page.goto('/my-bookings')
  await expect(statusBadge(card, '已取消')).toBeVisible()
  await expect(card.getByText('教練改期', { exact: true })).toBeVisible()
  await expect(card.getByText('已改期', { exact: true })).toBeVisible()
  await expect(statusBadge(customerCard(page, moved.id), '已確認')).toBeVisible()
})

test(`4. 請假申請：送出 → 撤回 → 再送 → 教練不同意 → 學員看到結果、不能再送（${P2_SVC.leaveReject}）`, async ({
  openAs,
}) => {
  // 對應：H11（送出 → 撤回 → 再送；送出 → 不同意）
  // 前置（fixture）：一對一服務；時段 11 天後、學員 A 已預約；預約上存的取消期限改成「現在 − 1 小時」。
  //   同服務沒有別的時段，所以對話框寫「沒有可以改去的時段」，只能不附時段送出。
  const d = data()
  const c = d.cases.leaveReject
  const page = await openAs('customerA')
  await page.goto('/my-bookings')
  const card = customerCard(page, c.bookingId)

  const sendLeave = async (reason: string) => {
    await card.getByRole('button', { name: '請假申請', exact: true }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByText(/沒有可以改去的時段/)).toBeVisible({ timeout: 15_000 })
    await dialog.getByRole('textbox', { name: /請假原因/ }).fill(reason)
    await dialog.getByRole('button', { name: '送出請假申請', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(card.getByText('請假申請審核中', { exact: true })).toBeVisible()
  }

  // 1. 送出 → 撤回（卡片上的「撤回」，withdraw-leave-button.tsx）→ 再送
  await sendLeave('臨時要出差')
  await card.getByRole('button', { name: '撤回', exact: true }).click()
  await expect(card.getByText('請假申請審核中', { exact: true })).toHaveCount(0)
  await expect(card.getByRole('button', { name: '請假申請', exact: true })).toBeVisible()
  await sendLeave('臨時要出差，改成下週')

  // 2. Owner：明細頁選「不同意」，處理說明必填（空白不算）
  const owner = await openAs('owner')
  await owner.goto(`/bookings/${c.bookingId}`)
  await owner.getByRole('radio', { name: /^不同意/ }).check()
  const submit = owner.getByRole('button', { name: '送出處理', exact: true })
  const note = owner.getByRole('textbox', { name: /處理說明/ })
  await expect(submit).toBeDisabled()
  await note.fill('   ')
  await expect(submit).toBeDisabled()
  await note.fill('這堂是期末檢定，不能請假')
  await expect(submit).toBeEnabled()
  await submit.click()
  await expect
    .poll(async () => (await readLeaveRequestsP2(c.bookingId)).map((r) => r.status))
    .toEqual(['withdrawn', 'rejected'])
  const leaves = await readLeaveRequestsP2(c.bookingId)
  expect(leaves[1]?.handle_note).toBe('這堂是期末檢定，不能請假')
  expect((await readBookingP2(c.bookingId)).status).toBe('confirmed')

  // 3. 學員：卡片不再有「請假申請」，說明寫教練不同意（customer-booking-rules.ts 的 LEAVE_REJECTED_TEXT）
  await page.goto('/my-bookings')
  await expect(
    card.getByText('教練不同意這次請假，這堂課照常上課。教練的說明請看明細。'),
  ).toBeVisible()
  await expect(card.getByRole('button', { name: '請假申請', exact: true })).toHaveCount(0)
  await expect(card.getByRole('button', { name: '取消預約', exact: true })).toHaveCount(0)
  // 明細頁的請假申請區塊（leave-request-panel.tsx）：兩筆，新的在上——不同意（附教練的說明）、已撤回
  await page.goto(`/my-bookings/${c.bookingId}`)
  const items = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '請假申請', exact: true }) })
    .locator('li')
  await expect(items).toHaveCount(2)
  await expect(items.nth(0).getByText('不同意', { exact: true })).toBeVisible()
  await expect(items.nth(0)).toContainText('這堂是期末檢定，不能請假')
  await expect(items.nth(0)).toContainText('這筆預約不能再送請假申請。有問題請直接聯絡教練。')
  await expect(items.nth(1).getByText('已撤回', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '請假申請', exact: true })).toHaveCount(0)
})

test(`5. Owner 登記學員臨時取消 → 學員端顯示不退回；公開頁該時段仍不開放（${P2_SVC.lateCancel}）`, async ({
  openAs,
}) => {
  // 對應：H9（Owner 那一半；助教那一半在案例 6）
  // 前置（fixture）：一對一服務；時段 12 天後、學員 A 已預約；預約上存的取消期限改成「現在 − 1 小時」
  //   （落在「取消期限之後、開課之前」的臨時取消時間窗）。
  const d = data()
  const c = d.cases.lateCancel
  const owner = await openAs('owner')

  // 1. 「學員臨時取消」不放清單卡片，只在明細頁（booking-display.ts 的 listCardActions／detailPageActions）
  await owner.goto('/bookings')
  await expect(owner.getByRole('heading', { level: 1, name: '預約管理' })).toBeVisible()
  const tCard = tenantCard(owner, c.bookingId)
  await expect(tCard.getByRole('button', { name: '學員臨時取消', exact: true })).toHaveCount(0)
  await tCard.getByRole('link', { name: '明細', exact: true }).click()
  await owner.waitForURL(`**/bookings/${c.bookingId}`)
  await owner.getByRole('button', { name: '學員臨時取消', exact: true }).click()
  // 對話框（late-cancel-dialog.tsx）：原因必填
  const dialog = owner.getByRole('alertdialog')
  await expect(dialog.getByText('登記學員臨時取消？')).toBeVisible()
  const confirmBtn = dialog.getByRole('button', { name: '登記臨時取消', exact: true })
  await expect(confirmBtn).toBeDisabled()
  await dialog.getByRole('textbox').fill('學員上課前一天說要加班')
  await confirmBtn.click()
  await expect(dialog).toBeHidden()

  // 資料：學員臨時取消、不退回；購買仍用掉 1 堂；時段仍額滿（名額繼續佔用）
  await expect
    .poll(async () => (await readBookingP2(c.bookingId)).cancel_category)
    .toBe('late_cancel')
  expect(await readBookingP2(c.bookingId)).toMatchObject({
    status: 'cancelled',
    class_disposition: 'forfeited',
    cancel_actor_role: 'owner',
  })
  expect(await purchaseUsageP2(c.purchaseId)).toEqual({ classesUsed: 1, ledgerSum: -1 })
  expect((await readSlotP2(c.slot.slotId)).status).toBe('booked')

  // 2. 學員：卡片已取消，摘要「臨時取消・教練登記」、不退回（booking-display.ts、cancel-outcome.ts）
  const page = await openAs('customerA')
  await page.goto('/my-bookings')
  const card = customerCard(page, c.bookingId)
  await expect(statusBadge(card, '已取消')).toBeVisible()
  await expect(card.getByText('臨時取消・教練登記', { exact: true })).toBeVisible()
  await expect(card.getByText('不退回', { exact: true })).toBeVisible()

  // 3. 沒登入的訪客開公開頁那一天：這個時段不出現（這個服務當天只有這一個時段）
  const visitor = await openAs('anonymous')
  await visitor.goto(`/${d.tenantSlug}?service=${c.serviceId}&date=${c.slot.dateKey}`)
  await expect(visitor.getByText('當天沒有可預約時段')).toBeVisible({ timeout: 15_000 })
})

test(`6. 助教：看不到「學員臨時取消」；別人時段的預約沒有任何按鈕（${P2_SVC.staffScope}）`, async ({
  openAs,
}) => {
  // 對應：H9（助教那一半）、H15
  // 前置（fixture）：一對一服務；Owner 的時段與助教的時段各一筆學員 A 的預約（13、14 天後），
  //   兩筆的取消期限都改成「現在 − 1 小時」（Owner 會看到臨時取消，助教看不到才有意義）。
  // 規則依 src/app/(tenant)/bookings/booking-display.ts 的 tenantBookingActions。只看畫面，不送出任何動作。
  const d = data()
  const c = d.cases.staffScope
  const staff = await openAs('staff')

  // 1. 助教的預約管理：Owner 時段那張只有「明細」、沒有任何按鈕
  await staff.goto('/bookings')
  const others = tenantCard(staff, c.ownerSlotBookingId)
  await expect(others.getByRole('link', { name: '明細', exact: true })).toBeVisible()
  await expect(others.getByRole('button')).toHaveCount(0)
  await expect(others.getByRole('link', { name: '代改期', exact: true })).toHaveCount(0)

  // 2. 助教自己時段那張：有「取消」「代改期」，沒有「學員臨時取消」
  const own = tenantCard(staff, c.staffSlotBookingId)
  await expect(own.getByRole('button', { name: '取消', exact: true })).toBeVisible()
  await expect(own.getByRole('link', { name: '代改期', exact: true })).toBeVisible()
  await expect(own.getByRole('button', { name: '學員臨時取消', exact: true })).toHaveCount(0)
  // 自己時段的明細頁也沒有「學員臨時取消」（Owner 限定）
  await staff.goto(`/bookings/${c.staffSlotBookingId}`)
  await expect(staff.getByRole('button', { name: '取消', exact: true })).toBeVisible()
  await expect(staff.getByRole('button', { name: '學員臨時取消', exact: true })).toHaveCount(0)

  // 3. 助教開 Owner 時段那筆的明細頁：沒有任何操作按鈕，顯示說明（[bookingId]/page.tsx）
  await staff.goto(`/bookings/${c.ownerSlotBookingId}`)
  await expect(
    staff.getByText('只有這個時段的教練或 Owner 可以查看歷程和操作這筆預約。'),
  ).toBeVisible()
  for (const name of ['取消', '學員臨時取消', '確認', '拒絕']) {
    await expect(staff.getByRole('button', { name, exact: true })).toHaveCount(0)
  }
  await expect(staff.getByRole('link', { name: '代改期', exact: true })).toHaveCount(0)

  // 對照：Owner 開同一筆的明細頁，看得到「學員臨時取消」
  const owner = await openAs('owner')
  await owner.goto(`/bookings/${c.ownerSlotBookingId}`)
  await expect(owner.getByRole('button', { name: '學員臨時取消', exact: true })).toBeVisible()
})

test(`7. 教練從行事曆時段視窗挑一位學員代改期（${P2_SVC.coachReschedule}）`, async ({ openAs }) => {
  // 對應：H10（入口 C：行事曆時段視窗）
  // 前置（fixture）：一對一服務；原時段 15 天後、學員 A 已預約（還在取消期限內）；同服務 16 天後一個空時段。
  const d = data()
  const c = d.cases.coachReschedule
  const owner = await openAs('owner')

  // 1. 行事曆週檢視（網址參數依 src/app/(tenant)/calendar/page.tsx：view、week、members）
  await owner.goto(`/calendar?view=week&week=${c.slot.dateKey}&members=all`)
  await weekSlot(owner, c.slot.slotId).click()
  // 2. 時段視窗（slot-popover.tsx）的學員名單（data-testid="roster-row"）→ 代改期
  const popover = owner.getByRole('dialog')
  const row = popover.getByTestId('roster-row').filter({ hasText: d.customerA.name })
  await expect(row).toHaveCount(1)
  await row.getByRole('link', { name: '代改期', exact: true }).click()
  await owner.waitForURL(`**/bookings/${c.bookingId}/reschedule`)

  // 3. 代改期畫面（reschedule/reschedule-form.tsx）：時段單選、原因必填 → 確認改期 → 到新預約的明細頁
  await expect(owner.getByRole('heading', { level: 1, name: '代改期' })).toBeVisible()
  const option = owner.getByRole('radio')
  await expect(option).toHaveCount(1)
  const submit = owner.getByRole('button', { name: '確認改期', exact: true })
  await option.click()
  await expect(submit).toBeDisabled()
  await owner.getByRole('textbox', { name: /原因/ }).fill('教練那天要出國比賽')
  await submit.click()
  await expect.poll(async () => (await readBookingP2(c.bookingId)).status).toBe('cancelled')
  const moved = await findActiveBookingP2(c.target.slotId, d.customerA.userId)
  await owner.waitForURL(`**/bookings/${moved.id}`)

  // 資料：原預約取消（改期）、新預約已確認且指回原預約；堂數只是搬過去
  expect(await readBookingP2(c.bookingId)).toMatchObject({
    cancel_category: 'rescheduled',
    class_disposition: 'transferred',
    cancel_actor_role: 'owner',
  })
  expect(moved).toMatchObject({ status: 'confirmed', rescheduled_from_booking_id: c.bookingId })
  expect(await purchaseUsageP2(c.purchaseId)).toEqual({ classesUsed: 1, ledgerSum: -1 })

  // 4. 學員：原卡片「教練改期」「已改期」；新卡片已確認
  const page = await openAs('customerA')
  await page.goto('/my-bookings')
  const oldCard = customerCard(page, c.bookingId)
  await expect(statusBadge(oldCard, '已取消')).toBeVisible()
  await expect(oldCard.getByText('教練改期', { exact: true })).toBeVisible()
  await expect(oldCard.getByText('已改期', { exact: true })).toBeVisible()
  await expect(statusBadge(customerCard(page, moved.id), '已確認')).toBeVisible()
})

test(`8. 關閉有 2 筆預約的時段 → 兩位學員的預約都顯示教練取消、已退回（${P2_SVC.closeSlot}）`, async ({
  openAs,
}) => {
  // 對應：H12
  // 前置（fixture）：團班服務（名額 4、開班 2）；17 天後一個時段，學員 A、B 各已預約（2/4，已成班）。
  const d = data()
  const c = d.cases.closeSlot
  const owner = await openAs('owner')

  // 1. 行事曆週檢視 → 點這個時段 → 關閉時段（slot-popover.tsx：有預約時要填原因，用 CancelReasonDialog）
  await owner.goto(`/calendar?view=week&week=${c.slot.dateKey}&members=all`)
  await weekSlot(owner, c.slot.slotId).click()
  const popover = owner.getByRole('dialog')
  await expect(popover.getByTestId('roster-row')).toHaveCount(2)
  await popover.getByRole('button', { name: '關閉時段', exact: true }).click()
  const confirm = owner.getByRole('alertdialog')
  await expect(confirm.getByText('確定要關閉這個時段嗎？')).toBeVisible()
  await expect(confirm).toContainText('2 筆預約')
  const confirmBtn = confirm.getByRole('button', { name: '關閉時段', exact: true })
  await expect(confirmBtn).toBeDisabled()
  await confirm.getByRole('textbox').fill('場地臨時停電')
  await confirmBtn.click()

  // 資料：兩筆都是教練取消、已退回；時段已關閉；兩筆購買已用堂數回到 0、明細加總一致
  await expect.poll(async () => (await readSlotP2(c.slot.slotId)).status).toBe('cancelled')
  for (const bookingId of [c.bookingIdA, c.bookingIdB]) {
    expect(await readBookingP2(bookingId)).toMatchObject({
      status: 'cancelled',
      cancel_category: 'coach_cancelled',
      class_disposition: 'refunded',
      cancel_reason: '場地臨時停電',
    })
  }
  for (const purchaseId of [c.purchaseIdA, c.purchaseIdB]) {
    expect(await purchaseUsageP2(purchaseId)).toEqual({ classesUsed: 0, ledgerSum: 0 })
  }

  // 2. 兩位學員：卡片「教練取消・關閉時段」、已退回 1 堂（booking-display.ts、cancel-outcome.ts）
  for (const [who, bookingId] of [
    ['customerA', c.bookingIdA],
    ['customerB', c.bookingIdB],
  ] as const) {
    const page = await openAs(who)
    await page.goto('/my-bookings')
    const card = customerCard(page, bookingId)
    await expect(statusBadge(card, '已取消')).toBeVisible()
    await expect(card.getByText('教練取消・關閉時段', { exact: true })).toBeVisible()
    await expect(card.getByText('已退回 1 堂', { exact: true })).toBeVisible()
  }
})

test(`9. 堂數到期日早於上課時間 → 確認頁不能送出（${P2_SVC.expiry}）`, async ({ openAs }) => {
  // 對應：H13（示意圖 M5）
  // 前置（fixture）：一對一服務；18 天後一個時段；學員 A 在這個服務只有一筆購買，
  //   到期日直接寫成「上課時間 − 1 天」（還沒過期，但早於上課時間）。
  const d = data()
  const c = d.cases.expiry
  const page = await openAs('customerA')

  await page.goto(`/book/${c.slot.slotId}`)
  // book-form.tsx、book-text.ts：這筆標「到期日早於上課時間，這堂課不能用」、整頁說明「您的堂數在這堂課之前就到期了」，沒有送出按鈕
  await expect(page.getByText('到期日早於上課時間，這堂課不能用')).toBeVisible()
  await expect(page.getByText('您的堂數在這堂課之前就到期了')).toBeVisible()
  await expect(page.getByRole('radio')).toBeDisabled()
  await expect(page.getByRole('button', { name: '確認預約', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: '改選其他時段' })).toBeVisible()

  // 資料：這個時段沒有任何預約；購買已用堂數仍是 0
  expect(await countActiveBookingsP2(c.slot.slotId)).toBe(0)
  expect(await purchaseUsageP2(c.purchaseId)).toEqual({ classesUsed: 0, ledgerSum: 0 })
})
