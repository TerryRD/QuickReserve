/**
 * 同一教練團隊其他教練的不可用時段（supabase/migrations/20261205100100_team_unavailable_times.sql）：
 *   team_unavailable_times(教練團隊 id, 成員 id 清單, 起, 迄) 只回時間、不回原因，
 *   只回這個教練團隊在職成員的，只有這個教練團隊的在職成員能呼叫。
 *   不可用時段表本身的讀取規則不變（助教仍只讀得到自己的）。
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

const FILE = '20261205100100_team_unavailable_times.sql'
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
  const T1 = await createTenant(db, 'u1')
  const T2 = await createTenant(db, 'u2')
  const mOwner = await createMember(db, T1, owner, 'owner')
  const mA = await createMember(db, T1, staffA, 'staff', 'active', mOwner)
  const mB = await createMember(db, T1, staffB, 'staff', 'active', mOwner)
  const mRemoved = await createMember(db, T1, removed, 'staff', 'removed', mOwner)
  const mOwner2 = await createMember(db, T2, owner2, 'owner')

  // 不可用時段：時間用「現在起幾小時」；原因都填，確認函式不回原因
  const ev = async (member: string, fromH: number, toH: number, reason: string) =>
    (
      await q(
        `insert into public.unavailable_events (member_id, start_at, end_at, reason)
         values ($1, now() + make_interval(hours => $2), now() + make_interval(hours => $3), $4)
         returning id`,
        [member, fromH, toH, reason],
      )
    )[0].id as string
  const eOwner = await ev(mOwner, 10, 12, 'Owner 看牙醫')
  const eB = await ev(mB, 20, 22, '助教 B 家裡有事')
  const eBEdge = await ev(mB, 46, 50, '跨過查詢結束時間')
  await ev(mB, 100, 102, '查詢範圍外')
  await ev(mRemoved, 10, 12, '已移除成員')
  await ev(mOwner2, 10, 12, '別的教練團隊')
  const eA = await ev(mA, 30, 31, '助教 A 自己的')

  const FN = `select * from public.team_unavailable_times($1, $2::uuid[], now(), now() + interval '48 hours')`
  const ALL = [mOwner, mA, mB, mRemoved, mOwner2]

  {
    const r = await rec.check(
      db,
      'team_unavailable_times',
      '助教 A 讀整個團隊（清單含已移除、別的教練團隊）',
      user(staffA),
      FN,
      [T1, ALL],
      'ok',
    )
    rec.eq(
      'team_unavailable_times 助教：只回在職成員、範圍內（有重疊就算）的 4 筆，依開始時間排序',
      r.ok ? r.rows.map((x: Row) => [x.id, x.member_id]) : null,
      [
        [eOwner, mOwner],
        [eB, mB],
        [eA, mA],
        [eBEdge, mB],
      ],
    )
    rec.eq(
      'team_unavailable_times 只回 4 個欄位（沒有原因）',
      r.ok ? Object.keys(r.rows[0]).sort() : null,
      ['end_at', 'id', 'member_id', 'start_at'],
    )
  }
  {
    const r = await rec.check(
      db,
      'team_unavailable_times',
      'Owner 只選助教 B',
      user(owner),
      FN,
      [T1, [mB]],
      'ok',
    )
    rec.eq(
      'team_unavailable_times Owner 只選助教 B：只回 B 的',
      r.ok ? r.rows.map((x: Row) => x.id) : null,
      [eB, eBEdge],
    )
  }
  {
    const r = await rec.check(
      db,
      'team_unavailable_times',
      '成員清單空白',
      user(staffA),
      FN,
      [T1, null],
      'ok',
    )
    rec.eq('team_unavailable_times 成員清單空白：0 筆', r.ok ? r.rows.length : null, 0)
  }

  for (const [who, label] of [
    [user(owner2), '別的教練團隊的 Owner'],
    [user(student), '學員帳號'],
    [user(removed), '已移除的助教'],
    [user(admin), '平台管理員（不是成員）'],
  ] as const) {
    const r = await rec.check(
      db,
      'team_unavailable_times',
      label,
      who,
      FN,
      [T1, ALL],
      'NOT_ALLOWED',
    )
    rec.eq(`team_unavailable_times ${label}：錯誤代碼 42501`, r.ok ? null : r.code, '42501')
  }
  await rec.check(
    db,
    'team_unavailable_times',
    '別的教練團隊的 Owner 帶自己的團隊 id、清單放 T1 成員',
    user(owner2),
    FN,
    [T2, ALL],
    'ok',
  )
  {
    const r = await call(db, user(owner2), FN, [T2, ALL])
    rec.eq(
      'team_unavailable_times 帶自己團隊 id 但清單放別隊成員：只回自己團隊的',
      r.ok ? r.rows.map((x: Row) => x.member_id) : null,
      [mOwner2],
    )
  }
  await rec.check(
    db,
    'team_unavailable_times',
    '教練團隊 id 空白',
    user(staffA),
    FN,
    [null, ALL],
    'NOT_ALLOWED',
  )
  await rec.check(db, 'team_unavailable_times', '沒登入', ANON, FN, [T1, ALL], 'permission denied')
  await rec.check(
    db,
    'team_unavailable_times',
    '後端身分（沒有登入者）',
    SERVICE,
    FN,
    [T1, ALL],
    'NOT_ALLOWED',
  )

  // 不可用時段表本身的讀取規則不變：助教仍只讀得到自己的（含原因）
  {
    const r = await rec.check(
      db,
      'unavailable_events',
      '助教 A 直接讀不可用時段表',
      user(staffA),
      `select id, reason from public.unavailable_events order by start_at`,
      [],
      'ok',
    )
    rec.eq('unavailable_events 讀取規則不變：助教只讀得到自己的', r.ok ? r.rows : null, [
      { id: eA, reason: '助教 A 自己的' },
    ])
  }

  // 權限
  {
    const [p] = await q(
      `select has_function_privilege('anon', 'public.team_unavailable_times(uuid,uuid[],timestamptz,timestamptz)', 'execute') a,
              has_function_privilege('authenticated', 'public.team_unavailable_times(uuid,uuid[],timestamptz,timestamptz)', 'execute') u`,
    )
    rec.eq('權限 team_unavailable_times：沒登入不可、登入者可', [p.a, p.u], [false, true])
  }

  // 還原語法
  {
    const restored = await db.exec(restoreSqlOf(FILE)).then(
      () => '',
      (e: unknown) => String((e as Error).message),
    )
    rec.ok('還原 檔頭的還原語法執行成功', restored === '', restored)
    const exists = async () =>
      (
        await q(
          `select to_regprocedure('public.team_unavailable_times(uuid,uuid[],timestamptz,timestamptz)') is not null fn`,
        )
      )[0].fn
    rec.eq('還原 之後：函式不在了', await exists(), false)
    const m2 = await runMigrationFile(db, FILE)
    const m3 = await runMigrationFile(db, FILE)
    rec.eq('還原 之後再執行本檔兩次都成功（可重複執行）', [m2.ok, m3.ok], [true, true])
    rec.eq('還原 再執行後：函式在', await exists(), true)
  }
})

describe('同一教練團隊其他教練的不可用時段', () => {
  registerChecks(rec.results)
})
