/**
 * 同一教練團隊在職成員的名字（supabase/migrations/20261205100000_team_member_names.sql）：
 *   tenant_team_member_names(教練團隊 id) 只回在職成員的編號、帳號編號、身分、顯示名稱，
 *   只有這個教練團隊的在職成員能呼叫。成員表本身的讀取規則不變（助教仍只讀得到自己那一列）。
 * 最後照檔頭「還原」那段實際跑一次，再重新執行本檔仍可以。
 */
import { describe } from 'vitest'
import { restoreSqlOf } from './helpers/event-slot-blocking'
import {
  ANON,
  call,
  createMember,
  createPlatformAdmin,
  createTenant,
  createUser,
  Recorder,
  registerChecks,
  SERVICE,
  user,
  type Row,
} from './helpers/harness'
import { bootDatabase, runMigrationFile } from './helpers/pglite'

const FILE = '20261205100000_team_member_names.sql'
const rec = new Recorder()
const { db } = await bootDatabase()
const q = async (sql: string, p: unknown[] = []): Promise<Row[]> =>
  (await db.query<Row>(sql, p)).rows

await rec.run(async () => {
  const owner = await createUser(db)
  const staffA = await createUser(db)
  const staffB = await createUser(db)
  const removed = await createUser(db)
  const owner2 = await createUser(db)
  const student = await createUser(db)
  const admin = await createPlatformAdmin(db)
  const T1 = await createTenant(db, 'n1')
  const T2 = await createTenant(db, 'n2')
  const mOwner = await createMember(db, T1, owner, 'owner')
  const mA = await createMember(db, T1, staffA, 'staff', 'active', mOwner)
  const mB = await createMember(db, T1, staffB, 'staff', 'active', mOwner)
  await createMember(db, T1, removed, 'staff', 'removed', mOwner)
  await createMember(db, T1, null, 'staff', 'invited', mOwner)
  await createMember(db, T2, owner2, 'owner')
  // 顯示名稱：Owner 有設姓名（頭尾有全形空白）；助教 A 姓名只有全形空白與換行 → 用邀請信箱；
  // 助教 B 兩者都沒有。去空白的規則與程式的 trim() 一致（含全形空白、換行）
  await q(`update public.tenant_members set display_name = '　王教練 ' where id = $1`, [mOwner])
  await q(
    `update public.tenant_members set display_name = E'　\\n ', invited_email = '　amy.lin@example.test' where id = $1`,
    [mA],
  )
  await q(
    `update public.tenant_members set display_name = null, invited_email = null where id = $1`,
    [mB],
  )

  const FN = 'select * from public.tenant_team_member_names($1)'
  const sorted = (rows: Row[]) =>
    rows.map((r) => ({ id: r.id, user_id: r.user_id, role: r.role, display_name: r.display_name }))
  const want = [
    { id: mOwner, user_id: owner, role: 'owner', display_name: '王教練' },
    { id: mA, user_id: staffA, role: 'staff', display_name: 'amy.lin' },
    { id: mB, user_id: staffB, role: 'staff', display_name: null },
  ]

  for (const [who, label] of [
    [user(staffA), '助教'],
    [user(owner), 'Owner'],
  ] as const) {
    const r = await rec.check(
      db,
      'tenant_team_member_names',
      `${label}讀自己的教練團隊`,
      who,
      FN,
      [T1],
      'ok',
    )
    rec.eq(
      `tenant_team_member_names ${label}：只回在職的 3 位（Owner 在前）、名字照「姓名 → 信箱 @ 前段 → 空白」`,
      r.ok ? sorted(r.rows) : null,
      want,
    )
  }
  {
    const r = await call(db, user(staffA), FN, [T1])
    rec.eq(
      'tenant_team_member_names 只回 4 個欄位（不含信箱、邀請連結、狀態）',
      r.ok ? Object.keys(r.rows[0]).sort() : null,
      ['display_name', 'id', 'role', 'user_id'],
    )
  }

  for (const [who, label] of [
    [user(owner2), '別的教練團隊的 Owner'],
    [user(student), '學員帳號'],
    [user(removed), '已移除的助教'],
    [user(admin), '平台管理員（不是成員）'],
  ] as const) {
    const r = await rec.check(db, 'tenant_team_member_names', label, who, FN, [T1], 'NOT_ALLOWED')
    rec.eq(`tenant_team_member_names ${label}：錯誤代碼 42501`, r.ok ? null : r.code, '42501')
  }
  await rec.check(
    db,
    'tenant_team_member_names',
    '教練團隊 id 空白',
    user(staffA),
    FN,
    [null],
    'NOT_ALLOWED',
  )
  await rec.check(db, 'tenant_team_member_names', '沒登入', ANON, FN, [T1], 'permission denied')
  // 後端身分沒有登入者 → 一樣不給（程式只會用登入者身分呼叫）
  await rec.check(
    db,
    'tenant_team_member_names',
    '後端身分（沒有登入者）',
    SERVICE,
    FN,
    [T1],
    'NOT_ALLOWED',
  )

  // 成員表本身的讀取規則不變：助教仍只讀得到自己那一列
  {
    const r = await rec.check(
      db,
      'tenant_members',
      '助教直接讀成員表',
      user(staffA),
      `select id from public.tenant_members where tenant_id = $1`,
      [T1],
      'ok',
    )
    rec.eq(
      'tenant_members 讀取規則不變：助教只讀得到自己',
      r.ok ? r.rows.map((x: Row) => x.id) : null,
      [mA],
    )
  }

  // 權限
  {
    const [p] = await q(
      `select has_function_privilege('anon', 'public.tenant_team_member_names(uuid)', 'execute') a,
              has_function_privilege('authenticated', 'public.tenant_team_member_names(uuid)', 'execute') u`,
    )
    rec.eq('權限 tenant_team_member_names：沒登入不可、登入者可', [p.a, p.u], [false, true])
  }

  // 還原語法
  {
    const restored = await db.exec(restoreSqlOf(FILE)).then(
      () => '',
      (e: unknown) => String((e as Error).message),
    )
    rec.ok('還原 檔頭的還原語法執行成功', restored === '', restored)
    const exists = async () =>
      (await q(`select to_regprocedure('public.tenant_team_member_names(uuid)') is not null fn`))[0]
        .fn
    rec.eq('還原 之後：函式不在了', await exists(), false)
    const m2 = await runMigrationFile(db, FILE)
    const m3 = await runMigrationFile(db, FILE)
    rec.eq('還原 之後再執行本檔兩次都成功（可重複執行）', [m2.ok, m3.ok], [true, true])
    rec.eq('還原 再執行後：函式在', await exists(), true)
  }
})

describe('同一教練團隊在職成員的名字', () => {
  registerChecks(rec.results)
})
