/**
 * 學員頁與每週摘要的資料庫加總（supabase/migrations/20261205100200_booking_aggregates.sql）：
 *   1. tenant_customer_booking_stats：每位學員的預約數（所有狀態）、最後上課時間
 *   2. tenant_customer_recent_bookings：每位學員最近 N 筆預約
 *   3. weekly_summary_customer_counts：每位學員下週待確認＋已確認的預約數
 *   4. weekly_summary_member_counts：每位在職教練下週沒取消的時段數（含空時段）
 * 權限、定義、週界臨界值、參數錯誤，最後照檔頭「還原」實際跑一次，再重新執行本檔仍可以。
 */
import { describe } from 'vitest'
import { restoreSqlOf } from './helpers/event-slot-blocking'
import {
  ANON,
  createMember,
  createPlatformAdmin,
  createPurchase,
  createSlot,
  createTenant,
  createUser,
  Recorder,
  registerChecks,
  SERVICE,
  seedBookingBasics,
  user,
  type Row,
} from './helpers/harness'
import { bootDatabase, runMigrationFile } from './helpers/pglite'

const FILE = '20261205100200_booking_aggregates.sql'
const rec = new Recorder()
const { db } = await bootDatabase()
const q = async (sql: string, p: unknown[] = []): Promise<Row[]> =>
  (await db.query<Row>(sql, p)).rows

const STATS = 'select * from public.tenant_customer_booking_stats($1) order by customer_id'
const RECENT =
  'select * from public.tenant_customer_recent_bookings($1, $2, $3) order by customer_id, rn'
const CUST_WEEK = 'select * from public.weekly_summary_customer_counts($1) order by user_id'
const MEMBER_WEEK = 'select * from public.weekly_summary_member_counts($1) order by user_id'

