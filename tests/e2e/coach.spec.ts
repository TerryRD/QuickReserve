import { test, expect } from '@playwright/test'
import { ACCOUNTS, login, expectDirectionCChrome } from './helpers'

/**
 * 行事曆「點時段」要看的那一週（週一的日期）。
 * 示範資料（scripts/seed-test-data.mjs）是在 2026-06 執行的，這一週有時段：
 * 2026-12-02 在正式站實測 /calendar?view=week&week=2026-06-01&members=all 有 3 個時段。
 * 示範資料的時段只建在 seed 當週起幾週，「這一週」與前後幾週早已沒有時段，所以不看本週。
 * ★ seed 重跑後要把這個日期改成重跑後有時段的那一週。
 */
const DEMO_SLOT_WEEK = '2026-06-01'

test.describe('coach owner (王教練)', () => {
  test.beforeEach(async ({ page }) => {
    await login(page, ACCOUNTS.coachWang.email)
  })

  test('dashboard shows black hero card + 4 KPI grid + Today/Pending columns', async ({ page }) => {
    await page.goto('/dashboard')
    await expectDirectionCChrome(page)

    // Black hero card with greeting (早安/午安/晚安)
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/早安|午安|晚安/)

    // 4 KPI cards
    const kpis = page.locator('.font-mono', {
      hasText: /本週待確認|本週時段|今日預約|本月新學員/,
    })
    expect(await kpis.count()).toBeGreaterThanOrEqual(4)

    // Section headers for today + pending columns
    await expect(page.getByRole('heading', { name: '今日預約' })).toBeVisible()
    await expect(page.getByRole('heading', { name: '待確認預約' })).toBeVisible()
  })

  test('calendar 3 views switch via tab', async ({ page }) => {
    await page.goto('/calendar?view=week')
    await expect(page.getByRole('button', { name: /MONTH/ })).toBeVisible()

    await page.goto('/calendar?view=list')
    await expect(page.getByRole('button', { name: /WEEK/ })).toBeVisible()

    await page.goto('/calendar?view=month')
    // MonthView page has weekday header text — pick one we know is present
    await expect(page.getByRole('button', { name: /MONTH/ })).toBeVisible()
  })

  test('calendar slot popover opens with details (drift-safe)', async ({ page }) => {
    // 固定看示範資料有時段的那一週（見 DEMO_SLOT_WEEK 的說明）；members=all 看整個團隊的時段
    // （網址參數 view、week、members 依 src/app/(tenant)/calendar/page.tsx）
    await page.goto(`/calendar?view=week&week=${DEMO_SLOT_WEEK}&members=all`)
    // 先等週檢視畫出來（每天一欄 data-testid="week-day"，一定存在），再數時段方塊；count() 不會自己等
    await expect(page.getByTestId('week-day').first()).toBeVisible()
    // Each slot in the week grid is a <button data-testid="week-slot"> placed by its time.
    // A slot crossing midnight renders twice (one per day); either opens the same dialog.
    const slotButtons = page.getByTestId('week-slot')
    // 示範資料重跑或被清掉、這一週沒有時段時標成「略過」，不算通過；
    // 點時段跳出視窗的完整驗證在 booking-flow-v2-p2.spec.ts 案例 7、8（自己建時段）
    test.skip(
      (await slotButtons.count()) === 0,
      `示範帳號在 ${DEMO_SLOT_WEEK} 那一週沒有時段，沒有測到點時段（示範資料可能重跑過，要更新 DEMO_SLOT_WEEK）`,
    )
    await slotButtons.first().click()
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 5_000 })
    // SlotPopover dialog renders rows labelled 時間 / 負責成員 / 狀態
    await expect(page.getByText('時間').first()).toBeVisible({ timeout: 5_000 })
    await expect(page.getByText('負責成員').first()).toBeVisible()
    await expect(page.getByText('狀態').first()).toBeVisible()
    // Do NOT click delete — would mutate prod data.
  })

  test('services page shows tab + placeholder card', async ({ page }) => {
    await page.goto('/services')
    // Tab pill (segmented)
    await expect(page.getByRole('link', { name: /1-ON-1/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /GROUP/ })).toBeVisible()
  })

  test('customers page renders + drawer-capable rows', async ({ page }) => {
    await page.goto('/customers')
    // Search input
    await expect(page.locator('input[name="q"]')).toBeVisible()
    // Status filter chips
    await expect(page.getByRole('link', { name: '全部' })).toBeVisible()
  })

  test('packages page shows tab + service grouping', async ({ page }) => {
    await page.goto('/packages')
    await expect(page.getByRole('link', { name: /ALL/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /DRAFT|草稿/i })).toBeVisible()
  })

  test('notifications inbox (NOT preferences)', async ({ page }) => {
    await page.goto('/notifications')
    // Inbox title
    await expect(page.getByRole('heading', { name: '通知' })).toBeVisible()
    // 4 tabs（只有中文，沒有英文小字）
    for (const name of ['全部', '預約', '購課', '系統']) {
      await expect(page.getByRole('link', { name, exact: true })).toBeVisible()
    }
    await expect(page.getByRole('link', { name: /BOOKINGS|PACKAGES|SYSTEM/ })).toHaveCount(0)
    // Preferences link
    await expect(page.getByRole('link', { name: /推播偏好/ })).toBeVisible()
  })

  test('settings profile shows 6 numbered sections + SubNav', async ({ page }) => {
    await page.goto('/settings/profile')
    // SubNav
    await expect(page.getByRole('link', { name: /PROFILE/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /NOTIF/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /AVAILABILITY/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /RULES/ })).toBeVisible()
    // At least the first numbered section
    await expect(page.getByText('BASIC INFO')).toBeVisible()
    await expect(page.getByText('HERO META')).toBeVisible()
  })

  test('settings notifications has event switches + quiet hours', async ({ page }) => {
    await page.goto('/settings/notifications')
    // SubNav active on NOTIF
    await expect(page.getByRole('heading', { name: '通知偏好' })).toBeVisible()
    // 推播的事件：教練會收到的事件各一個開關，沒有「站內」那一欄
    await expect(page.getByRole('heading', { name: /推播的事件/ })).toBeVisible()
    for (const name of ['新預約', '預約取消', '購買申請', '每週摘要']) {
      await expect(page.getByRole('switch', { name, exact: true })).toBeVisible()
    }
    await expect(page.getByRole('switch', { name: '購買申請結果', exact: true })).toHaveCount(0)
    // 勿擾時段的啟用也是開關
    await expect(page.getByRole('switch', { name: '勿擾時段', exact: true })).toBeVisible()
  })

  test('calendar availability + rules pages render with SubNav', async ({ page }) => {
    await page.goto('/calendar/availability')
    // SectionHead renders eng="TEMPLATES" in display + accent underline span
    await expect(page.getByText(/TEMPLATES/).first()).toBeVisible()
    await page.goto('/calendar/rules')
    await expect(page.getByRole('heading', { name: '重複規則' })).toBeVisible()
  })
})
