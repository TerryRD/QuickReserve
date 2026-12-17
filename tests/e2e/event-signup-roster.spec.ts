// ⚠ 尚未執行，等資料庫建立新表後補跑（計畫「測試怎麼跑」：terry 執行 20261202100000_event_signup.sql 之後，
//   並先向司令登記席位）。
//
// 活動報名 D 包：教練端名單與對帳（示意圖 E8、E8a、E8b、E8c）。
//
// 會寫入資料庫：用 bfv2-fixture.ts 建立獨立的 bfv2e2e- 測試教練團隊與帳號，活動與報名用 service role 建立，
// afterAll 先依外鍵順序刪掉活動資料，再清掉測試教練團隊；不碰 demo 帳號與其他既有資料。
// 不可加進 .github/workflows/e2e.yml（那是對正式站跑的唯讀白名單）。
//
// 跑之前：本機起網站（NEXT_PUBLIC_EVENTS_ENABLED=true），E2E_BASE_URL 預設 http://localhost:3000
//   npx playwright test tests/e2e/event-signup-roster.spec.ts
import WebSocket from 'ws'
if (typeof globalThis.WebSocket === 'undefined') {
  globalThis.WebSocket = WebSocket as unknown as typeof globalThis.WebSocket
}

import { test, expect, type Locator, type Page } from '@playwright/test'
import { config } from 'dotenv'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../../src/lib/supabase/types'
import { login } from './helpers'
import { cleanupBfv2E2e, setupBfv2E2e, type Bfv2E2e } from './bfv2-fixture'

config({ path: '.env.local', quiet: true })

const admin: SupabaseClient<Database> = createClient<Database>(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false, autoRefreshToken: false } },
)

const HOUR = 3_600_000

/** 畫面上不得出現的禁用詞與英文狀態值 */
const FORBIDDEN_ON_PAGE = [
  '套裝',
  '課卡',
  '套票',
  '已完成',
  '未到場',
  '退還',
  'awaiting_transfer',
  'transfer_reported',
  'waitlisted',
  'OVER_CAPACITY',
]

let ctx: Bfv2E2e
let eventId: string
/** 報名連結的隨機字串（不可出現在名單頁原始碼） */
const tokens: Record<string, string> = {}

