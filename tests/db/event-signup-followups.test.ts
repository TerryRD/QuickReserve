/**
 * 活動報名的兩個補強（supabase/migrations/20261204100100_event_signup_followups.sql）：
 *   1. 收款帳號 tenant_payment_settings：有登入者寫入時，updated_by 一律是登入者、updated_at 是現在；
 *      沒有登入者（後端身分、管理連線）寫入時只補 updated_at，不動 updated_by。
 *   2. event_seats_taken_for_member：教練團隊成員讀一場活動已佔幾個名額，與 event_seats_taken 相同。
 * 最後照檔頭「還原」那段實際跑一次，再重新執行本檔仍可以。
 */
import { describe } from 'vitest'
import { EVENT_SIGNUP_FOLLOWUPS, restoreSqlOf } from './helpers/event-slot-blocking'
import {
  ANON,
  createMember,
  createPlatformAdmin,
  createTenant,
  createUser,
  Recorder,
  registerChecks,
  SERVICE,
  SUPER,
  user,
  type Row,
} from './helpers/harness'
import { bootDatabase, runMigrationFile } from './helpers/pglite'

const rec = new Recorder()
const { db } = await bootDatabase()
const q = async (sql: string, p: unknown[] = []): Promise<Row[]> =>
  (await db.query<Row>(sql, p)).rows

