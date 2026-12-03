/**
 * API-level booking flow end-to-end verification against production.
 *
 * Run:  PLATFORM_ADMIN_EMAIL=... PLATFORM_ADMIN_PWD=... node scripts/e2e-verify.mjs
 *
 * Env vars (shell or .env.local):
 *   - PLATFORM_ADMIN_EMAIL / PLATFORM_ADMIN_PWD — required, no default; the script exits
 *     immediately (non-zero) if either is missing.
 */
import ws from 'ws'
globalThis.WebSocket = ws
import { createClient } from '@supabase/supabase-js'
import { config } from 'dotenv'
config({ path: '.env.local' })

const PLATFORM_EMAIL = process.env.PLATFORM_ADMIN_EMAIL
const PLATFORM_PWD = process.env.PLATFORM_ADMIN_PWD
if (!PLATFORM_EMAIL || !PLATFORM_PWD) {
  console.error(
    '錯誤：缺少平台管理員帳密。請先設定環境變數 PLATFORM_ADMIN_EMAIL 與 PLATFORM_ADMIN_PWD（可寫在 .env.local 或執行前於命令列設定），再執行本腳本。',
  )
  process.exit(1)
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const PROD_URL = 'https://quick-reserve-mu.vercel.app'

const admin = createClient(SUPABASE_URL, SERVICE_KEY)
const log = (...a) => console.log(...a)
const fail = (msg) => {
  console.error('FAIL:', msg)
  process.exit(1)
}

async function main() {
  log('\n─── Step 1: Smoke-test public routes ───')
  const routes = [
    { path: '/', expect: [200] },
    { path: '/login', expect: [200] },
    { path: '/signup', expect: [200] },
    { path: '/non-existent-tenant', expect: [200, 404] },
    { path: '/platform/dashboard', expect: [307] },
    { path: '/dashboard', expect: [307] },
    { path: '/calendar', expect: [307] },
    { path: '/services', expect: [307] },
    { path: '/bookings', expect: [307] },
    { path: '/staff', expect: [307] },
    { path: '/my-bookings', expect: [307] },
    { path: '/settings/notifications', expect: [307] },
  ]
  for (const r of routes) {
    const res = await fetch(`${PROD_URL}${r.path}`, { redirect: 'manual' })
    const ok = r.expect.includes(res.status)
    log(
      `  ${ok ? '✓' : '✗'} ${r.path} → ${res.status}${ok ? '' : ` (expected ${r.expect.join('/')})`}`,
    )
    if (!ok) fail(`route ${r.path} returned ${res.status}`)
  }

  log('\n─── Step 2: Login as platform admin via Supabase Auth ───')
  const userClient = createClient(SUPABASE_URL, ANON_KEY)
  const { data: signIn, error: signInErr } = await userClient.auth.signInWithPassword({
    email: PLATFORM_EMAIL,
    password: PLATFORM_PWD,
  })
  if (signInErr) fail(`Login: ${signInErr.message}`)
  log(`  ✓ Signed in as ${signIn.user.email}`)

  const { data: isAdmin } = await admin
    .from('platform_admins')
    .select('user_id')
    .eq('user_id', signIn.user.id)
    .maybeSingle()
  if (!isAdmin) fail('User is not in platform_admins')
  log(`  ✓ Confirmed platform_admins membership`)

  log('\n─── Step 3: Clean stale E2E test data ───')
  await admin.from('tenants').delete().like('slug', 'e2e-%')
  log('  ✓ Cleaned')

  log('\n─── Step 4: Simulate platform admin inviting a coach ───')
  const ts = Date.now()
  const slug = `e2e-coach-${ts}`
  const { data: tenant, error: tErr } = await admin
    .from('tenants')
    .insert({ slug, name: 'E2E Test Coach', status: 'active' })
    .select()
    .single()
  if (tErr) fail(`Tenant insert: ${tErr.message}`)
  log(`  ✓ Tenant created: ${tenant.id} (slug=${slug})`)

  const { data: coach, error: coachErr } = await admin.auth.admin.createUser({
    email: `e2e-coach-${ts}@example.com`,
    password: 'TestPass123!',
    email_confirm: true,
  })
  if (coachErr) fail(`Coach user: ${coachErr.message}`)
  await admin.from('customers').upsert({ id: coach.user.id, display_name: 'E2E Coach' })
  const { data: memberInsert, error: memberErr } = await admin
    .from('tenant_members')
    .insert({
      tenant_id: tenant.id,
      user_id: coach.user.id,
      role: 'owner',
      status: 'active',
    })
    .select()
    .single()
  if (memberErr) fail(`tenant_members: ${memberErr.message}`)
  log(`  ✓ Coach owner created: member_id=${memberInsert.id}`)

  log('\n─── Step 5: Coach creates service ───')
  const { data: service, error: svcErr } = await admin
    .from('services')
    .insert({
      tenant_id: tenant.id,
      name: '桌球 1 對 1 課',
      duration_minutes: 60,
      price: 1500,
    })
    .select()
    .single()
  if (svcErr) fail(`Service: ${svcErr.message}`)
  log(`  ✓ Service created: ${service.name} ($${service.price})`)

  log('\n─── Step 6: Coach creates availability slot ───')
  // 開課時間放在 48 小時後：服務的取消期限預設 24 小時，第 2 階段（20261203100200）起學員過了期限
  // 自己取消會被擋下（PAST_CANCEL_DEADLINE），放在 24 小時後的話 Step 11 一定會失敗。
  const slotStart = new Date(Date.now() + 48 * 3600 * 1000).toISOString()
  const slotEnd = new Date(Date.now() + 49 * 3600 * 1000).toISOString()
  const { data: slot, error: slotErr } = await admin
    .from('availability_slots')
    .insert({
      tenant_id: tenant.id,
      member_id: memberInsert.id,
      service_id: service.id,
      start_at: slotStart,
      end_at: slotEnd,
    })
    .select()
    .single()
  if (slotErr) fail(`Slot: ${slotErr.message}`)
  log(`  ✓ Slot created: ${slot.id}`)

  log('\n─── Step 7: Customer signs up and books via book_with_purchase ───')
  // 原本呼叫的 book_slot_atomic 早已失效：bookings.purchase_id 改成必填（S4）後，它寫入的預約沒有購買，
  // 一定被 not null 擋下（見 supabase/migrations/20260529100100_revoke_book_slot_atomic.sql），
  // 這支腳本從那時起就停在這一步。改成與畫面相同的 book_with_purchase：
  // 先替學員建一筆已核准的購買，再以 service role 代學員預約（函式允許 service role）。
  const { data: student } = await admin.auth.admin.createUser({
    email: `e2e-student-${ts}@example.com`,
    password: 'TestPass123!',
    email_confirm: true,
  })
  await admin.from('customers').upsert({ id: student.user.id, display_name: 'E2E Student' })
  const { error: purchaseErr } = await admin.from('customer_purchases').insert({
    tenant_id: tenant.id,
    customer_id: student.user.id,
    service_id: service.id,
    classes_total: 1,
    classes_used: 0,
    approval_status: 'confirmed',
    approved_at: new Date().toISOString(),
    payment_self_reported: 'claimed_paid',
  })
  if (purchaseErr) fail(`Purchase: ${purchaseErr.message}`)

  const { data: bookRows, error: bookErr } = await admin.rpc('book_with_purchase', {
    p_slot_id: slot.id,
    p_customer_id: student.user.id,
    p_customer_notes: 'E2E test booking',
  })
  if (bookErr) fail(`Book: ${bookErr.message}`)
  const booking = { id: bookRows?.[0]?.booking_id, status: bookRows?.[0]?.booking_status }
  if (!booking.id) fail('Book: book_with_purchase 沒有回傳預約')
  // 第 2 階段（20261203100200）起用堂數預約直接成立
  if (booking.status !== 'confirmed') fail(`Expected booking confirmed, got ${booking.status}`)
  log(`  ✓ Booking created via book_with_purchase: ${booking.id} (confirmed)`)

  log('\n─── Step 8: Verify slot is full (one-on-one → booked) ───')
  const { data: s1 } = await admin
    .from('availability_slots')
    .select('status')
    .eq('id', slot.id)
    .single()
  if (s1.status !== 'booked') fail(`Expected booked, got ${s1.status}`)
  log(`  ✓ Slot status = booked`)

  log('\n─── Step 9: Verify second customer CANNOT book same slot ───')
  const { data: student2 } = await admin.auth.admin.createUser({
    email: `e2e-student2-${ts}@example.com`,
    password: 'TestPass123!',
    email_confirm: true,
  })
  await admin.from('customers').upsert({ id: student2.user.id, display_name: 'E2E Student 2' })
  // 時段已額滿：book_with_purchase 先看時段狀態，不是 available／pending 就回 SLOT_UNAVAILABLE（不必先有購買）
  const { error: doubleBookErr } = await admin.rpc('book_with_purchase', {
    p_slot_id: slot.id,
    p_customer_id: student2.user.id,
  })
  if (!doubleBookErr || !doubleBookErr.message.includes('SLOT_UNAVAILABLE'))
    fail(`Expected SLOT_UNAVAILABLE, got ${doubleBookErr?.message ?? 'no error'}`)
  log(`  ✓ Second customer rejected with SLOT_UNAVAILABLE`)

  log('\n─── Step 10: Booking already confirmed (no coach confirmation needed) ───')
  // 原本這一步用 service role 直接把預約與時段改成已確認／已額滿；第 2 階段起預約一送出就成立，
  // 時段狀態也由資料庫函式算好（Step 8 已驗證），不需要再改
  log(`  ✓ Skipped: booking was confirmed on creation`)

  log('\n─── Step 11: Customer cancels (via RPC) ───')
  // Use customer's JWT context for cancel_booking, which checks auth.uid()
  const studentClient = createClient(SUPABASE_URL, ANON_KEY)
  await studentClient.auth.signInWithPassword({
    email: `e2e-student-${ts}@example.com`,
    password: 'TestPass123!',
  })
  const { error: cancelErr } = await studentClient.rpc('cancel_booking', {
    p_booking_id: booking.id,
    p_reason: 'e2e 驗證',
  })
  if (cancelErr) fail(`cancel_booking: ${cancelErr.message}`)
  const { data: bAfter } = await admin
    .from('bookings')
    .select('status')
    .eq('id', booking.id)
    .single()
  const { data: sAfter } = await admin
    .from('availability_slots')
    .select('status')
    .eq('id', slot.id)
    .single()
  if (bAfter.status !== 'cancelled') fail(`Expected cancelled, got ${bAfter.status}`)
  if (sAfter.status !== 'available') fail(`Expected available, got ${sAfter.status}`)
  log(`  ✓ Booking cancelled, slot released to available`)

  log('\n─── Step 12: Verify public tenant page renders correctly ───')
  const tenantPageRes = await fetch(`${PROD_URL}/${slug}`)
  const html = await tenantPageRes.text()
  if (tenantPageRes.status !== 200) fail(`Tenant page status ${tenantPageRes.status}`)
  if (!html.includes('E2E Test Coach')) fail('Tenant page missing coach name')
  if (!html.includes('桌球')) fail('Tenant page missing service name')
  log(`  ✓ /${slug} renders correctly (200 + coach name + service)`)

  log('\n─── Step 13: Verify suspended tenant shows "服務暫停中" ───')
  await admin.from('tenants').update({ status: 'suspended' }).eq('id', tenant.id)
  // Cache-bust + no-store
  const suspendedRes = await fetch(`${PROD_URL}/${slug}?_=${Date.now()}`, {
    cache: 'no-store',
    headers: { 'Cache-Control': 'no-cache' },
  })
  const suspHtml = await suspendedRes.text()
  if (!suspHtml.includes('服務暫停中')) {
    log(
      '  HTML snippet:',
      suspHtml.slice(suspHtml.indexOf('<main'), suspHtml.indexOf('<main') + 400),
    )
    fail('Suspended tenant should show 服務暫停中')
  }
  log(`  ✓ Suspended tenant shows "服務暫停中"`)

  log('\n─── Cleanup ───')
  await admin.from('tenants').delete().eq('id', tenant.id)
  await admin.auth.admin.deleteUser(coach.user.id)
  await admin.auth.admin.deleteUser(student.user.id)
  await admin.auth.admin.deleteUser(student2.user.id)
  log('  ✓ Test data removed')

  log('\n✅ ALL E2E CHECKS PASSED ✅')
}

main().catch((e) => {
  console.error('UNCAUGHT:', e)
  process.exit(1)
})