function check<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`)
  return res.data
}

function checkData<T>(res: { data: T; error: { message: string } | null }, what: string) {
  const data = check(res, what)
  if (data === null || data === undefined) throw new Error(`${what}: 沒有回傳資料`)
  return data as NonNullable<T>
}

let phoneSeq = Date.now() % 10_000_000
function nextPhone(): string {
  phoneSeq = (phoneSeq + 1) % 100_000_000
  return '09' + String(phoneSeq).padStart(8, '0')
}

async function signup(name: string, o: { headcount?: number; waitlist?: boolean } = {}) {
  const token = checkData(
    await admin.rpc('event_signup_create', {
      p_event_id: eventId,
      p_name: name,
      p_phone: nextPhone(),
      p_headcount: o.headcount ?? 1,
      p_answers: {},
      p_source_hash: null as unknown as string,
      p_allow_waitlist: o.waitlist ?? false,
    }),
    `signup ${name}`,
  )
  tokens[name] = token
  return token
}

async function purgeEventData(tenantId: string) {
  for (const table of ['event_signups', 'event_questions', 'events'] as const) {
    const { error } = await admin.from(table).delete().eq('tenant_id', tenantId)
    if (error) throw new Error(`刪除 ${table}：${error.message}`)
  }
  const { error } = await admin.from('tenant_payment_settings').delete().eq('tenant_id', tenantId)
  if (error) throw new Error(`刪除收款帳號：${error.message}`)
}

test.beforeAll(async () => {
  test.setTimeout(180_000)
  ctx = await setupBfv2E2e()

  check(
    await admin.from('tenant_payment_settings').upsert({
      tenant_id: ctx.tenantId,
      bank_name: '測試銀行',
      bank_code: '004',
      account_number: '1234567890',
      account_name: '測試戶名',
    }),
    'tenant_payment_settings',
  )

  // 轉帳的活動：名額 3、5 天後開始、3 天內不退費
  const start = Date.now() + 120 * HOUR
  const event = checkData(
    await admin
      .from('events')
      .insert({
        tenant_id: ctx.tenantId,
        title: 'E2E 名單對帳',
        start_at: new Date(start).toISOString(),
        end_at: new Date(start + 2 * HOUR).toISOString(),
        status: 'open',
        host_member_ids: [ctx.owner.memberId],
        capacity: 3,
        max_per_signup: 3,
        fee: 500,
        payment_method: 'transfer',
        transfer_hold_hours: 24,
        no_refund_days: 3,
      })
      .select('id')
      .single(),
    'events',
  )
  eventId = event.id
  check(
    await admin
      .from('event_questions')
      .insert({
        event_id: eventId,
        tenant_id: ctx.tenantId,
        label: '葷食或素食？',
        kind: 'multi',
        options: ['葷', '素'],
      })
      .select('id')
      .single(),
    'event_questions',
  )

  // 待核對、已收款、逾期釋出各一筆；名額滿了之後再一筆 2 人的候補
  const reported = await signup('E2E待核對')
  check(
    await admin.rpc('event_signup_report_transfer', {
      p_access_token: reported,
      p_last5: '12345',
    }),
    'report_transfer',
  )
  const paid = await signup('E2E已收款')
  check(
    await admin
      .from('event_signups')
      .update({
        status: 'paid',
        status_before_paid: 'awaiting_transfer',
        paid_at: new Date().toISOString(),
      })
      .eq('access_token', paid),
    'paid',
  )
  const expired = await signup('E2E逾期')
  check(
    await admin
      .from('event_signups')
      .update({ hold_expires_at: new Date(Date.now() - 60_000).toISOString() })
      .eq('access_token', expired),
    'expire',
  )
  await signup('E2E佔位')
  await signup('E2E候補', { headcount: 2, waitlist: true })
})

test.afterAll(async () => {
  test.setTimeout(120_000)
  if (ctx) await purgeEventData(ctx.tenantId)
  await cleanupBfv2E2e()
})

function rosterUrl(query = '') {
  return `/events/${eventId}${query}`
}

function card(page: Page, name: string): Locator {
  return page.getByTestId('signup-card').filter({ hasText: name })
}

async function expectNoForbiddenTerms(page: Page) {
  const text = await page.locator('main').innerText()
  for (const term of FORBIDDEN_ON_PAGE) {
    expect(text, `畫面不應出現「${term}」`).not.toContain(term)
  }
}

test.describe('名單頁（卡片）', () => {
  test('打開名單時逾期的待付款顯示「逾期釋出」；統計與三區；原始碼沒有報名連結的隨機字串', async ({
    page,
  }) => {
    await login(page, ctx.owner.email)
    const res = await page.goto(rosterUrl())
    expect(res?.status()).toBe(200)

    await expect(card(page, 'E2E逾期')).toContainText('逾期釋出')
    await expect(card(page, 'E2E逾期').getByRole('button', { name: '恢復報名' })).toBeVisible()
    await expect(card(page, 'E2E待核對')).toContainText('待核對')
    await expect(card(page, 'E2E待核對')).toContainText('末 5 碼 12345')
    await expect(card(page, 'E2E候補')).toContainText('第 1 順位')

    // 統計：已佔 3 人（待核對 1、已收款 1、佔位 1；逾期的不佔）
    await expect(page.getByText('3 / 3', { exact: true })).toBeVisible()

    const html = await page.content()
    for (const [name, token] of Object.entries(tokens)) {
      expect(html, `${name} 的報名連結不可出現在網頁原始碼`).not.toContain(token)
    }
    const raw = await (await page.request.get(rosterUrl())).text()
    for (const token of Object.values(tokens)) expect(raw).not.toContain(token)

    await expectNoForbiddenTerms(page)
  })

  test('已收款 → 取消已收款（按錯時用）回到待核對', async ({ page }) => {
    await login(page, ctx.owner.email)
    await page.goto(rosterUrl())
    const c = card(page, 'E2E待核對')
    await c.getByRole('button', { name: '已收款', exact: true }).click()
    await expect(c).toContainText('按已收款')

    await c.getByRole('button', { name: '更多動作' }).click()
    await page.getByRole('button', { name: '取消已收款' }).click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('button', { name: '取消收款紀錄' }).click()
    await expect(dialog).toBeHidden()
    await expect(c).toContainText('待核對')
  })

  test('取消一筆已收款的報名：原因必填、提示不退費期限，之後登記已退款再改回待處理', async ({
    page,
  }) => {
    await login(page, ctx.owner.email)
    await page.goto(rosterUrl())
    const c = card(page, 'E2E已收款')
    await c.getByRole('button', { name: '更多動作' }).click()
    await page.getByRole('button', { name: '取消報名' }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('這筆已收款 NT$ 500')
    await expect(dialog).toContainText('不退費期限外')
    await expect(dialog).toContainText('報名者看得到這段原因')
    const confirm = dialog.getByRole('button', { name: '取消報名', exact: true })
    await expect(confirm).toBeDisabled()
    await dialog.getByRole('textbox').fill('   ')
    await expect(confirm).toBeDisabled()
    await dialog.getByRole('textbox').fill('本人來電說不能參加')
    await confirm.click()
    await expect(dialog).toBeHidden()

    const cancelled = card(page, 'E2E已收款')
    await expect(cancelled).toContainText('待處理退款')
    await expect(cancelled).toContainText('原因：本人來電說不能參加')
    await cancelled.getByRole('button', { name: '已退款', exact: true }).click()
    await expect(cancelled).toContainText('已退款')
    await cancelled.getByRole('button', { name: '更多動作' }).click()
    await page.getByRole('button', { name: '改回待處理' }).click()
    await expect(cancelled.getByRole('button', { name: '不退款', exact: true })).toBeVisible()
  })

  test('候補轉成正式報名：超過名額時先確認，確認後才轉', async ({ page }) => {
    await login(page, ctx.owner.email)
    await page.goto(rosterUrl('?filter=waitlist'))
    const c = card(page, 'E2E候補')
    await c.getByRole('button', { name: '轉成正式報名' }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('會替他保留名額到')
    await dialog.getByRole('button', { name: '轉成正式報名', exact: true }).click()
    await expect(dialog).toContainText('會超過名額上限')
    await dialog.getByRole('button', { name: '仍要轉成正式報名' }).click()
    await expect(dialog).toBeHidden()

    await page.goto(rosterUrl('?filter=active'))
    await expect(card(page, 'E2E候補')).toContainText('待付款')
    await expect(card(page, 'E2E候補')).toContainText('由候補轉入')
  })

  test('逾期釋出的直接按已收款：名額已滿時先確認，確認後才登記', async ({ page }) => {
    // 接在候補轉正之後：名額已經超過上限，逾期這筆再佔 1 人一定會超過
    await login(page, ctx.owner.email)
    await page.goto(rosterUrl())
    const c = card(page, 'E2E逾期')
    await c.getByRole('button', { name: '更多動作' }).click()
    // 待核對那筆卡片上也有「已收款」，只點「更多」裡的
    await page
      .locator('[data-slot="popover-content"]')
      .getByRole('button', { name: '已收款', exact: true })
      .click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('會超過名額上限')
    await dialog.getByRole('button', { name: '仍要登記已收款' }).click()
    await expect(dialog).toBeHidden()
    await expect(c).toContainText('按已收款')
    await expectNoForbiddenTerms(page)
  })
})

test.describe('表格與匯出', () => {
  test('表格：篩選、排序、題目一欄；匯出的檔帶篩選、有 BOM、電話保留 0', async ({ page }) => {
    await login(page, ctx.owner.email)
    await page.goto(rosterUrl('?view=table'))
    const table = page.getByRole('table')
    await expect(table.getByRole('columnheader', { name: '葷食或素食？' })).toBeVisible()
    await table.getByRole('button', { name: '姓名' }).click()
    await expect(table.getByRole('columnheader', { name: /姓名/ })).toHaveAttribute(
      'aria-sort',
      'ascending',
    )

    await page.getByRole('link', { name: /^已取消/ }).click()
    await expect(page).toHaveURL(/view=table/)
    await expect(page).toHaveURL(/filter=cancelled/)

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: '匯出', exact: true }).click(),
    ])
    expect(download.suggestedFilename()).toMatch(/^E2E 名單對帳-報名名單-\d{4}-\d{2}-\d{2}\.csv$/)
    const stream = await download.createReadStream()
    const chunks: Buffer[] = []
    for await (const chunk of stream) chunks.push(chunk as Buffer)
    const buf = Buffer.concat(chunks)
    expect([...buf.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const text = buf.toString('utf8')
    expect(text).toContain('"=""09')
    for (const token of Object.values(tokens)) expect(text).not.toContain(token)
  })

  test('沒登入直接打匯出網址 → 不給檔案', async ({ request }) => {
    const res = await request.get(`/events/${eventId}/export`, { maxRedirects: 0 })
    expect(res.status()).not.toBe(200)
  })
})

test.describe('活動層級的動作', () => {
  test('停止報名 → 重新開放 → 取消活動（原因必填、提醒自行聯絡），之後只剩登記退款', async ({
    page,
  }) => {
    await login(page, ctx.owner.email)
    await page.goto(rosterUrl())
    // 停止報名／重新開放用的是活動頁（B 包）的同一個動作
    await page.getByRole('button', { name: '停止報名' }).click()
    await expect(page.getByRole('button', { name: '重新開放' })).toBeVisible()
    await page.getByRole('button', { name: '重新開放' }).click()
    await expect(page.getByRole('button', { name: '停止報名' })).toBeVisible()

    await page.getByRole('button', { name: '取消活動' }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText('系統不會通知報名者，請自行聯絡')
    await expect(dialog.getByRole('button', { name: '複製全部電話' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: '取消活動', exact: true })).toBeDisabled()
    await dialog.getByRole('textbox').fill('場地臨時整修')
    await dialog.getByRole('button', { name: '取消活動', exact: true }).click()
    await expect(dialog).toBeHidden()

    await expect(page.getByText('這場活動已取消')).toBeVisible()
    await expect(page.getByText('原因：場地臨時整修')).toBeVisible()
    await expect(page.getByRole('button', { name: '已收款', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '轉成正式報名' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '已退款', exact: true }).first()).toBeVisible()
    await expectNoForbiddenTerms(page)
  })

  test('助教看到的名單與 Owner 相同、可以操作', async ({ page }) => {
    await login(page, ctx.staff.email)
    const res = await page.goto(rosterUrl())
    expect(res?.status()).toBe(200)
    await expect(page.getByRole('button', { name: '已退款', exact: true }).first()).toBeVisible()
  })
})