await rec.run(async () => {
  const owner = await createUser(db)
  const staff = await createUser(db)
  const removed = await createUser(db)
  const owner2 = await createUser(db)
  const student = await createUser(db)
  const admin = await createPlatformAdmin(db)
  const T1 = await createTenant(db, 'f1')
  const T2 = await createTenant(db, 'f2')
  const T3 = await createTenant(db, 'f3')
  const mOwner = await createMember(db, T1, owner, 'owner')
  await createMember(db, T1, staff, 'staff', 'active', mOwner)
  await createMember(db, T1, removed, 'staff', 'removed', mOwner)
  const mOwner2 = await createMember(db, T2, owner2, 'owner')
  const OWNER = user(owner)
  const STAFF = user(staff)

  // ---------- 1. 收款帳號：誰、什麼時候改的 ----------
  const INSERT = `insert into public.tenant_payment_settings
      (tenant_id, bank_name, bank_code, account_number, account_name, updated_by, updated_at)
    values ($1, '台灣銀行', '004', '123456789', '王教練', $2, now() - interval '3 days')
    returning updated_by, updated_at = now() as fresh`
  const UPDATE = `update public.tenant_payment_settings
       set bank_name = $3, updated_by = $2, updated_at = now() - interval '3 days'
     where tenant_id = $1
    returning updated_by, updated_at = now() as fresh`

  {
    const r = await rec.check(
      db,
      'tenant_payment_settings',
      'Owner 新增、程式傳別人的 id',
      OWNER,
      INSERT,
      [T1, staff],
      'ok',
    )
    rec.eq('Owner 新增：updated_by 被強制成自己、updated_at 是現在', r.ok ? r.rows[0] : null, {
      updated_by: owner,
      fresh: true,
    })
  }
  {
    const r = await rec.check(
      db,
      'tenant_payment_settings',
      'Owner 修改、程式傳空白',
      OWNER,
      UPDATE,
      [T1, null, '第一銀行'],
      'ok',
    )
    rec.eq(
      'Owner 修改（傳空白）：updated_by 仍是自己、updated_at 是現在',
      r.ok ? r.rows[0] : null,
      {
        updated_by: owner,
        fresh: true,
      },
    )
  }
  {
    const r = await rec.check(
      db,
      'tenant_payment_settings',
      'Owner 修改、程式傳別人的 id',
      OWNER,
      UPDATE,
      [T1, staff, '彰化銀行'],
      'ok',
    )
    rec.eq('Owner 修改（傳別人）：updated_by 仍是自己', r.ok ? r.rows[0] : null, {
      updated_by: owner,
      fresh: true,
    })
  }
  {
    const r = await rec.check(
      db,
      'tenant_payment_settings',
      '後端身分修改、傳某個 id',
      SERVICE,
      UPDATE,
      [T1, staff, '合作金庫'],
      'ok',
    )
    rec.eq(
      '後端身分修改：updated_by 照寫入的內容、updated_at 仍補成現在',
      r.ok ? r.rows[0] : null,
      {
        updated_by: staff,
        fresh: true,
      },
    )
  }
  {
    const r = await rec.check(
      db,
      'tenant_payment_settings',
      '管理連線新增、updated_by 空白',
      SUPER,
      INSERT,
      [T3, null],
      'ok',
    )
    rec.eq('管理連線新增：updated_by 維持空白、updated_at 補成現在', r.ok ? r.rows[0] : null, {
      updated_by: null,
      fresh: true,
    })
  }
  {
    // 助教不能寫（活動報名主檔的存取規則，本檔不動）
    await rec.check(
      db,
      'tenant_payment_settings',
      '助教新增自己教練團隊的收款帳號',
      STAFF,
      INSERT,
      [T1, staff],
      'row-level security',
    )
    const r = await rec.check(
      db,
      'tenant_payment_settings',
      '助教修改',
      STAFF,
      UPDATE,
      [T1, staff, '助教改的'],
      'ok',
    )
    rec.eq('助教修改：一筆都沒改到', r.ok ? r.rows.length : -1, 0)
    rec.eq(
      '助教修改後：資料仍是後端身分最後寫入的內容',
      (
        await q(
          `select bank_name, updated_by from public.tenant_payment_settings where tenant_id = $1`,
          [T1],
        )
      )[0],
      { bank_name: '合作金庫', updated_by: staff },
    )
  }

  // ---------- 2. 教練端讀名額 ----------
  const mkEvent = async (o: { tenant: string; host: string; fee: number; pm: string }) =>
    (
      await q(
        `insert into public.events (tenant_id, title, start_at, end_at, capacity, max_per_signup, fee, payment_method, status, host_member_ids)
         values ($1, '名額測試', now() + interval '5 days', now() + interval '5 days 2 hours', 20, 5, $2, $3, 'open', $4::uuid[])
         returning id`,
        [o.tenant, o.fee, o.pm, `{${o.host}}`],
      )
    )[0].id as string
  let phone = 20000000
  const signup = async (ev: string, hc: number): Promise<string> =>
    (
      await db.transaction(async (tx) => {
        await tx.query('set local role service_role')
        return (
          await tx.query<Row>(
            `select public.event_signup_create($1, '王小明', $2, $3, '{}'::jsonb, null, false) t`,
            [ev, '09' + String(phone++), hc],
          )
        ).rows
      })
    )[0].t
  const evFree = await mkEvent({ tenant: T1, host: mOwner, fee: 0, pm: 'free' })
  await signup(evFree, 2)
  await signup(evFree, 1)
  const evTransfer = await mkEvent({ tenant: T1, host: mOwner, fee: 500, pm: 'transfer' })
  await signup(evTransfer, 3)
  const expired = await signup(evTransfer, 2)
  // 待付款過了保留期限：還沒改成逾期釋出，但名額已經不算
  await q(
    `update public.event_signups set hold_expires_at = now() - interval '1 minute' where access_token = $1`,
    [expired],
  )
  const evT2 = await mkEvent({ tenant: T2, host: mOwner2, fee: 0, pm: 'free' })

  const FN = 'select public.event_seats_taken_for_member($1) n'
  for (const [ev, label] of [
    [evFree, '免費活動（已報名 2＋1）'],
    [evTransfer, '轉帳活動（待付款 3＋已過保留期限 2）'],
  ] as const) {
    const want = (await q(`select public.event_seats_taken($1) n`, [ev]))[0].n
    for (const [who, whoLabel] of [
      [OWNER, 'Owner'],
      [STAFF, '助教'],
    ] as const) {
      const r = await rec.check(
        db,
        'event_seats_taken_for_member',
        `${whoLabel}讀${label}`,
        who,
        FN,
        [ev],
        'ok',
      )
      rec.eq(
        `event_seats_taken_for_member ${whoLabel}讀${label}：與 event_seats_taken 相同`,
        r.ok ? r.rows[0].n : null,
        want,
      )
    }
  }
  rec.eq(
    'event_seats_taken 本身：免費 3、轉帳 3（過了保留期限的 2 不算）',
    [
      (await q(`select public.event_seats_taken($1) n`, [evFree]))[0].n,
      (await q(`select public.event_seats_taken($1) n`, [evTransfer]))[0].n,
    ],
    [3, 3],
  )
  await rec.check(
    db,
    'event_seats_taken_for_member',
    '別的教練團隊的 Owner',
    user(owner2),
    FN,
    [evFree],
    'NOT_ALLOWED',
  )
  await rec.check(
    db,
    'event_seats_taken_for_member',
    '學員帳號',
    user(student),
    FN,
    [evFree],
    'NOT_ALLOWED',
  )
  await rec.check(
    db,
    'event_seats_taken_for_member',
    '已移除的助教',
    user(removed),
    FN,
    [evFree],
    'NOT_ALLOWED',
  )
  await rec.check(
    db,
    'event_seats_taken_for_member',
    '平台管理員（不是成員）',
    user(admin),
    FN,
    [evFree],
    'NOT_ALLOWED',
  )
  await rec.check(
    db,
    'event_seats_taken_for_member',
    'Owner 讀別的教練團隊的活動',
    OWNER,
    FN,
    [evT2],
    'NOT_ALLOWED',
  )
  await rec.check(
    db,
    'event_seats_taken_for_member',
    '沒登入',
    ANON,
    FN,
    [evFree],
    'permission denied',
  )
  {
    const r = await rec.check(
      db,
      'event_seats_taken_for_member',
      '活動不存在',
      OWNER,
      FN,
      ['00000000-0000-0000-0000-000000000000'],
      'EVENT_NOT_FOUND',
    )
    rec.eq('活動不存在：錯誤代碼 P0002（與活動報名主檔相同）', r.ok ? null : r.code, 'P0002')
  }
  {
    const r = await rec.check(
      db,
      'event_seats_taken_for_member',
      '別的教練團隊的 Owner（錯誤代碼）',
      user(owner2),
      FN,
      [evFree],
      'NOT_ALLOWED',
    )
    rec.eq('不是成員：錯誤代碼 42501（與活動報名主檔相同）', r.ok ? null : r.code, '42501')
  }

  // ---------- 權限 ----------
  {
    const [p] = await q(
      `select has_function_privilege('anon', 'public.event_seats_taken_for_member(uuid)', 'execute') a,
              has_function_privilege('authenticated', 'public.event_seats_taken_for_member(uuid)', 'execute') u,
              has_function_privilege('anon', 'public.tenant_payment_settings_stamp()', 'execute') ta,
              has_function_privilege('authenticated', 'public.tenant_payment_settings_stamp()', 'execute') tu`,
    )
    rec.eq('權限 event_seats_taken_for_member：沒登入不可、登入者可', [p.a, p.u], [false, true])
    rec.eq('權限 trigger 函式：沒登入、登入者都不可', [p.ta, p.tu], [false, false])
  }

  // ---------- 還原語法 ----------
  {
    const restored = await db.exec(restoreSqlOf(EVENT_SIGNUP_FOLLOWUPS)).then(
      () => '',
      (e: unknown) => String((e as Error).message),
    )
    rec.ok('還原 檔頭的還原語法執行成功', restored === '', restored)
    const objects = async () =>
      (
        await q(`select
          (select count(*)::int from pg_trigger where tgrelid = 'public.tenant_payment_settings'::regclass and tgname = 'tenant_payment_settings_stamp') trg,
          to_regprocedure('public.tenant_payment_settings_stamp()') is not null tfn,
          to_regprocedure('public.event_seats_taken_for_member(uuid)') is not null fn`)
      )[0]
    rec.eq('還原 之後：trigger 與兩支函式都不在了', await objects(), {
      trg: 0,
      tfn: false,
      fn: false,
    })
    const r = await rec.check(
      db,
      'tenant_payment_settings',
      '還原後 Owner 修改、傳別人的 id',
      OWNER,
      UPDATE,
      [T1, staff, '還原後'],
      'ok',
    )
    rec.eq('還原 之後：回到只靠程式寫入（傳什麼就是什麼）', r.ok ? r.rows[0] : null, {
      updated_by: staff,
      fresh: false,
    })
    const m2 = await runMigrationFile(db, EVENT_SIGNUP_FOLLOWUPS)
    const m3 = await runMigrationFile(db, EVENT_SIGNUP_FOLLOWUPS)
    rec.eq('還原 之後再執行本檔兩次都成功（可重複執行）', [m2.ok, m3.ok], [true, true])
    rec.eq('還原 再執行後：trigger 與兩支函式都在', await objects(), {
      trg: 1,
      tfn: true,
      fn: true,
    })
  }
})

describe('活動報名補強：收款帳號自動記錄、教練端讀名額', () => {
  registerChecks(rec.results)
})
