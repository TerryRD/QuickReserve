/**
 * 活動報名 B 包：教練端建立與設定（示意圖 E1、E2、E2a、E3、E9 下半）。
 *
 * 【尚未跑過】寫好時資料庫還沒執行活動報名的 SQL（20261202100000_event_signup.sql），
 *   要等 terry 執行完、向司令登記席位後才跑。
 * 【不可加進 .github/workflows/e2e.yml 的白名單】那是對正式站跑的；這支會寫資料。
 *
 * 跑法：本機起網站、NEXT_PUBLIC_EVENTS_ENABLED=true，
 *   npx playwright test tests/e2e/event-signup-coach.spec.ts
 *
 * 會寫入資料庫：測試資料由 bfv2-fixture.ts 在 beforeAll 建立（獨立的 bfv2e2e- 教練團隊、Owner、助教），
 * 活動、題目、收款帳號、報名都掛在這個教練團隊底下；afterAll 刪掉教練團隊就連帶清乾淨。
 */
import WebSocket from 'ws'
if (typeof globalThis.WebSocket === 'undefined') {
  globalThis.WebSocket = WebSocket as unknown as typeof globalThis.WebSocket
}

import { test, expect, type Page } from '@playwright/test'
import { config } from 'dotenv'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../../src/lib/supabase/types'
import { login } from './helpers'
import { cleanupBfv2E2e, setupBfv2E2e, type Bfv2E2e } from './bfv2-fixture'

config({ path: '.env.local', quiet: true })

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!URL || !SERVICE) throw new Error('event-signup e2e：.env.local 缺少 Supabase 連線設定')
const admin: SupabaseClient<Database> = createClient<Database>(URL, SERVICE, {
  auth: { persistSession: false, autoRefreshToken: false },
})

const TITLE = 'E2E 新春桌球體驗營'

let ctx: Bfv2E2e

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  test.setTimeout(180_000)
  ctx = await setupBfv2E2e()
  // 教練有填 LINE，表單上不會出現「您還沒填 LINE」
  await admin.from('tenants').update({ contact_line_id: '@e2e-coach' }).eq('id', ctx.tenantId)
})

test.afterAll(async () => {
  test.setTimeout(120_000)
  await cleanupBfv2E2e()
})

async function eventIdByTitle(title: string): Promise<string> {
  const { data, error } = await admin
    .from('events')
    .select('id')
    .eq('tenant_id', ctx.tenantId)
    .eq('title', title)
    .single()
  if (error || !data) throw new Error(`找不到活動 ${title}`)
  return data.id
}

async function fillBasic(page: Page, title: string) {
  await page.getByLabel('活動名稱＊').fill(title)
  await page.getByLabel(/每人費用/).fill('500')
}

/** 撞期提醒出現時按「知道了，照樣儲存」（測試教練團隊沒有預約，通常不會出現） */
async function passConflictNotice(page: Page) {
  const notice = page.getByTestId('booking-conflicts')
  if (await notice.isVisible().catch(() => false)) {
    await notice.getByRole('button', { name: '知道了，照樣儲存' }).click()
  }
}

test('Owner：側欄有「活動」，沒有活動時顯示空的提示', async ({ page }) => {
  await login(page, ctx.owner.email)
  await page.getByRole('link', { name: '活動' }).first().click()
  await expect(page).toHaveURL(/\/events$/)
  await expect(page.getByText('還沒有活動')).toBeVisible()
})

test('Owner：沒設收款帳號時，轉帳的活動不能開放報名，但可以存草稿', async ({ page }) => {
  await login(page, ctx.owner.email)
  await page.goto('/events/new')
  await fillBasic(page, TITLE)
  await expect(page.getByTestId('payment-missing')).toContainText('還沒有設定收款帳號')
  await page.getByRole('button', { name: '開放報名' }).click()
  await passConflictNotice(page)
  await expect(page.getByText('還沒有設定收款帳號，請先到設定頁填寫')).toBeVisible()

  await page.getByRole('button', { name: '儲存草稿' }).click()
  await passConflictNotice(page)
  await page.waitForURL(/\/events$/)
  await page.getByRole('link', { name: '草稿' }).click()
  await expect(page.getByTestId('event-card').filter({ hasText: TITLE })).toBeVisible()
})

