// 活動報名公開端（活動頁、報名結果頁、查詢我的報名、填末 5 碼、自己取消）的實機測試。
//
// ★ 會寫入資料：自己建立一個獨立的測試教練團隊（slug 前綴 evtpube2e-）、Owner 帳號、收款帳號與幾場活動，
//   結束時刪掉這個教練團隊（連帶刪掉活動與報名）與帳號；不使用、也不修改 demo 帳號的資料。
// ★ 等資料庫執行後才能跑：要先執行 supabase/migrations/20261202100000_event_signup.sql，
//   本機起網站時要開 NEXT_PUBLIC_EVENTS_ENABLED=true，而且伺服器要有 CRON_SECRET（來源雜湊的密鑰）。
// ★ 不可加進 .github/workflows/e2e.yml 對正式站自動跑的白名單。
//
// 跑法（照實作計畫「測試怎麼跑」，向司令登記席位後才跑）：
//   npx playwright test tests/e2e/event-signup-public.spec.ts
import WebSocket from 'ws'
if (typeof globalThis.WebSocket === 'undefined') {
  globalThis.WebSocket = WebSocket as unknown as typeof globalThis.WebSocket
}

import { test, expect, type Page } from '@playwright/test'
import { config } from 'dotenv'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../../src/lib/supabase/types'
import { TEST_PASSWORD } from './helpers'

config({ path: '.env.local', quiet: true })

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!URL || !SERVICE) {
  throw new Error('活動報名 e2e：.env.local 缺少 Supabase 連線設定，無法建立測試資料')
}
const admin: SupabaseClient<Database> = createClient<Database>(URL, SERVICE, {
  auth: { persistSession: false, autoRefreshToken: false },
})

const PREFIX = 'evtpube2e-'
const DAY = 24 * 3600 * 1000
const ACCOUNT_NUMBER = '012345675678'
const TOKEN_IN_URL = /\/s\/([0-9a-f]{32})$/

type Ctx = {
  slug: string
  tenantId: string
  ownerMemberId: string
  /** 轉帳、名額 10 */
  transferCode: string
  /** 轉帳、名額 1、可候補 */
  smallCode: string
  smallId: string
  /** 現場付款、名額 10 */
  onsiteCode: string
}

let ctx: Ctx

function must<T>(
  res: { data: T; error: { message: string } | null },
  what: string,
): NonNullable<T> {
  if (res.error) throw new Error(`${what}: ${res.error.message}`)
  if (res.data === null || res.data === undefined) throw new Error(`${what}: 沒有回傳資料`)
  return res.data
}

async function cleanup(): Promise<void> {
  const errors: string[] = []
  const { data: tenants, error } = await admin
    .from('tenants')
    .select('id')
    .like('slug', `${PREFIX}%`)
  if (error) errors.push(`查詢教練團隊：${error.message}`)
  for (const t of tenants ?? []) {
    const { error: dErr } = await admin.from('tenants').delete().eq('id', t.id)
    if (dErr) errors.push(`刪除教練團隊 ${t.id}：${dErr.message}`)
  }
  for (let page = 1; ; page++) {
    const { data, error: uErr } = await admin.auth.admin.listUsers({ page, perPage: 1000 })
    if (uErr) {
      errors.push(`列出使用者：${uErr.message}`)
      break
    }
    for (const u of data.users) {
      if (!u.email?.startsWith(PREFIX)) continue
      const { error: dErr } = await admin.auth.admin.deleteUser(u.id)
      if (dErr) errors.push(`刪除使用者 ${u.email}：${dErr.message}`)
    }
    if (data.users.length < 1000) break
  }
  if (errors.length) throw new Error(`活動報名 e2e 清理失敗：\n${errors.join('\n')}`)
}

async function createEvent(
  tenantId: string,
  hostMemberId: string,
  o: { title: string; capacity: number; fee: number; payment: 'transfer' | 'onsite' },
): Promise<{ id: string; code: string }> {
  const start = Date.now() + 14 * DAY
  return must(
    await admin
      .from('events')
      .insert({
        tenant_id: tenantId,
        title: o.title,
        start_at: new Date(start).toISOString(),
        end_at: new Date(start + 2 * 3600 * 1000).toISOString(),
        capacity: o.capacity,
        max_per_signup: Math.min(5, o.capacity),
        waitlist_enabled: true,
        fee: o.fee,
        payment_method: o.payment,
        host_member_ids: [hostMemberId],
        status: 'open',
      })
      .select('id, code')
      .single(),
    `events ${o.title}`,
  )
}

