/**
 * 移除成員前擋下（supabase/migrations/20261205100300_member_removal_guard.sql）：
 *   成員狀態改成已移除時，還有未來時段（沒取消）、啟用中的重複規則、尚未結束的活動（帶活動的教練）
 *   就回 MEMBER_HAS_FUTURE_SLOTS；不論 Owner 以登入身分直接改、或後端管理用連線都擋。
 * 最後照檔頭「還原」那段實際跑一次，再重新執行本檔仍可以。
 */
import { describe } from 'vitest'
import { createEvent, restoreSqlOf } from './helpers/event-slot-blocking'
import {
  createMember,
  createService,
  createSlot,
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

const FILE = '20261205100300_member_removal_guard.sql'
const rec = new Recorder()
const { db } = await bootDatabase()
const q = async (sql: string, p: unknown[] = []): Promise<Row[]> =>
  (await db.query<Row>(sql, p)).rows

const REMOVE = `update public.tenant_members set status = 'removed' where id = $1 returning id`
const BLOCKED = 'MEMBER_HAS_FUTURE_SLOTS'

await rec.run(async () => {
  const ownerU = await createUser(db)
  const T = await createTenant(db, 'guard')
  const mOwner = await createMember(db, T, ownerU, 'owner')
  const sv = await createService(db, T, {
    name: '一對一',
    maxCapacity: 1,
    minAttendance: 1,
    cancelDeadlineHours: 24,
  })
  const OWNER = user(ownerU)

  /** 新增一位在職助教，回 [成員 id, 帳號 id] */
  const staff = async (): Promise<[string, string]> => {
    const u = await createUser(db)
    return [await createMember(db, T, u, 'staff', 'active', mOwner), u]
  }
  const statusOf = async (m: string) =>
    (await q(`select status from public.tenant_members where id = $1`, [m]))[0].status
  const rule = async (m: string, active: boolean) =>
    (
      await q(
        `insert into public.recurring_rules (tenant_id, member_id, service_id, freq, by_weekday,
           start_time, end_time, start_date, end_condition, is_active)
         values ($1, $2, $3, 'weekly', '{1}', '10:00', '11:00', current_date, 'none', $4) returning id`,
        [T, m, sv, active],
      )
    )[0].id as string

  // 1. 什麼都沒有：Owner 可以移除
  {
    const [m] = await staff()
    await rec.check(db, 'remove', '沒有時段、規則、活動', OWNER, REMOVE, [m], 'ok')
    rec.eq('沒有時段、規則、活動：狀態變成已移除', await statusOf(m), 'removed')
  }

  // 2. 未來時段（沒人約的空時段）：Owner、後端都擋，狀態不變；detail 帶數字
  {
    const [m] = await staff()
    await createSlot(db, T, m, sv, 60)
    await createSlot(db, T, m, sv, 120)
    const r = await rec.check(
      db,
      'remove',
      '有 2 個未來空時段（Owner）',
      OWNER,
      REMOVE,
      [m],
      BLOCKED,
    )
    rec.eq('未來時段：錯誤代碼 P0001', r.ok ? null : r.code, 'P0001')
    await rec.check(db, 'remove', '有 2 個未來空時段（後端身分）', SERVICE, REMOVE, [m], BLOCKED)
    await rec.check(
      db,
      'remove',
      '有 2 個未來空時段（資料庫管理連線）',
      SUPER,
      REMOVE,
      [m],
      BLOCKED,
    )
    rec.eq('未來時段：狀態仍是在職', await statusOf(m), 'active')
    const d = await db.query(REMOVE, [m]).then(
      () => null,
      (e: unknown) => (e as { detail?: string }).detail ?? null,
    )
    rec.eq('未來時段：detail 帶三個數字', d, 'slots=2, rules=0, events=0')
  }

  // 3. 時段的邊界：已取消的、過去的、開始時間剛好是現在 → 不算；現在 + 1 秒 → 算
  {
    const [m] = await staff()
    const s = await createSlot(db, T, m, sv, 60)
    await q(`update public.availability_slots set status = 'cancelled' where id = $1`, [s])
    await createSlot(db, T, m, sv, -120)
    await rec.check(db, 'remove', '只有已取消與過去的時段', OWNER, REMOVE, [m], 'ok')
  }
  for (const [offset, expected, label] of [
    ['0 seconds', 'ok', '時段開始時間剛好是現在（不算未來）'],
    ['1 second', BLOCKED, '時段開始時間是現在 + 1 秒（算未來）'],
  ] as const) {
    const [m] = await staff()
    await rec.checkAt(
      db,
      'remove',
      label,
      OWNER,
      [
        [
          `insert into public.availability_slots (tenant_id, member_id, service_id, start_at, end_at)
           values ($1, $2, $3, now() + $4::interval, now() + $4::interval + interval '30 minutes')`,
          [T, m, sv, offset],
        ],
      ],
      REMOVE,
      [m],
      expected,
    )
  }

  // 4. 重複規則：啟用中擋、停用後可以；停用中的規則不擋
  {
    const [m] = await staff()
    const r = await rule(m, true)
    await rec.check(db, 'remove', '有啟用中的重複規則', OWNER, REMOVE, [m], BLOCKED)
    await q(`update public.recurring_rules set is_active = false where id = $1`, [r])
    await rec.check(db, 'remove', '重複規則停用之後', OWNER, REMOVE, [m], 'ok')
  }
  {
    const [m] = await staff()
    await rule(m, false)
    await rec.check(db, 'remove', '只有停用中的重複規則', OWNER, REMOVE, [m], 'ok')
  }

  // 5. 活動：開放報名、停止報名、草稿（未結束）都擋；已結束、已取消不擋；結束時間剛好是現在＝已結束
  for (const status of ['open', 'closed', 'draft'] as const) {
    const [m] = await staff()
    await createEvent(db, { tenantId: T, hosts: [mOwner, m], startMin: 60, endMin: 120, status })
    await rec.check(db, 'remove', `帶一場未結束的活動（${status}）`, OWNER, REMOVE, [m], BLOCKED)
  }
  {
    const [m] = await staff()
    await createEvent(db, { tenantId: T, hosts: [m], startMin: -30, endMin: 30 })
    await rec.check(db, 'remove', '帶一場進行中的活動', OWNER, REMOVE, [m], BLOCKED)
  }
  {
    const [m] = await staff()
    await createEvent(db, { tenantId: T, hosts: [m], startMin: -120, endMin: -60 })
    await q(
      `insert into public.events (tenant_id, title, start_at, end_at, status, host_member_ids, cancel_reason, cancelled_at)
       values ($1, '取消的活動', now() + interval '1 day', now() + interval '1 day 1 hour', 'cancelled', $2::uuid[], '下雨', now())`,
      [T, `{${m}}`],
    )
    await rec.check(db, 'remove', '只帶已結束、已取消的活動', OWNER, REMOVE, [m], 'ok')
  }
  {
    const [m] = await staff()
    const ev = await createEvent(db, { tenantId: T, hosts: [m], startMin: -60, endMin: 60 })
    await rec.checkAt(
      db,
      'remove',
      '活動結束時間剛好是現在（已結束）',
      OWNER,
      [[`update public.events set end_at = now() where id = $1`, [ev]]],
      REMOVE,
      [m],
      'ok',
    )
  }
  {
    // 改掉帶活動的教練之後就可以移除
    const [m] = await staff()
    const ev = await createEvent(db, { tenantId: T, hosts: [m], startMin: 60, endMin: 120 })
    await rec.check(db, 'remove', '改帶活動的教練之前', OWNER, REMOVE, [m], BLOCKED)
    await q(`update public.events set host_member_ids = $2::uuid[] where id = $1`, [
      ev,
      `{${mOwner}}`,
    ])
    await rec.check(db, 'remove', '改帶活動的教練之後', OWNER, REMOVE, [m], 'ok')
  }

  // 6. 不影響其他更新
  {
    const [m, u] = await staff()
    await createSlot(db, T, m, sv, 60)
    await rec.check(
      db,
      'update',
      '有未來時段的助教改自己的名字',
      user(u),
      `update public.tenant_members set display_name = '新名字' where id = $1 returning id`,
      [m],
      'ok',
    )
    // 助教改自己的狀態：照舊先被權限那一道擋下（MEMBER_ROLE_STATUS_FORBIDDEN），不是本檔的錯誤
    await rec.check(
      db,
      'remove',
      '助教改自己的狀態',
      user(u),
      REMOVE,
      [m],
      'MEMBER_ROLE_STATUS_FORBIDDEN',
    )
  }
  {
    // 已經是已移除的成員（例如本檔執行前就移除、還留著舊時段）再寫一次已移除：不擋（不是「改成」已移除）
    const m = await createMember(db, T, await createUser(db), 'staff', 'removed', mOwner)
    await createSlot(db, T, m, sv, 60)
    await rec.check(db, 'remove', '已移除的成員再寫一次已移除', SUPER, REMOVE, [m], 'ok')
  }

  // 權限：登入者不能直接呼叫觸發器函式
  {
    const [p] = await q(
      `select has_function_privilege('authenticated', 'public.tenant_members_guard_removal()', 'execute') u,
              has_function_privilege('anon', 'public.tenant_members_guard_removal()', 'execute') a`,
    )
    rec.eq('權限 觸發器函式：登入者、沒登入都不能直接執行', [p.u, p.a], [false, false])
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
          `select exists (select 1 from pg_trigger where tgrelid = 'public.tenant_members'::regclass
                           and tgname = 'tenant_members_guard_removal') t,
                  to_regprocedure('public.tenant_members_guard_removal()') is not null f`,
        )
      )[0]
    rec.eq('還原 之後：觸發器與函式都不在了', await exists(), { t: false, f: false })
    {
      const [m] = await staff()
      await createSlot(db, T, m, sv, 60)
      await rec.check(
        db,
        'remove',
        '還原之後：有未來時段也能移除（回到舊行為）',
        OWNER,
        REMOVE,
        [m],
        'ok',
      )
    }
    const m2 = await runMigrationFile(db, FILE)
    const m3 = await runMigrationFile(db, FILE)
    rec.eq('還原 之後再執行本檔兩次都成功（可重複執行）', [m2.ok, m3.ok], [true, true])
    rec.eq('還原 再執行後：觸發器與函式都在', await exists(), { t: true, f: true })
    {
      const [m] = await staff()
      await createSlot(db, T, m, sv, 60)
      await rec.check(db, 'remove', '再執行後：有未來時段又擋下', OWNER, REMOVE, [m], BLOCKED)
    }
  }
})

describe('移除成員前擋下', () => {
  registerChecks(rec.results)
})