test('Owner：設定收款帳號後可以開放報名；清單出現在進行中，有複製連結', async ({ page }) => {
  await login(page, ctx.owner.email)
  await page.goto('/settings/payment')
  await page.getByLabel(/^銀行名稱/).fill('台灣銀行')
  await page.getByLabel(/^銀行代碼/).fill('004')
  await page.getByLabel(/^帳號/).fill('0123-4567-5678')
  await page.getByLabel(/^戶名/).fill('王小明')
  await page.getByRole('button', { name: '儲存' }).click()
  await expect(page.getByText(/最後修改：/)).toBeVisible()

  const id = await eventIdByTitle(TITLE)
  await page.goto(`/events/${id}/edit`)
  // 九種題型各加一題（題目文字照題型名稱）
  for (const kind of [
    '簡答',
    '段落',
    '單選',
    '多選',
    '下拉選單',
    '線性刻度',
    '日期',
    '時間',
    '數字',
  ]) {
    await page.getByRole('button', { name: '新增題目' }).click()
    await page.getByRole('menuitem', { name: new RegExp(`^${kind}`) }).click()
    const card = page.getByTestId('question-card').last()
    await card.getByLabel('題目＊').fill(`E2E ${kind}`)
    for (const opt of await card.getByPlaceholder(/^選項 \d+$/).all()) {
      await opt.fill(`${kind}${(await opt.getAttribute('placeholder'))?.replace('選項 ', '')}`)
    }
  }
  await page.getByRole('button', { name: '開放報名' }).click()
  await passConflictNotice(page)
  await page.waitForURL(/\/events$/)
  const card = page.getByTestId('event-card').filter({ hasText: TITLE })
  await expect(card).toContainText('開放報名')
  await expect(card.getByRole('button', { name: '複製連結' })).toBeVisible()

  const { count } = await admin
    .from('event_questions')
    .select('id', { count: 'exact', head: true })
    .eq('event_id', id)
  expect(count).toBe(9)
})

test('有人報名後：費用、付款方式、不退費天數鎖住；題型鎖住、不能刪題目', async ({ page }) => {
  const id = await eventIdByTitle(TITLE)
  const { error } = await admin.rpc('event_signup_create', {
    p_event_id: id,
    p_name: 'E2E 報名者',
    p_phone: '0912000111',
    p_headcount: 1,
    p_answers: {},
    p_source_hash: `e2e-${ctx.ts}`,
    p_allow_waitlist: false,
  })
  expect(error).toBeNull()

  await login(page, ctx.owner.email)
  await page.goto(`/events/${id}/edit`)
  await expect(page.getByLabel(/每人費用/)).toBeDisabled()
  await expect(
    page.getByText(/已經有人報名，費用、付款方式、「幾天內不退費」不能再改/),
  ).toBeVisible()
  await page.getByTestId('question-card').first().getByRole('button', { name: '編輯' }).click()
  await expect(page.getByLabel(/^題型/).first()).toBeDisabled()
  await expect(page.getByRole('button', { name: '刪除' })).toHaveCount(0)

  // 改時間：提醒不會通知已報名的人＋複製全部電話
  await page.getByLabel('開始時間').fill('09:00')
  await expect(page.getByTestId('time-change-warning')).toContainText('系統不會通知已報名的')
})

test('助教：看得到活動與收款帳號，但收款帳號不能改', async ({ page }) => {
  await login(page, ctx.staff.email)
  await page.goto('/events')
  await expect(page.getByTestId('event-card').filter({ hasText: TITLE })).toBeVisible()
  await page.goto('/settings/payment')
  await expect(page.getByLabel(/^帳號/)).toHaveValue('012345675678')
  await expect(page.getByLabel(/^帳號/)).toHaveAttribute('readonly', '')
  await expect(page.getByRole('button', { name: '儲存' })).toHaveCount(0)
  await expect(page.getByText('只有 Owner 可以修改收款帳號。要改請找 Owner。')).toBeVisible()
})

test('停止報名、重新開放', async ({ page }) => {
  const id = await eventIdByTitle(TITLE)
  await login(page, ctx.owner.email)
  await page.goto(`/events/${id}/edit`)
  await page.getByRole('button', { name: '停止報名' }).click()
  await expect(page.getByRole('button', { name: '重新開放報名' })).toBeVisible()
  await page.getByRole('button', { name: '重新開放報名' }).click()
  await expect(page.getByRole('button', { name: '停止報名' })).toBeVisible()
})
