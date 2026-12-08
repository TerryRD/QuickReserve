/**
 * 購買與時段只能掛自己團隊的服務；學員自己送的購買申請只能照方案
 * （supabase/migrations/20261207100000_purchase_tenant_guard.sql）。
 *   - 團隊成員（含助教）新增／修改購買、時段、重複規則，掛別家的服務 → SERVICE_TENANT_MISMATCH
 *   - 購買掛的方案不是同團隊同服務 → PACKAGE_MISMATCH
 *   - 學員自己送審：沒掛方案、堂數與方案不同、自帶到期日、來源不是一般購買、方案已下架 → PURCHASE_REQUEST_INVALID
 *   - 正常流程照常：學員照方案送審、Owner 核准、預約扣堂、退回時發補堂（登入者是學員本人）、後端身分新增
 *   - 跨團隊白拿堂數的整條路徑（新增購買 → 去別家預約）在第一步就被擋下
 * 最後照檔頭「還原」那段實際跑一次，再重新執行本檔兩次仍可以。
 */
import { describe } from 'vitest'
import { restoreSqlOf } from './helpers/event-slot-blocking'
import {
  createCustomer,
  createMember,
  createService,
  createSlot,
  createTenant,
  createUser,
  Recorder,
  registerChecks,
  SERVICE,
  user,
  type Row,
  type Who,
} from './helpers/harness'
import { bootDatabase, runMigrationFile } from './helpers/pglite'

const FILE = '20261207100000_purchase_tenant_guard.sql'
const rec = new Recorder()
const { db } = await bootDatabase()
const q = async (sql: string, p: unknown[] = []): Promise<Row[]> =>
  (await db.query<Row>(sql, p)).rows

const MISMATCH = 'SERVICE_TENANT_MISMATCH'
const PKG = 'PACKAGE_MISMATCH'
const INVALID = 'PURCHASE_REQUEST_INVALID'

/** 成員新增一筆「已核准」的購買（跨團隊白拿堂數的第一步） */
const MEMBER_INSERT = `insert into public.customer_purchases
  (tenant_id, customer_id, service_id, classes_total, classes_used, payment_self_reported, approval_status, approved_at)
  values ($1, $2, $3, 999, 0, 'claimed_paid', 'confirmed', now()) returning id`

/** 學員送審（欄位照 purchase-request-action.ts；堂數、到期日、來源可以自己改來測） */
const REQUEST = `insert into public.customer_purchases
  (tenant_id, customer_id, service_id, package_id, classes_total, classes_used,
   payment_self_reported, approval_status, expires_at, origin)
  values ($1, $2, $3, $4, $5, 0, 'claimed_paid', 'pending_review', $6, $7) returning id`

const SLOT_INSERT = `insert into public.availability_slots (tenant_id, member_id, service_id, start_at, end_at)
  values ($1, $2, $3, now() + interval '3 days', now() + interval '3 days 30 minutes') returning id`

const RULE_INSERT = `insert into public.recurring_rules (tenant_id, member_id, service_id, freq, by_weekday,
    start_time, end_time, start_date, end_condition, is_active)
  values ($1, $2, $3, 'weekly', '{2}', '10:00', '11:00', current_date, 'none', true) returning id`

const BOOK = 'select * from public.book_with_purchase($1, $2, null, null)'