await rec.run(async () => {
  const id = await seedBookingBasics(db)
  const T1 = id.tenant!

  /** 新增一筆預約（時段另外建、每筆一個時段，避免同一時段名額或排他限制） */
  async function addBooking(
    customer: string,
    slotId: string,
    status: string,
    serviceKey: 'sv1' | 'sv2' = 'sv1',
  ): Promise<string> {
    const c = customer.length === 1 ? id[customer]! : customer
    const tenant = (
      await q(`select tenant_id from public.availability_slots where id = $1`, [slotId])
    )[0].tenant_id
    const svc = (
      await q(`select service_id from public.availability_slots where id = $1`, [slotId])
    )[0].service_id
    return (
      await q(
        // 已取消一定要有取消類別（bookings_cancel_record_check）；這裡用舊資料的 legacy，不必另填取消人與堂數處理
        `insert into public.bookings (tenant_id, slot_id, customer_id, service_id, status, purchase_id, cancel_category)
         values ($1, $2, $3, $4, $5, $6, case when $5 = 'cancelled' then 'legacy' end) returning id`,
        [tenant, slotId, c, svc, status, id[`p_${customer}_${serviceKey}`] ?? null],
      )
    )[0].id
  }

  // ---------- 角色 ----------
  const removedUser = await createUser(db)
  await createMember(db, T1, removedUser, 'staff', 'removed', id.mOwner)
  const invitedUser = await createUser(db)
  const mInvited = await createMember(db, T1, invitedUser, 'staff', 'invited', id.mOwner)
  const admin = await createPlatformAdmin(db)
  const owner2 = await createUser(db)
  const T2 = await createTenant(db, 't2')
  const mOwner2 = await createMember(db, T2, owner2, 'owner')
  const sv2T2 = (
    await q(
      `insert into public.services (tenant_id, name, duration_minutes, max_capacity, min_attendance, cancel_deadline_hours)
       values ($1, '別團隊的課', 30, 1, 1, 24) returning id`,
      [T2],
    )
  )[0].id

  // ---------- 學員頁資料（都在現在 ±30 天內） ----------
  // 學員 A：五種狀態各一筆（Owner 的時段，間隔 2 小時），另有一筆 10 天後已取消的預約（最晚的上課時間）
  const aSlots: string[] = []
  const statuses = ['pending', 'confirmed', 'completed', 'cancelled', 'no_show']
  for (let i = 0; i < statuses.length; i++) {
    const s = await createSlot(db, T1, id.mOwner!, id.sv1!, -(i + 1) * 120)
    aSlots.push(s)
    await addBooking('A', s, statuses[i]!)
  }
  const aFuture = await createSlot(db, T1, id.mOwner!, id.sv1!, 10 * 24 * 60)
  await addBooking('A', aFuture, 'cancelled')
  // 學員 A 在別的團隊也有一筆（不可算進 T1）
  const t2Slot = (
    await q(
      `insert into public.availability_slots (tenant_id, member_id, service_id, start_at, end_at)
       values ($1, $2, $3, now() + interval '20 days', now() + interval '20 days 30 minutes') returning id`,
      [T2, mOwner2, sv2T2],
    )
  )[0].id
  const pAT2 = await createPurchase(db, { tenantId: T2, customerId: id.A!, serviceId: sv2T2 })
  await q(
    `insert into public.bookings (tenant_id, slot_id, customer_id, service_id, status, purchase_id) values ($1, $2, $3, $4, 'confirmed', $5)`,
    [T2, t2Slot, id.A, sv2T2, pAT2],
  )

  // 學員 B：12 筆，都在助教的時段（助教看得到別的教練時段的預約：讀取規則是整個團隊），間隔 2 小時往前
  const bIds: string[] = []
  for (let i = 0; i < 12; i++) {
    const s = await createSlot(db, T1, id.mStaff!, id.sv1!, -(i + 1) * 120 - 7 * 24 * 60)
    bIds.push(await addBooking('B', s, 'confirmed'))
  }
  // 學員 B 另有兩筆「上課時間相同」的（Owner 與助教同一時間各一個時段）：較晚建立的排前面
  const tieOwner = await createSlot(db, T1, id.mOwner!, id.sv1!, 5 * 24 * 60)
  const tieStaff = await createSlot(db, T1, id.mStaff!, id.sv1!, 5 * 24 * 60)
  // 預約 id 故意跟建立時間反過來（較早建立的 id 較大），只靠 id 排序就會排錯，確認建立時間真的有用到
  const tieOld = 'ffffffff-ffff-4fff-bfff-ffffffffffff'
  const tieNew = '00000000-0000-4000-8000-000000000000'
  await q(`update public.bookings set id = $2 where id = $1`, [
    await addBooking('B', tieOwner, 'confirmed'),
    tieOld,
  ])
  await q(`update public.bookings set id = $2 where id = $1`, [
    await addBooking('B', tieStaff, 'pending'),
    tieNew,
  ])
  await q(`update public.bookings set created_at = now() - interval '2 days' where id = $1`, [
    tieOld,
  ])
  await q(`update public.bookings set created_at = now() - interval '1 day' where id = $1`, [
    tieNew,
  ])
  // 學員 C：沒有預約（不可出現）

  // ---------- 1. tenant_customer_booking_stats ----------
  const want = await q(
    `select b.customer_id, count(*)::int total_bookings, max(coalesce(s.start_at, b.created_at)) last_seen_at
       from public.bookings b left join public.availability_slots s on s.id = b.slot_id
      where b.tenant_id = $1 group by b.customer_id order by b.customer_id`,
    [T1],
  )
  const ownerStats = await rec.check(
    db,
    'tenant_customer_booking_stats',
    'Owner',
    user(id.owner!),
    STATS,
    [T1],
    'ok',
  )
  const rowsOf = (r: Awaited<ReturnType<typeof rec.check>>) => (r.ok ? r.rows : null)
  const statsOf = (rows: Row[] | null, cust: string) => rows?.find((r) => r.customer_id === cust)
  rec.eq(
    'booking_stats 學員 A：五種狀態全算＋10 天後已取消的一筆＝6 筆，別團隊那筆不算',
    statsOf(rowsOf(ownerStats), id.A!)?.total_bookings,
    6,
  )
  const aFutureStart = (
    await q(`select start_at from public.availability_slots where id = $1`, [aFuture])
  )[0].start_at
  rec.eq(
    'booking_stats 學員 A：最後上課時間＝10 天後那筆已取消的上課時間（含未來、含已取消）',
    new Date(statsOf(rowsOf(ownerStats), id.A!)?.last_seen_at).toISOString(),
    new Date(aFutureStart).toISOString(),
  )
  rec.eq('booking_stats 學員 B：14 筆', statsOf(rowsOf(ownerStats), id.B!)?.total_bookings, 14)
  rec.ok('booking_stats 學員 C 沒有預約：不出現', !statsOf(rowsOf(ownerStats), id.C!))
  rec.eq(
    'booking_stats 與管理者直接數表完全相同',
    rowsOf(ownerStats)?.map((r) => [
      r.customer_id,
      r.total_bookings,
      new Date(r.last_seen_at).toISOString(),
    ]),
    want.map((r) => [r.customer_id, r.total_bookings, new Date(r.last_seen_at).toISOString()]),
  )

  // 助教：與 Owner 完全相同（現行讀取規則：助教讀得到整個團隊的預約），而且與助教直接讀表的筆數相同
  const staffStats = await rec.check(
    db,
    'tenant_customer_booking_stats',
    '在職助教',
    user(id.staff!),
    STATS,
    [T1],
    'ok',
  )
  rec.eq(
    'booking_stats 在職助教：結果與 Owner 完全相同',
    JSON.stringify(rowsOf(staffStats)),
    JSON.stringify(rowsOf(ownerStats)),
  )
  {
    const direct = await rec.check(
      db,
      'bookings',
      '在職助教直接讀表',
      user(id.staff!),
      `select count(*)::int n from public.bookings where tenant_id = $1`,
      [T1],
      'ok',
    )
    rec.eq(
      'booking_stats 不比讀表更多：助教加總＝助教直接讀表的筆數',
      rowsOf(staffStats)?.reduce((n: number, r: Row) => n + r.total_bookings, 0),
      rowsOf(direct)?.[0]?.n,
    )
  }
  const adminStats = await rec.check(
    db,
    'tenant_customer_booking_stats',
    '平台管理員',
    user(admin),
    STATS,
    [T1],
    'ok',
  )
  rec.eq(
    'booking_stats 平台管理員：結果與 Owner 相同',
    JSON.stringify(rowsOf(adminStats)),
    JSON.stringify(rowsOf(ownerStats)),
  )

  // ---------- 2. tenant_customer_recent_bookings ----------
  const recent = await rec.check(
    db,
    'tenant_customer_recent_bookings',
    'Owner，每人 10 筆',
    user(id.owner!),
    RECENT,
    [T1, 10, null],
    'ok',
  )
  const bRecent = rowsOf(recent)?.filter((r) => r.customer_id === id.B) ?? []
  rec.eq(
    'recent_bookings 學員 B 有 14 筆：只回 10 筆、名次 1～10',
    bRecent.map((r) => r.rn),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  )
  rec.eq(
    'recent_bookings 學員 B：上課時間相同的兩筆，較晚建立的排前面；其餘依上課時間新到舊',
    bRecent.map((r) => r.booking_id),
    [tieNew, tieOld, ...bIds.slice(0, 8)],
  )
  rec.eq(
    'recent_bookings 回傳原始值：狀態、服務名稱、上課時間',
    [bRecent[0]?.status, bRecent[0]?.service_name, bRecent[0]?.start_at !== null],
    ['pending', '一對一', true],
  )
  rec.eq(
    'recent_bookings 學員 A：6 筆全回（含已取消）',
    rowsOf(recent)?.filter((r) => r.customer_id === id.A).length,
    6,
  )
  {
    const one = await rec.check(
      db,
      'tenant_customer_recent_bookings',
      '只查學員 A',
      user(id.staff!),
      RECENT,
      [T1, 3, id.A],
      'ok',
    )
    rec.eq(
      'recent_bookings 帶學員：只回那位學員、最多 3 筆',
      rowsOf(one)?.map((r) => [r.customer_id === id.A, r.rn]),
      [
        [true, 1],
        [true, 2],
        [true, 3],
      ],
    )
  }
  await rec.check(
    db,
    'tenant_customer_recent_bookings',
    '筆數 0',
    user(id.owner!),
    RECENT,
    [T1, 0, null],
    'INVALID_ARGUMENT',
  )
  await rec.check(
    db,
    'tenant_customer_recent_bookings',
    '筆數空白',
    user(id.owner!),
    RECENT,
    [T1, null, null],
    'INVALID_ARGUMENT',
  )

  // ---------- 1、2 權限矩陣 ----------
  for (const [fn, sql, params] of [
    ['tenant_customer_booking_stats', STATS, [T1]],
    ['tenant_customer_recent_bookings', RECENT, [T1, 10, null]],
  ] as const) {
    for (const [who, label] of [
      [user(removedUser), '已移除的助教'],
      [user(invitedUser), '邀請中的成員'],
      [user(owner2), '別的教練團隊的 Owner'],
      [user(id.A!), '學員帳號'],
    ] as const) {
      const r = await rec.check(db, fn, label, who, sql, [...params], 'NOT_ALLOWED')
      rec.eq(`${fn} ${label}：錯誤代碼 42501`, r.ok ? null : r.code, '42501')
    }
    const nullTenant = fn === 'tenant_customer_booking_stats' ? [null] : [null, 10, null]
    await rec.check(db, fn, '教練團隊 id 空白', user(id.owner!), sql, nullTenant, 'NOT_ALLOWED')
    await rec.check(db, fn, '沒登入', ANON, sql, [...params], 'permission denied')
  }
  rec.ok('（邀請中的成員確實存在）', !!mInvited)

  // ---------- 3、4 每週摘要：週界臨界值 ----------
  // 週界取 400 天後（遠離上面的資料），時段長 1 秒（臨界值相鄰的時段不重疊）
  const ws = (await q(`select date_trunc('second', now() + interval '400 days') ws`))[0].ws as Date
  const wsIso = new Date(ws).toISOString()
  async function slotAt(memberId: string, tenantId: string, serviceId: string, offsetSql: string) {
    return (
      await q(
        `insert into public.availability_slots (tenant_id, member_id, service_id, start_at, end_at)
         values ($1, $2, $3, $4::timestamptz + interval '${offsetSql}', $4::timestamptz + interval '${offsetSql}' + interval '1 second')
         returning id`,
        [tenantId, memberId, serviceId, wsIso],
      )
    )[0].id as string
  }
  // 學員 D（只用在這一段）：臨界值四個＋各種狀態＋更遠的週
  const dBefore = await slotAt(id.mOwner!, T1, id.sv1!, '-1 second')
  const dStart = await slotAt(id.mOwner!, T1, id.sv1!, '0 second')
  const dLast = await slotAt(id.mOwner!, T1, id.sv1!, '167 hours 59 minutes 59 seconds')
  const dAfter = await slotAt(id.mOwner!, T1, id.sv1!, '168 hours')
  for (const s of [dBefore, dStart, dLast, dAfter]) await addBooking('D', s, 'confirmed')
  const dPending = await slotAt(id.mOwner!, T1, id.sv1!, '10 hours')
  await addBooking('D', dPending, 'pending')
  for (const [i, st] of (['cancelled', 'completed', 'no_show'] as const).entries()) {
    await addBooking('D', await slotAt(id.mOwner!, T1, id.sv1!, `${20 + i} hours`), st)
  }
  // 更遠的週的待確認預約（就是原本沒寫 !inner 時會被算進來的那種）
  await addBooking('D', await slotAt(id.mOwner!, T1, id.sv1!, '30 days'), 'pending')

  const custWeek = await rec.check(
    db,
    'weekly_summary_customer_counts',
    '後端身分',
    SERVICE,
    CUST_WEEK,
    [wsIso],
    'ok',
  )
  rec.eq(
    'customer_counts 學員 D：週界前 1 秒不算、剛好週界算、最後 1 秒算、168 小時整不算；待確認算；已取消／已完成／未出席與更遠的週不算＝3',
    rowsOf(custWeek)?.find((r) => r.user_id === id.D)?.booking_count,
    3,
  )
  rec.eq(
    'customer_counts 只有學員 D（其他學員下週沒有預約）',
    rowsOf(custWeek)?.map((r) => r.user_id),
    [id.D],
  )

  // 教練：Owner 下週除了上面學員 D 的 9 個時段，再加一個空時段、一個已取消的時段
  await slotAt(id.mOwner!, T1, id.sv1!, '40 hours') // 空時段：算
  const cancelledSlot = await slotAt(id.mOwner!, T1, id.sv1!, '41 hours')
  await q(`update public.availability_slots set status = 'cancelled' where id = $1`, [
    cancelledSlot,
  ])
  // 助教 1 個；已移除的助教、邀請中的成員各 1 個（不算）；邀請中還沒綁帳號的成員 1 個（不算）
  await slotAt(id.mStaff!, T1, id.sv1!, '50 hours')
  const mRemoved = (
    await q(`select id from public.tenant_members where user_id = $1`, [removedUser])
  )[0].id
  await slotAt(mRemoved, T1, id.sv1!, '51 hours')
  await slotAt(mInvited, T1, id.sv1!, '52 hours')
  const mNoUser = await createMember(db, T1, null, 'staff', 'invited', id.mOwner)
  await slotAt(mNoUser, T1, id.sv1!, '53 hours')
  // 同一個帳號在兩個團隊：Owner 也是 T2 的在職助教，T2 下週 1 個時段 → 加總
  const mOwnerInT2 = await createMember(db, T2, id.owner!, 'staff', 'active', mOwner2)
  await slotAt(mOwnerInT2, T2, sv2T2, '60 hours')

  const memberWeek = await rec.check(
    db,
    'weekly_summary_member_counts',
    '後端身分',
    SERVICE,
    MEMBER_WEEK,
    [wsIso],
    'ok',
  )
  const countOf = (uid: string) =>
    rowsOf(memberWeek)?.find((r) => r.user_id === uid)?.slot_count ?? null
  // Owner 在 T1 週內：dStart、dLast、dPending、3 個狀態時段＝6，加空時段 1＝7（已取消的時段不算）；T2 再 1＝8
  rec.eq('member_counts Owner：含空時段、不含已取消的時段、兩個團隊加總＝8', countOf(id.owner!), 8)
  rec.eq('member_counts 在職助教＝1', countOf(id.staff!), 1)
  rec.eq('member_counts 已移除的助教：不出現（只算在職成員）', countOf(removedUser), null)
  rec.eq('member_counts 邀請中的成員：不出現', countOf(invitedUser), null)
  rec.eq('member_counts 只有 Owner 與在職助教兩人', rowsOf(memberWeek)?.length, 2)

  // ---------- 3、4 參數與權限 ----------
  for (const [fn, sql] of [
    ['weekly_summary_customer_counts', CUST_WEEK],
    ['weekly_summary_member_counts', MEMBER_WEEK],
  ] as const) {
    await rec.check(db, fn, '週界空白', SERVICE, sql, [null], 'INVALID_ARGUMENT')
    await rec.check(db, fn, '教練（登入者）', user(id.owner!), sql, [wsIso], 'permission denied')
    await rec.check(db, fn, '沒登入', ANON, sql, [wsIso], 'permission denied')
  }

  // ---------- security 與權限 ----------
  {
    const rows = await q(
      `select proname, prosecdef from pg_proc
        where pronamespace = 'public'::regnamespace
          and proname in ('tenant_customer_booking_stats', 'tenant_customer_recent_bookings',
                          'weekly_summary_customer_counts', 'weekly_summary_member_counts')
        order by proname`,
    )
    rec.eq(
      'security：學員頁兩支 invoker、每週摘要兩支 definer',
      rows.map((r) => [r.proname, r.prosecdef]),
      [
        ['tenant_customer_booking_stats', false],
        ['tenant_customer_recent_bookings', false],
        ['weekly_summary_customer_counts', true],
        ['weekly_summary_member_counts', true],
      ],
    )
    const [p] = await q(
      `select has_function_privilege('authenticated', 'public.tenant_customer_booking_stats(uuid)', 'execute') a1,
              has_function_privilege('anon', 'public.tenant_customer_booking_stats(uuid)', 'execute') a2,
              has_function_privilege('authenticated', 'public.tenant_customer_recent_bookings(uuid, int, uuid)', 'execute') b1,
              has_function_privilege('anon', 'public.tenant_customer_recent_bookings(uuid, int, uuid)', 'execute') b2,
              has_function_privilege('authenticated', 'public.weekly_summary_customer_counts(timestamptz)', 'execute') c1,
              has_function_privilege('service_role', 'public.weekly_summary_customer_counts(timestamptz)', 'execute') c2,
              has_function_privilege('authenticated', 'public.weekly_summary_member_counts(timestamptz)', 'execute') d1,
              has_function_privilege('service_role', 'public.weekly_summary_member_counts(timestamptz)', 'execute') d2`,
    )
    rec.eq(
      '權限：學員頁兩支登入者可、沒登入不可；每週摘要兩支只有後端身分可',
      [p.a1, p.a2, p.b1, p.b2, p.c1, p.c2, p.d1, p.d2],
      [true, false, true, false, false, true, false, true],
    )
  }

  // ---------- 還原語法 ----------
  {
    const restored = await db.exec(restoreSqlOf(FILE)).then(
      () => '',
      (e: unknown) => String((e as Error).message),
    )
    rec.ok('還原 檔頭的還原語法執行成功', restored === '', restored)
    const count = async () =>
      (
        await q(
          `select count(*)::int n from pg_proc
            where pronamespace = 'public'::regnamespace
              and proname in ('tenant_customer_booking_stats', 'tenant_customer_recent_bookings',
                              'weekly_summary_customer_counts', 'weekly_summary_member_counts')`,
        )
      )[0].n
    rec.eq('還原 之後：4 支函式都不在了', await count(), 0)
    const m2 = await runMigrationFile(db, FILE)
    const m3 = await runMigrationFile(db, FILE)
    rec.eq('還原 之後再執行本檔兩次都成功（可重複執行）', [m2.ok, m3.ok], [true, true])
    rec.eq('還原 再執行後：4 支函式都在', await count(), 4)
  }
})

describe('學員頁與每週摘要的資料庫加總', () => {
  registerChecks(rec.results)
})