// 準備資料的順序要過 events_guard（supabase/migrations/20261202100000_event_signup.sql）：
// - 後端身分（auth.uid() 是空的）直接寫入 status='open' 的活動不會被擋（防線只擋登入者）；
// - 但 host_member_ids 一律檢查：不可為空、都要是這個教練團隊「在職」成員的 id
//   → 先建 Owner 的 tenant_members（status 'active'），再用它的 id 建活動；
// - 轉帳的活動先建好 tenant_payment_settings（結果頁才拿得到收款帳號），再建活動；
// - max_per_signup 不可超過 capacity、fee 與 payment_method 要一致（表的 check）。
async function setup(): Promise<Ctx> {
  await cleanup()
  const ts = Date.now()
  const slug = `${PREFIX}${ts}`
  const tenant = must(
    await admin
      .from('tenants')
      .insert({ slug, name: `E2E 活動報名 ${ts}`, status: 'active', contact_line_id: '@e2e-coach' })
      .select('id')
      .single(),
    'tenants',
  )
  const email = `${PREFIX}owner-${ts}@example.com`
  const { data: user, error: uErr } = await admin.auth.admin.createUser({
    email,
    password: TEST_PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: 'E2E活動教練', display_name: 'E2E活動教練' },
  })
  if (uErr) throw new Error(`createUser: ${uErr.message}`)
  const member = must(
    await admin
      .from('tenant_members')
      .insert({ tenant_id: tenant.id, user_id: user.user.id, role: 'owner', status: 'active' })
      .select('id')
      .single(),
    'tenant_members',
  )
  must(
    await admin
      .from('tenant_payment_settings')
      .insert({
        tenant_id: tenant.id,
        bank_name: '台灣銀行',
        bank_code: '004',
        account_number: ACCOUNT_NUMBER,
        account_name: 'E2E王小明',
      })
      .select('tenant_id')
      .single(),
    'tenant_payment_settings',
  )
  const transfer = await createEvent(tenant.id, member.id, {
    title: 'E2E 轉帳活動',
    capacity: 10,
    fee: 500,
    payment: 'transfer',
  })
  const small = await createEvent(tenant.id, member.id, {
    title: 'E2E 一個名額',
    capacity: 1,
    fee: 300,
    payment: 'transfer',
  })
  const onsite = await createEvent(tenant.id, member.id, {
    title: 'E2E 現場付款',
    capacity: 10,
    fee: 600,
    payment: 'onsite',
  })
  return {
    slug,
    tenantId: tenant.id,
    ownerMemberId: member.id,
    transferCode: transfer.code,
    smallCode: small.code,
    smallId: small.id,
    onsiteCode: onsite.code,
  }
}

async function fillSignup(page: Page, name: string, phone: string) {
  await page.getByLabel('姓名').fill(name)
  await page.getByLabel('手機').fill(phone)
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  test.setTimeout(180_000)
  try {
    ctx = await setup()
  } catch (e) {
    await cleanup()
    throw e
  }
})

test.afterAll(async () => {
  test.setTimeout(120_000)
  await cleanup()
})

test('轉帳報名 → 結果頁看到收款帳號 → 填末 5 碼 → 等教練核對；重新整理內容還在', async ({
  page,
}) => {
  await page.goto(`/${ctx.slug}/events/${ctx.transferCode}`)
  await expect(page.getByRole('heading', { name: 'E2E 轉帳活動' })).toBeVisible()
  await fillSignup(page, 'E2E張小安', '0900-000-101')
  await page.getByRole('button', { name: '送出報名' }).click()

  await expect(page).toHaveURL(TOKEN_IN_URL)
  await expect(page.getByText('報名已收到，還差一步')).toBeVisible()
  await expect(page.getByText(ACCOUNT_NUMBER)).toBeVisible()
  await expect(page.getByText('轉帳備註請寫：')).toBeVisible()

  await page.getByLabel('轉出帳號的末 5 碼').fill('12345')
  await page.getByRole('button', { name: '送出', exact: true }).click()
  await expect(page.getByText('已收到末 5 碼 12345，等教練核對')).toBeVisible()

  await page.reload()
  await expect(page.getByText('已收到末 5 碼 12345，等教練核對')).toBeVisible()
  await expect(page.getByText('要取消請聯絡教練')).toBeVisible()
  await expect(page.getByRole('button', { name: '取消報名' })).toHaveCount(0)
})