await rec.run(async () => {
  // 團隊 A（Owner＋助教）與團隊 B（Owner），各有一個服務
  const ownerA = await createUser(db)
  const staffA = await createUser(db)
  const ownerB = await createUser(db)
  const TA = await createTenant(db, 'guard-a')
  const TB = await createTenant(db, 'guard-b')
  const mOwnerA = await createMember(db, TA, ownerA, 'owner')
  const mStaffA = await createMember(db, TA, staffA, 'staff', 'active', mOwnerA)
  const mOwnerB = await createMember(db, TB, ownerB, 'owner')
  const svA = await createService(db, TA, {
    name: 'A 一對一',
    maxCapacity: 1,
    minAttendance: 1,
    cancelDeadlineHours: 24,
  })
  const svA2 = await createService(db, TA, {
    name: 'A 團班',
    maxCapacity: 3,
    minAttendance: 1,
    cancelDeadlineHours: 24,
  })
  const svB = await createService(db, TB, {
    name: 'B 一對一',
    maxCapacity: 1,
    minAttendance: 1,
    cancelDeadlineHours: 24,
  })
  const pkg = async (tenant: string, service: string, count: number, active = true) =>
    (
      await q(
        `insert into public.service_packages (tenant_id, service_id, name, class_count, price, expires_in_days, is_active)
         values ($1, $2, '方案', $3, 1000, 90, $4) returning id`,
        [tenant, service, count, active],
      )
    )[0].id as string
  const pkgA5 = await pkg(TA, svA, 5)
  const pkgA2other = await pkg(TA, svA2, 5)
  const pkgAoff = await pkg(TA, svA, 5, false)
  const pkgB5 = await pkg(TB, svB, 5)

  // 助教自己也是學員（「給自己」的情境：customers 要有這一列，排除外鍵錯誤的干擾）
  await q(`insert into public.customers (id, display_name) values ($1, '助教兼學員')`, [staffA])
  const OWNER_A = user(ownerA)
  const STAFF_A = user(staffA)
  const OWNER_B = user(ownerB)
  const stu = await createCustomer(db, '學員甲')
  const STU = user(stu)
  const friend = await createCustomer(db, '朋友')

  // ---------- 1. 跨團隊白拿堂數（必修 ①）----------
  await rec.check(
    db,
    'purchase',
    'A 館助教新增「B 館服務、已核准 999 堂」的購買給自己 → 擋',
    STAFF_A,
    MEMBER_INSERT,
    [TA, staffA, svB],
    MISMATCH,
  )
  await rec.check(
    db,
    'purchase',
    'A 館 Owner 新增「B 館服務」的購買給朋友 → 擋',
    OWNER_A,
    MEMBER_INSERT,
    [TA, friend, svB],
    MISMATCH,
  )
  {
    // 整條路徑：第一步被擋，所以朋友在 B 館沒有堂數可扣，預約失敗
    const slotB = await createSlot(db, TB, mOwnerB, svB, 3 * 24 * 60)
    const r = await rec.check(
      db,
      'book_with_purchase',
      '朋友去 B 館預約（沒有 B 館的購買）→ 不能預約',
      user(friend),
      BOOK,
      [slotB, friend],
      'NO_',
    )
    if (r.ok) rec.ok('朋友去 B 館預約：不應該成功', false)
  }
  await rec.check(
    db,
    'purchase',
    '後端身分新增掛別家服務的購買 → 也擋',
    SERVICE,
    MEMBER_INSERT,
    [TA, friend, svB],
    MISMATCH,
  )
  {
    const r = await rec.check(
      db,
      'purchase',
      'A 館 Owner 新增 A 館服務的購買 → 可以（正常流程）',
      OWNER_A,
      MEMBER_INSERT,
      [TA, friend, svA],
      'ok',
    )
    const pid = r.ok ? (r.rows[0].id as string) : null
    await rec.check(
      db,
      'purchase',
      'A 館助教事後把這筆購買的服務改成 B 館的 → 擋',
      STAFF_A,
      `update public.customer_purchases set service_id = $2 where id = $1 returning id`,
      [pid, svB],
      MISMATCH,
    )
    await rec.check(
      db,
      'purchase',
      'A 館助教把這筆購買掛上 B 館的方案 → 擋',
      STAFF_A,
      `update public.customer_purchases set package_id = $2 where id = $1 returning id`,
      [pid, pkgB5],
      PKG,
    )
    await rec.check(
      db,
      'purchase',
      'A 館助教把這筆購買掛上同團隊但不同服務的方案 → 擋',
      STAFF_A,
      `update public.customer_purchases set package_id = $2 where id = $1 returning id`,
      [pid, pkgA2other],
      PKG,
    )
    await rec.check(
      db,
      'purchase',
      'A 館助教改這筆購買的已用堂數（不動團隊／服務／方案，不經過本檢查）',
      STAFF_A,
      `update public.customer_purchases set classes_used = 1 where id = $1 returning id`,
      [pid],
      'ok',
    )
  }

  // ---------- 2. 時段、重複規則掛別家服務 ----------
  await rec.check(
    db,
    'slot',
    'A 館助教開時段掛 B 館服務 → 擋',
    STAFF_A,
    SLOT_INSERT,
    [TA, mStaffA, svB],
    MISMATCH,
  )
  await rec.check(
    db,
    'slot',
    'A 館 Owner 開時段掛 B 館服務 → 擋',
    OWNER_A,
    SLOT_INSERT,
    [TA, mOwnerA, svB],
    MISMATCH,
  )
  {
    const r = await rec.check(
      db,
      'slot',
      'A 館助教開時段掛 A 館服務 → 可以',
      STAFF_A,
      SLOT_INSERT,
      [TA, mStaffA, svA],
      'ok',
    )
    const sid = r.ok ? (r.rows[0].id as string) : null
    await rec.check(
      db,
      'slot',
      'A 館助教把自己的時段改成 B 館服務 → 擋',
      STAFF_A,
      `update public.availability_slots set service_id = $2 where id = $1 returning id`,
      [sid, svB],
      MISMATCH,
    )
  }
  await rec.check(
    db,
    'rule',
    'A 館助教建重複規則掛 B 館服務 → 擋',
    STAFF_A,
    RULE_INSERT,
    [TA, mStaffA, svB],
    MISMATCH,
  )
  await rec.check(
    db,
    'rule',
    'A 館助教建重複規則掛 A 館服務 → 可以',
    STAFF_A,
    RULE_INSERT,
    [TA, mStaffA, svA],
    'ok',
  )
  await rec.check(
    db,
    'slot',
    '後端身分開時段掛 B 館服務（例如排程）→ 也擋',
    SERVICE,
    SLOT_INSERT,
    [TA, mOwnerA, svB],
    MISMATCH,
  )

  // ---------- 3. 學員自己送審（必修 ②）----------
  const req = (
    label: string,
    who: Who,
    p: [string, string, string, string | null, number, string | null, string],
    expected: string,
  ) => rec.check(db, 'request', label, who, REQUEST, p, expected)

  const okReq = await req(
    '學員照方案送審（5 堂方案、5 堂）→ 可以',
    STU,
    [TA, stu, svA, pkgA5, 5, null, 'purchase'],
    'ok',
  )
  await req(
    '學員送審不掛方案、自填 30 堂 → 擋',
    STU,
    [TA, stu, svA, null, 30, null, 'purchase'],
    INVALID,
  )
  await req(
    '學員掛 5 堂方案、自填 10 堂 → 擋',
    STU,
    [TA, stu, svA, pkgA5, 10, null, 'purchase'],
    INVALID,
  )
  await req(
    '學員掛 5 堂方案、自填 4 堂 → 擋',
    STU,
    [TA, stu, svA, pkgA5, 4, null, 'purchase'],
    INVALID,
  )
  await req(
    '學員自帶到期日 → 擋',
    STU,
    [TA, stu, svA, pkgA5, 5, new Date(Date.now() + 9e11).toISOString(), 'purchase'],
    INVALID,
  )
  await req('學員把來源填成補堂 → 擋', STU, [TA, stu, svA, pkgA5, 5, null, 'makeup'], INVALID)
  await req('學員掛已下架的方案 → 擋', STU, [TA, stu, svA, pkgAoff, 5, null, 'purchase'], INVALID)
  await req(
    '學員掛 B 館方案、卻寫 A 館 → 擋',
    STU,
    [TA, stu, svB, pkgB5, 5, null, 'purchase'],
    MISMATCH,
  )
  await req(
    '學員掛 A 館另一個服務的方案 → 擋',
    STU,
    [TA, stu, svA, pkgA2other, 5, null, 'purchase'],
    PKG,
  )
  await req('學員向 B 館照方案送審 → 可以', STU, [TB, stu, svB, pkgB5, 5, null, 'purchase'], 'ok')

  // ---------- 4. 正常流程：核准 → 預約扣堂 → 過期後退回發補堂 ----------
  {
    const pid = okReq.ok ? (okReq.rows[0].id as string) : null
    await rec.check(
      db,
      'approve',
      'A 館 Owner 核准學員的申請（改狀態、核准時間、到期日）→ 可以',
      OWNER_A,
      `update public.customer_purchases
          set approval_status = 'confirmed', approved_at = now(), approved_by = $2,
              expires_at = now() + interval '90 days'
        where id = $1 returning id`,
      [pid, ownerA],
      'ok',
    )
    const slot = await createSlot(db, TA, mOwnerA, svA, 3 * 24 * 60)
    const b = await rec.check(
      db,
      'book_with_purchase',
      '學員用核准的購買預約 A 館 → 可以',
      STU,
      BOOK,
      [slot, stu],
      'ok',
    )
    const bookingId = b.ok ? ((b.rows[0].booking_id ?? b.rows[0].id) as string) : null
    rec.ok('預約有回傳預約 id', !!bookingId, JSON.stringify(b.ok ? b.rows : null))
    rec.eq(
      '預約後：這筆購買已用 1 堂',
      (await q(`select classes_used from public.customer_purchases where id = $1`, [pid]))[0]
        ?.classes_used,
      1,
    )
    // 購買已過期 → 退回時發 1 堂補堂；登入者是學員本人（取消時就是這樣），不能被「學員自己送審」那道擋到
    await q(
      `update public.customer_purchases set expires_at = now() - interval '1 minute' where id = $1`,
      [pid],
    )
    const r = await rec.check(
      db,
      'refund_class',
      '購買已過期，退回時發補堂（登入者是學員本人）→ 可以',
      { uid: stu },
      `select public.refund_class($1, 'test', null) as r`,
      [bookingId],
      'ok',
    )
    rec.eq('退回結果是補堂', r.ok ? r.rows[0].r : null, 'makeup')
    rec.eq(
      '補堂那筆：A 館、A 館服務、已核准、1 堂、來源補堂',
      (
        await q(
          `select tenant_id = $2 and service_id = $3 and approval_status = 'confirmed'
                  and classes_total = 1 and origin = 'makeup' as ok
             from public.customer_purchases where source_booking_id = $1`,
          [bookingId, TA, svA],
        )
      )[0]?.ok,
      true,
    )
  }

  // ---------- 5. 已經不一致的舊資料（正式庫有 1 筆：待審、方案屬於別的團隊）----------
  {
    const legacy = async () => {
      await q(`alter table public.customer_purchases disable trigger customer_purchases_guard`)
      const id = (
        await q(
          `insert into public.customer_purchases (tenant_id, customer_id, service_id, package_id, classes_total,
             classes_used, payment_self_reported, approval_status)
           values ($1, $2, $3, $4, 1, 0, 'claimed_paid', 'pending_review') returning id`,
          [TA, friend, svA, pkgB5],
        )
      )[0].id as string
      await q(`alter table public.customer_purchases enable trigger customer_purchases_guard`)
      return id
    }
    const L1 = await legacy()
    await rec.check(
      db,
      'approve',
      '舊資料（方案屬於別的團隊）：Owner 核准 → 擋',
      OWNER_A,
      `update public.customer_purchases set approval_status = 'confirmed', approved_at = now() where id = $1 returning id`,
      [L1],
      PKG,
    )
    await rec.check(
      db,
      'reject',
      '舊資料：Owner 拒絕 → 可以',
      OWNER_A,
      `update public.customer_purchases set approval_status = 'rejected', rejected_reason = '方案有誤' where id = $1 returning id`,
      [L1],
      'ok',
    )
    const L2 = await legacy()
    await rec.check(
      db,
      'receipt',
      '舊資料：Owner 改備註（不動團隊／服務／方案、不核准）→ 可以',
      OWNER_A,
      `update public.customer_purchases set receipt_note = '已核對' where id = $1 returning id`,
      [L2],
      'ok',
    )
  }

  // ---------- 6. 還原與重跑 ----------
  {
    const restored = await db.exec(restoreSqlOf(FILE)).then(
      () => '',
      (e: unknown) => String((e as Error).message),
    )
    rec.ok('還原 檔頭的還原語法執行成功', restored === '', restored)
    const exists = async () =>
      (
        await q(
          `select count(*)::int n from pg_trigger
            where tgname in ('customer_purchases_guard', 'availability_slots_guard_service', 'recurring_rules_guard_service')`,
        )
      )[0].n
    rec.eq('還原 之後：三個觸發器都不在了', await exists(), 0)
    await rec.check(
      db,
      'purchase',
      '還原之後：成員掛別家服務又能新增（回到舊行為）',
      STAFF_A,
      MEMBER_INSERT,
      [TA, staffA, svB],
      'ok',
    )
    // 清掉還原期間造出的不一致資料，避免影響重跑後的檢查
    await q(`delete from public.customer_purchases where tenant_id = $1 and service_id = $2`, [
      TA,
      svB,
    ])
    const m2 = await runMigrationFile(db, FILE)
    const m3 = await runMigrationFile(db, FILE)
    rec.eq('還原 之後再執行本檔兩次都成功（可重複執行）', [m2.ok, m3.ok], [true, true])
    rec.eq('還原 再執行後：三個觸發器都在', await exists(), 3)
    await rec.check(
      db,
      'purchase',
      '再執行後：成員掛別家服務又擋下',
      STAFF_A,
      MEMBER_INSERT,
      [TA, staffA, svB],
      MISMATCH,
    )
  }
  void OWNER_B
})

describe('購買與時段只能掛自己團隊的服務', () => {
  registerChecks(rec.results)
})