test('查詢我的報名：手機＋姓名查回結果頁；姓名錯和沒有報名顯示同一句', async ({ page }) => {
  await page.goto(`/${ctx.slug}/events/${ctx.transferCode}`)
  await page.getByRole('button', { name: '查詢我的報名' }).click()
  await page.getByLabel('報名時填的手機').fill('0900000101')
  await page.getByLabel('報名時填的姓名').fill('E2E錯的名字')
  await page.getByRole('button', { name: '查詢', exact: true }).click()
  const notFound = page.getByText('找不到符合的報名，請確認手機號碼與姓名')
  await expect(notFound).toBeVisible()

  await page.getByLabel('報名時填的手機').fill('0900000199')
  await page.getByLabel('報名時填的姓名').fill('E2E張小安')
  await page.getByRole('button', { name: '查詢', exact: true }).click()
  await expect(notFound).toBeVisible()

  await page.getByLabel('報名時填的手機').fill('0900000101')
  await page.getByRole('button', { name: '查詢', exact: true }).click()
  await expect(page).toHaveURL(TOKEN_IN_URL)
  await expect(page.getByText('已收到末 5 碼 12345，等教練核對')).toBeVisible()
})

test('填表時名額被別人報走 →「剛剛額滿了，要改排候補嗎？」→ 排候補 → 候補第 1 順位、看不到收款帳號', async ({
  page,
}) => {
  await page.goto(`/${ctx.slug}/events/${ctx.smallCode}`)
  await expect(page.getByRole('button', { name: '送出報名' })).toBeVisible()
  await fillSignup(page, 'E2E候補者', '0900000102')

  // 別人先把最後一個名額報走（後端身分直接呼叫資料庫函式）
  const { error } = await admin.rpc('event_signup_create', {
    p_event_id: ctx.smallId,
    p_name: 'E2E搶先的人',
    p_phone: '0900000103',
    p_headcount: 1,
    p_answers: {},
    p_source_hash: 'e2e-other-source',
    p_allow_waitlist: false,
  })
  if (error) throw new Error(`先報走名額失敗：${error.message}`)

  await page.getByRole('button', { name: '送出報名' }).click()
  await expect(page.getByText('剛剛額滿了，要改排候補嗎？')).toBeVisible()
  await expect(page.getByLabel('姓名')).toHaveValue('E2E候補者')
  await page.getByRole('button', { name: '排候補', exact: true }).first().click()

  await expect(page).toHaveURL(TOKEN_IN_URL)
  await expect(page.getByText('候補中，第 1 順位')).toBeVisible()
  await expect(page.getByText(ACCOUNT_NUMBER)).toHaveCount(0)

  // 網頁原始碼也找不到收款帳號
  const res = await page.request.get(page.url())
  expect(await res.text()).not.toContain(ACCOUNT_NUMBER)
})

test('現場付款報名 → 自己取消（先確認）→ 已取消', async ({ page }) => {
  await page.goto(`/${ctx.slug}/events/${ctx.onsiteCode}`)
  await fillSignup(page, 'E2E現場付款', '0900000104')
  await page.getByRole('button', { name: '送出報名' }).click()
  await expect(page).toHaveURL(TOKEN_IN_URL)
  await expect(page.getByText('當天請準備')).toBeVisible()

  await page.getByRole('button', { name: '取消報名' }).click()
  await expect(page.getByText('確定要取消報名嗎？')).toBeVisible()
  await page.getByRole('alertdialog').getByRole('button', { name: '取消報名' }).click()
  await expect(page.getByText(/^[A-Z]{1,2}\d{2,}已取消$/)).toBeVisible()
  await expect(page.getByRole('button', { name: '取消報名' })).toHaveCount(0)
})

test('活動頁與公開頁的網頁原始碼找不到收款帳號', async ({ request }) => {
  for (const path of [
    `/${ctx.slug}`,
    `/${ctx.slug}/events/${ctx.transferCode}`,
    `/${ctx.slug}/events/${ctx.smallCode}`,
  ]) {
    const res = await request.get(path)
    expect(res.ok(), path).toBe(true)
    const body = await res.text()
    expect(body, path).not.toContain(ACCOUNT_NUMBER)
    expect(body, path).not.toContain('account_number')
  }
})
