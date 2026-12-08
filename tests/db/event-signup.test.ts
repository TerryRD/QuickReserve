/**
 * 活動報名 migration 的檢查（原 QR-B check-db.mjs，294 條）。
 * 涵蓋 supabase/migrations/20261202100000_event_signup.sql 與 20261202100100_event_signup_cron.sql。
 *
 * 和原腳本的差別：前置的表與函式不再是手寫的空殼，改用真的 migration 當底——
 *   1. 依序跑活動報名之前的全部 migration；
 *   2. 活動報名兩個檔連跑兩次（第 1 段）；
 *   3. 再跑之後的 migration（第 2 階段），得到與上線後相同的資料庫，才開始後面的檢查。
 * 教練團隊、成員、使用者照真實的表結構建立（helpers/harness.ts）。
 * 身分切換改用 Supabase 的做法（資料庫角色＋request.jwt.claims），不再用 test.uid。
 *
 * 流程一路往下跑、後面的檢查依賴前面造的資料，所以整段在載入時跑完並記下每一條結果，再逐條變成具名測試。
 */
import { describe } from 'vitest'
import {
  ANON,
  asWho,
  createMember,
  createTenant,
  createUser,
  Recorder,
  registerChecks,
  SERVICE,
  user as userWho,
  type Row,
} from './helpers/harness'
import { bootDatabase, listMigrationFiles, readMigration, runMigrationFile } from './helpers/pglite'

const FILE_A = '20261202100000_event_signup.sql'
const FILE_B = '20261202100100_event_signup_cron.sql'

const rec = new Recorder()
const ok = (label: string, cond: unknown, extra = '') => rec.ok(label, cond, extra)
const err = (label: string, fn: () => Promise<unknown>, want: string, wantCode?: string) =>
  rec.err(label, fn, want, wantCode)

const { db } = await bootDatabase({ stopBefore: FILE_A })

type Exec = (sql: string, params?: unknown[]) => Promise<Row[]>
const q: Exec = asWho(db, 'super')
const svc: Exec = asWho(db, SERVICE)
const au = (uid: string): Exec => asWho(db, userWho(uid))
const anon: Exec = asWho(db, ANON)
/** 管理者連線，但「有登入者」（auth.uid() 有值）——模擬原腳本只設 test.uid、不換角色的情況 */
const superWithUid = (uid: string): Exec => asWho(db, { uid })
const arr = (a: readonly string[]) => '{' + a.join(',') + '}'
const ms = (x: unknown) => new Date(x as string).getTime()

await rec.run(async () => {
  // ---------- 1. 兩個檔連跑兩次 ----------
  for (const round of [1, 2]) {
    const a = await runMigrationFile(db, FILE_A)
    const b = a.ok ? await runMigrationFile(db, FILE_B) : a
    ok(`第 ${round} 次執行 A、B`, a.ok && b.ok, JSON.stringify(a.error ?? b.error))
    if (!a.ok || !b.ok) throw new Error(`第 ${round} 次執行 A、B 失敗`)
  }
  {
    const [r] = await q(`select count(*)::int n from pg_policies where schemaname = 'public'
      and tablename in ('events','event_questions','event_signups','tenant_payment_settings')`)
    ok('存取規則 9 條', r.n === 9, JSON.stringify(r))
    const [c] = await q(
      `select (select count(*) from cron.job)::int n, command cmd from cron.job where jobname = 'cleanup-cron-history'`,
    )
    ok(
      '排程仍是 3 個、清排程紀錄多呼叫 event_daily_cleanup',
      c.n === 3 && c.cmd.includes('event_daily_cleanup'),
      JSON.stringify(c),
    )
    const [rls] =
      await q(`select bool_and(rowsecurity) b, count(*)::int n from pg_tables where schemaname='public'
      and tablename in ('events','event_questions','event_signups','tenant_payment_settings')`)
    ok('四張表都開了列級權限', rls.b === true && rls.n === 4)
    const [lk] =
      await q(`select rowsecurity r, (select count(*)::int from pg_policies where tablename='event_lookup_attempts') p,
       has_table_privilege('authenticated','public.event_lookup_attempts','select') a, has_table_privilege('anon','public.event_lookup_attempts','insert') b,
       to_regprocedure('public.event_signup_find(uuid,text,text)') is null old_gone
       from pg_tables where tablename='event_lookup_attempts'`)
    ok(
      '查詢紀錄表：開列級權限、0 條 policy、登入者與沒登入都沒有權限；舊的三參數版本已刪',
      lk.r && lk.p === 0 && !lk.a && !lk.b && lk.old_gone,
      JSON.stringify(lk),
    )
  }

  // 活動報名之後的 migration（第 2 階段）也跑完，得到與上線後相同的資料庫
  for (const f of listMigrationFiles().filter((x) => x > FILE_B)) {
    const r = await runMigrationFile(db, f)
    if (!r.ok) throw new Error(`活動報名之後的 migration 執行失敗：${f} ${JSON.stringify(r.error)}`)
  }

  // 函式權限
  const svcFns = [
    'event_seats_taken(uuid)',
    'event_signup_create(uuid,text,text,int,jsonb,text,boolean)',
    'event_signup_get(text)',
    'event_signup_find(uuid,text,text,text)',
    'event_signup_report_transfer(text,text)',
    'event_signup_cancel_self(text)',
  ]
  const authFns = [
    'event_signups_refresh(uuid)',
    'event_signup_set_paid(uuid,boolean,boolean)',
    'event_signup_tenant_action(uuid,text,text,boolean)',
    'event_cancel(uuid,text)',
  ]
  const internalFns = [
    'event_hold_deadline(timestamptz,int)',
    'event_signup_code(text,int)',
    'event_signup_occupies(text,timestamptz)',
    'event_signup_phone_taken(uuid,text,uuid)',
    'event_require_tenant_member(uuid)',
    'events_guard()',
    'event_questions_guard()',
    'events_assign_prefix()',
    'event_daily_cleanup()',
  ]
  for (const f of svcFns) {
    const [r] = await q(
      `select has_function_privilege('anon', $1, 'execute') a, has_function_privilege('authenticated', $1, 'execute') u, has_function_privilege('service_role', $1, 'execute') s`,
      ['public.' + f],
    )
    ok(`權限 ${f}：只有後端身分`, !r.a && !r.u && r.s, JSON.stringify(r))
  }
  for (const f of authFns) {
    const [r] = await q(
      `select has_function_privilege('anon', $1, 'execute') a, has_function_privilege('authenticated', $1, 'execute') u`,
      ['public.' + f],
    )
    ok(`權限 ${f}：登入者可、沒登入不可`, !r.a && r.u, JSON.stringify(r))
  }
  for (const f of internalFns) {
    const [r] = await q(
      `select has_function_privilege('anon', $1, 'execute') a, has_function_privilege('authenticated', $1, 'execute') u`,
      ['public.' + f],
    )
    ok(`權限 ${f}：內部用，登入者與沒登入都不可`, !r.a && !r.u, JSON.stringify(r))
  }
  {
    const [r] = await q(
      `select public.event_signup_code('B', 7) a, public.event_signup_code('B', 12) b, public.event_signup_code('AA', 123) c`,
    )
    ok(
      '報名編號 B07／B12／AA123（三位數不截斷）',
      r.a === 'B07' && r.b === 'B12' && r.c === 'AA123',
      JSON.stringify(r),
    )
    const [h] = await q(`select
       public.event_hold_deadline(now() + interval '5 days', 24) = now() + interval '24 hours' a,
       public.event_hold_deadline(now() + interval '2 hours', 24) = now() + interval '2 hours' b,
       public.event_hold_deadline(now() - interval '1 hour', 6) = now() + interval '6 hours' c`)
    ok(
      '保留期限：一般＝現在+時數；快開始＝開始時間；已開始＝現在+時數',
      h.a && h.b && h.c,
      JSON.stringify(h),
    )
  }

  // ---------- 資料（照真實的表結構建立） ----------
  const user = () => createUser(db)
  const tenant = (slug: string) => createTenant(db, slug)
  const member = (
    t: string,
    u: string,
    role: 'owner' | 'staff',
    status: 'active' | 'removed' = 'active',
  ) => createMember(db, t, u, role, status)

  const U: Record<string, string> = {}
  for (const k of ['owner1', 'staff1', 'removed1', 'owner2', 'student', 'padmin', 'deluser'])
    U[k] = await user()
  const T1 = await tenant('t1')
  const T2 = await tenant('t2')
  const M = {
    owner1: await member(T1, U.owner1!, 'owner'),
    staff1: await member(T1, U.staff1!, 'staff'),
    removed1: await member(T1, U.removed1!, 'staff', 'removed'),
    owner2: await member(T2, U.owner2!, 'owner'),
    deluser: await member(T1, U.deluser!, 'owner'),
  }
  await q(`insert into platform_admins (user_id) values ($1)`, [U.padmin])
  const owner1 = au(U.owner1!)
  const staff1 = au(U.staff1!)
  const owner2 = au(U.owner2!)
  const student = au(U.student!)
  const padmin = au(U.padmin!)

  let phoneSeq = 10000000
  const nextPhone = () => '09' + String(phoneSeq++).padStart(8, '0')

  type EvOpts = {
    tenant?: string
    title?: string
    startHours?: number
    capacity?: number
    max?: number
    fee?: number
    pm?: string
    hold?: number
    status?: string
    hosts?: string[]
    waitlist?: boolean
  }
  async function mkEv(o: EvOpts = {}): Promise<Row> {
    const d = {
      tenant: T1,
      title: '測試活動',
      startHours: 120,
      capacity: 10,
      max: 5,
      fee: 0,
      pm: 'free',
      hold: 24,
      status: 'open',
      hosts: [M.owner1],
      waitlist: true,
      ...o,
    }
    const [e] = await q(
      `insert into events (tenant_id, title, start_at, end_at, capacity, max_per_signup, fee, payment_method,
         transfer_hold_hours, status, host_member_ids, waitlist_enabled)
       values ($1, $2, now() + make_interval(hours => $3), now() + make_interval(hours => $3 + 2), $4, $5, $6, $7, $8, $9, $10::uuid[], $11)
       returning *`,
      [
        d.tenant,
        d.title,
        d.startHours,
        d.capacity,
        d.max,
        d.fee,
        d.pm,
        d.hold,
        d.status,
        arr(d.hosts),
        d.waitlist,
      ],
    )
    return e
  }
  async function signup(
    eventId: string,
    hc = 1,
    wait = false,
    phone = nextPhone(),
    name = '王小明',
  ): Promise<string> {
    const [r] = await svc(`select public.event_signup_create($1,$2,$3,$4,'{}'::jsonb,null,$5) t`, [
      eventId,
      name,
      phone,
      hc,
      wait,
    ])
    return r.t
  }
  const row = async (tok: string) =>
    (await q(`select * from event_signups where access_token = $1`, [tok]))[0]
  const sid = async (tok: string) => (await row(tok)).id
  const expire = (tok: string) =>
    q(
      `update event_signups set hold_expires_at = now() - interval '1 minute' where access_token = $1`,
      [tok],
    )
  const setStatus = (tok: string, s: string) =>
    q(`update event_signups set status = $2 where access_token = $1`, [tok, s])
  const taken = async (e: string) => (await q(`select public.event_seats_taken($1) n`, [e]))[0].n
  const get = async (tok: string) => (await svc(`select public.event_signup_get($1) r`, [tok]))[0].r
  const report = async (tok: string, l5: string | null) =>
    (await svc(`select public.event_signup_report_transfer($1,$2) r`, [tok, l5]))[0].r
  const cancelSelf = async (tok: string) =>
    (await svc(`select public.event_signup_cancel_self($1) r`, [tok]))[0].r
  const setPaid = async (who: Exec, id: string, paid: boolean | null, force = false) =>
    (await who(`select public.event_signup_set_paid($1,$2,$3) r`, [id, paid, force]))[0].r
  const act = async (
    who: Exec,
    id: string,
    action: string | null,
    reason: string | null = null,
    force = false,
  ) =>
    (
      await who(`select public.event_signup_tenant_action($1,$2,$3,$4) r`, [
        id,
        action,
        reason,
        force,
      ])
    )[0].r

  // ---------- 2. 收款帳號的存取規則 ----------
  await err(
    '助教新增收款帳號被拒',
    () =>
      staff1(
        `insert into tenant_payment_settings (tenant_id, bank_name, bank_code, account_number, account_name) values ($1,'台灣銀行','004','123456789','王教練')`,
        [T1],
      ),
    'row-level security',
  )
  await owner1(
    `insert into tenant_payment_settings (tenant_id, bank_name, bank_code, account_number, account_name, updated_by) values ($1,'台灣銀行','004','123456789','王教練',$2)`,
    [T1, U.owner1],
  )
  ok(
    'Owner 新增收款帳號成功',
    (await q(`select count(*)::int n from tenant_payment_settings where tenant_id=$1`, [T1]))[0]
      .n === 1,
  )
  {
    const r = await staff1(
      `update tenant_payment_settings set bank_name='改掉' where tenant_id=$1 returning 1`,
      [T1],
    )
    ok('助教修改收款帳號影響 0 列', r.length === 0)
    const s = await staff1(`select bank_name from tenant_payment_settings where tenant_id=$1`, [T1])
    ok('助教看得到收款帳號（唯讀）', s.length === 1 && s[0].bank_name === '台灣銀行')
    const o2 = await owner2(`select 1 from tenant_payment_settings where tenant_id=$1`, [T1])
    ok('別的教練團隊看不到收款帳號', o2.length === 0)
  }

  // ---------- 3. 活動的防線（以 Owner／助教登入、直接寫 events） ----------
  const insEv = (
    who: Exec,
    hosts: string[],
    extra: { tenant?: string; status?: string; fee?: number; pm?: string } = {},
  ) =>
    who(
      `insert into events (tenant_id, title, start_at, end_at, host_member_ids, status, fee, payment_method)
       values ($1, '教練建立', now() + interval '3 days', now() + interval '3 days 2 hours', $2::uuid[], $3, $4, $5) returning *`,
      [extra.tenant ?? T1, arr(hosts), extra.status ?? 'draft', extra.fee ?? 0, extra.pm ?? 'free'],
    )
  await err('帶活動的教練是空的 → HOST_INVALID', () => insEv(owner1, []), 'HOST_INVALID')
  await err(
    '帶活動的教練是別的團隊的人 → HOST_INVALID',
    () => insEv(owner1, [M.owner2]),
    'HOST_INVALID',
  )
  await err(
    '帶活動的教練已被移除 → HOST_INVALID',
    () => insEv(owner1, [M.owner1, M.removed1]),
    'HOST_INVALID',
  )
  await err(
    '帶活動的教練不是成員 id → HOST_INVALID',
    () => insEv(owner1, ['00000000-0000-0000-0000-000000000001']),
    'HOST_INVALID',
  )
  await err(
    '後端身分寫入也檢查帶活動的教練',
    () =>
      q(
        `insert into events (tenant_id,title,start_at,end_at) values ($1,'x',now()+interval '1 day',now()+interval '25 hours')`,
        [T1],
      ),
    'HOST_INVALID',
  )
  await err(
    '新增時直接是已取消 → NOT_ALLOWED',
    () => insEv(owner1, [M.owner1], { status: 'cancelled' }),
    'NOT_ALLOWED',
  )
  await err(
    '沒有收款帳號就新增開放報名的轉帳活動 → PAYMENT_ACCOUNT_MISSING',
    () => insEv(owner2, [M.owner2], { tenant: T2, status: 'open', fee: 100, pm: 'transfer' }),
    'PAYMENT_ACCOUNT_MISSING',
  )
  const [draftT2] = await insEv(owner2, [M.owner2], {
    tenant: T2,
    status: 'draft',
    fee: 100,
    pm: 'transfer',
  })
  ok('沒有收款帳號仍可建立轉帳活動的草稿', !!draftT2)
  await err(
    '草稿 → 開放報名（轉帳、沒有收款帳號）→ PAYMENT_ACCOUNT_MISSING',
    () => owner2(`update events set status='open' where id=$1`, [draftT2.id]),
    'PAYMENT_ACCOUNT_MISSING',
  )
  const [stEv] = await insEv(staff1, [M.staff1, M.owner1], {
    status: 'draft',
    fee: 300,
    pm: 'transfer',
  })
  ok('助教可以建立活動（帶活動的教練兩位）', !!stEv && stEv.signup_prefix.length >= 1)
  await staff1(`update events set status='open' where id=$1`, [stEv.id])
  ok(
    '草稿 → 開放報名（有收款帳號）成功',
    (await q(`select status from events where id=$1`, [stEv.id]))[0].status === 'open',
  )
  await owner1(`update events set status='closed' where id=$1`, [stEv.id])
  await owner1(`update events set status='open' where id=$1`, [stEv.id])
  ok(
    '開放報名 ↔ 停止報名可以來回切',
    (await q(`select status from events where id=$1`, [stEv.id]))[0].status === 'open',
  )
  await err(
    '開放報名 → 草稿 → NOT_ALLOWED',
    () => owner1(`update events set status='draft' where id=$1`, [stEv.id]),
    'NOT_ALLOWED',
  )
  await err(
    '直接改成已取消 → NOT_ALLOWED',
    () =>
      owner1(
        `update events set status='cancelled', cancel_reason='x', cancelled_at=now() where id=$1`,
        [stEv.id],
      ),
    'NOT_ALLOWED',
  )
  await err(
    '改活動代碼 → NOT_ALLOWED',
    () => owner1(`update events set code='abc' where id=$1`, [stEv.id]),
    'NOT_ALLOWED',
  )
  await err(
    '改報名編號英文字 → NOT_ALLOWED',
    () => owner1(`update events set signup_prefix='ZZ' where id=$1`, [stEv.id]),
    'NOT_ALLOWED',
  )
  await err(
    '改建立者 → NOT_ALLOWED',
    () => owner1(`update events set created_by=$2 where id=$1`, [stEv.id, U.owner1]),
    'NOT_ALLOWED',
  )
  await err(
    '改建立時間 → NOT_ALLOWED',
    () => owner1(`update events set created_at=now()-interval '1 day' where id=$1`, [stEv.id]),
    'NOT_ALLOWED',
  )
  await err(
    '改個資刪除欄位 → NOT_ALLOWED',
    () =>
      owner1(`update events set signups_purged_at=now(), purge_summary='{}' where id=$1`, [
        stEv.id,
      ]),
    'NOT_ALLOWED',
  )
  await err(
    '改成別的團隊 → 被擋',
    () => owner1(`update events set tenant_id=$2 where id=$1`, [stEv.id, T2]),
    '',
  )
  await err(
    '改帶活動的教練成別團隊的人 → HOST_INVALID',
    () =>
      owner1(`update events set host_member_ids=$2::uuid[] where id=$1`, [
        stEv.id,
        arr([M.owner2]),
      ]),
    'HOST_INVALID',
  )
  await owner1(
    `update events set start_at = start_at + interval '1 hour', end_at = end_at + interval '1 hour' where id=$1`,
    [stEv.id],
  )
  ok(
    '沒有人報名時改時間：不記時間更改',
    (await q(`select time_changed_at from events where id=$1`, [stEv.id]))[0].time_changed_at ===
      null,
  )
  await owner1(`update events set fee=400 where id=$1`, [stEv.id])
  ok(
    '沒有人報名時可以改費用',
    Number((await q(`select fee from events where id=$1`, [stEv.id]))[0].fee) === 400,
  )
  {
    const r = await owner2(`update events set title='別人改' where id=$1 returning 1`, [stEv.id])
    ok('別的教練團隊改不到這場活動（0 列）', r.length === 0)
    const d = await owner2(`delete from events where id=$1 returning 1`, [stEv.id])
    ok('別的教練團隊刪不到這場活動（0 列）', d.length === 0)
  }
  // 有人報名後
  await signup(stEv.id, 3)
  await err(
    '有人報名後改費用 → EVENT_LOCKED_FIELD',
    () => owner1(`update events set fee=500 where id=$1`, [stEv.id]),
    'EVENT_LOCKED_FIELD',
  )
  await err(
    '有人報名後改付款方式 → EVENT_LOCKED_FIELD',
    () => owner1(`update events set payment_method='onsite' where id=$1`, [stEv.id]),
    'EVENT_LOCKED_FIELD',
  )
  await err(
    '有人報名後改幾天內不退費 → EVENT_LOCKED_FIELD',
    () => owner1(`update events set no_refund_days=5 where id=$1`, [stEv.id]),
    'EVENT_LOCKED_FIELD',
  )
  await err(
    '名額上限改到低於佔用（3）→ CAPACITY_BELOW_TAKEN',
    () => owner1(`update events set capacity=2, max_per_signup=2 where id=$1`, [stEv.id]),
    'CAPACITY_BELOW_TAKEN',
  )
  await owner1(`update events set capacity=3, max_per_signup=3 where id=$1`, [stEv.id])
  ok(
    '名額上限改成剛好等於佔用（3）成功',
    (await q(`select capacity from events where id=$1`, [stEv.id]))[0].capacity === 3,
  )
  await staff1(`update events set title='助教改名稱', capacity=10 where id=$1`, [stEv.id])
  ok(
    '有人報名後助教改名稱、名額成功',
    (await q(`select title from events where id=$1`, [stEv.id]))[0].title === '助教改名稱',
  )
  await owner1(
    `update events set start_at = start_at + interval '1 hour', end_at = end_at + interval '1 hour' where id=$1`,
    [stEv.id],
  )
  ok(
    '有人報名後改時間：自動記下時間更改',
    (await q(`select time_changed_at from events where id=$1`, [stEv.id]))[0].time_changed_at !==
      null,
  )
  await err(
    '刪除開放報名的活動 → EVENT_NOT_DELETABLE',
    () => owner1(`delete from events where id=$1`, [stEv.id]),
    'EVENT_NOT_DELETABLE',
  )
  {
    const [d] = await insEv(owner1, [M.owner1], { status: 'draft' })
    await owner1(
      `insert into event_questions (event_id, tenant_id, label, kind) values ($1,$2,'題目','short_text')`,
      [d.id, T1],
    )
    // 草稿但有報名（用後端身分直接寫入模擬）
    await q(
      `insert into event_signups (event_id, tenant_id, signup_no, name, phone, status, payment_method, amount) values ($1,$2,1,'甲','0911111111','registered','free',0)`,
      [d.id, T1],
    )
    await err(
      '刪除有報名的草稿 → EVENT_NOT_DELETABLE',
      () => owner1(`delete from events where id=$1`, [d.id]),
      'EVENT_NOT_DELETABLE',
    )
    await q(`delete from event_signups where event_id=$1`, [d.id])
    await owner1(`delete from events where id=$1`, [d.id])
    const [c] = await q(
      `select (select count(*) from events where id=$1)::int e, (select count(*) from event_questions where event_id=$1)::int qn`,
      [d.id],
    )
    ok('刪除沒有報名的草稿成功，題目一起刪掉', c.e === 0 && c.qn === 0, JSON.stringify(c))
  }

  // ---------- 4. 題目的防線 ----------
  {
    const e = await mkEv({ title: '題目測試' })
    await err(
      '題目的教練團隊與活動不同 → NOT_ALLOWED',
      () =>
        q(
          `insert into event_questions (event_id, tenant_id, label, kind) values ($1,$2,'x','short_text')`,
          [e.id, T2],
        ),
      'NOT_ALLOWED',
    )
    for (let i = 0; i < 30; i++)
      await q(
        `insert into event_questions (event_id, tenant_id, label, kind, is_active) values ($1,$2,$3,'short_text',$4)`,
        [e.id, T1, '題' + i, i % 2 === 0],
      )
    ok(
      '第 30 題（含停用）成功',
      (await q(`select count(*)::int n from event_questions where event_id=$1`, [e.id]))[0].n ===
        30,
    )
    await err(
      '第 31 題 → QUESTION_LIMIT',
      () =>
        owner1(
          `insert into event_questions (event_id, tenant_id, label, kind) values ($1,$2,'x','short_text')`,
          [e.id, T1],
        ),
      'QUESTION_LIMIT',
    )

    const e2 = await mkEv({ title: '題目測試2' })
    const [qa] = await owner1(
      `insert into event_questions (event_id, tenant_id, label, kind) values ($1,$2,'a','short_text') returning id`,
      [e2.id, T1],
    )
    const [qb] = await owner1(
      `insert into event_questions (event_id, tenant_id, label, kind) values ($1,$2,'b','short_text') returning id`,
      [e2.id, T1],
    )
    await owner1(`update event_questions set kind='paragraph' where id=$1`, [qa.id])
    ok(
      '沒有人報名時可以改題型',
      (await q(`select kind from event_questions where id=$1`, [qa.id]))[0].kind === 'paragraph',
    )
    await owner1(`delete from event_questions where id=$1`, [qb.id])
    ok(
      '沒有人報名時可以刪題目',
      (await q(`select count(*)::int n from event_questions where id=$1`, [qb.id]))[0].n === 0,
    )
    await err(
      '題目搬到別場活動 → NOT_ALLOWED',
      () => owner1(`update event_questions set event_id=$2 where id=$1`, [qa.id, stEv.id]),
      'NOT_ALLOWED',
    )
    const [qc] = await owner1(
      `insert into event_questions (event_id, tenant_id, label, kind, options) values ($1,$2,'飲食','single','["葷","素","蛋奶"]') returning id`,
      [e2.id, T1],
    )
    await owner1(`update event_questions set options='["葷","素"]' where id=$1`, [qc.id])
    ok(
      '沒有人報名時可以刪選項',
      JSON.stringify(
        (await q(`select options from event_questions where id=$1`, [qc.id]))[0].options,
      ) === '["葷","素"]',
    )
    await signup(e2.id)
    await err(
      '有人報名後刪選項 → QUESTION_LOCKED',
      () => owner1(`update event_questions set options='["葷","魚"]' where id=$1`, [qc.id]),
      'QUESTION_LOCKED',
    )
    await err(
      '有人報名後改選項文字 → QUESTION_LOCKED',
      () => staff1(`update event_questions set options='["葷食","素"]' where id=$1`, [qc.id]),
      'QUESTION_LOCKED',
    )
    await owner1(
      `update event_questions set options='["素","葷","魚"]', allow_other=true where id=$1`,
      [qc.id],
    )
    ok(
      '有人報名後加選項、換順序、開「其他」成功',
      JSON.stringify(
        (await q(`select options from event_questions where id=$1`, [qc.id]))[0].options,
      ) === '["素","葷","魚"]',
    )
    await owner1(`update event_questions set allow_other=false where id=$1`, [qc.id])
    ok(
      '有人報名後關「其他」不擋',
      (await q(`select allow_other from event_questions where id=$1`, [qc.id]))[0].allow_other ===
        false,
    )
    await err(
      '有人報名後改題型 → QUESTION_LOCKED',
      () => owner1(`update event_questions set kind='short_text' where id=$1`, [qa.id]),
      'QUESTION_LOCKED',
    )
    await err(
      '有人報名後刪題目 → QUESTION_LOCKED',
      () => owner1(`delete from event_questions where id=$1`, [qa.id]),
      'QUESTION_LOCKED',
    )
    await staff1(
      `update event_questions set is_active=false, label='改文字', is_required=true where id=$1`,
      [qa.id],
    )
    ok(
      '有人報名後停用、改文字、改必填成功',
      (await q(`select is_active, label from event_questions where id=$1`, [qa.id]))[0].label ===
        '改文字',
    )
    await owner1(
      `insert into event_questions (event_id, tenant_id, label, kind) values ($1,$2,'新題','short_text')`,
      [e2.id, T1],
    )
    ok(
      '有人報名後加新題目成功',
      (await q(`select count(*)::int n from event_questions where event_id=$1`, [e2.id]))[0].n ===
        3,
    )
    const r = await owner2(`update event_questions set label='別人' where id=$1 returning 1`, [
      qa.id,
    ])
    ok('別的教練團隊改不到題目（0 列）', r.length === 0)
  }

  // ---------- 5. 存取規則：沒登入、學員、別團隊、平台管理者 ----------
  for (const t of ['events', 'event_questions', 'event_signups', 'tenant_payment_settings']) {
    await err(`沒登入的人讀 ${t} → 權限錯誤`, () => anon(`select * from ${t}`), 'permission denied')
    const s = await student(`select * from ${t}`)
    ok(`學員帳號讀 ${t} → 0 列`, s.length === 0, String(s.length))
    const o2 = await owner2(`select * from ${t} where tenant_id=$1`, [T1])
    ok(`別的教練團隊讀 ${t}（T1）→ 0 列`, o2.length === 0)
    const pa = await padmin(`select * from ${t} where tenant_id=$1`, [T1])
    ok(`平台管理者可以讀 ${t}`, pa.length > 0)
  }
  await err(
    '沒登入的人新增活動 → 權限錯誤',
    () =>
      anon(
        `insert into events (tenant_id,title,start_at,end_at) values ($1,'x',now(),now()+interval '1 hour')`,
        [T1],
      ),
    'permission denied',
  )
  await err('學員新增活動 → 被擋', () => insEv(student, [M.owner1]), 'row-level security')
  await err(
    '教練直接寫報名 → 權限錯誤',
    () =>
      owner1(
        `insert into event_signups (event_id, tenant_id, signup_no, name, phone, status, payment_method, amount) values ($1,$2,99,'x','0911111111','registered','free',0)`,
        [stEv.id, T1],
      ),
    'permission denied',
  )
  await err(
    '教練直接改報名 → 權限錯誤',
    () => owner1(`update event_signups set name='x' where event_id=$1`, [stEv.id]),
    'permission denied',
  )
  await err(
    '學員直接呼叫 event_signup_get → 權限錯誤',
    () => student(`select public.event_signup_get('x')`),
    'permission denied',
  )
  await err(
    '沒登入的人直接呼叫 event_signup_create → 權限錯誤',
    () =>
      anon(`select public.event_signup_create($1,'x','0912345678',1,'{}',null,false)`, [stEv.id]),
    'permission denied',
  )
  await err(
    '教練直接呼叫 event_signup_report_transfer → 權限錯誤',
    () => owner1(`select public.event_signup_report_transfer('x','12345')`),
    'permission denied',
  )
  await err(
    '教練直接呼叫 event_seats_taken → 權限錯誤',
    () => owner1(`select public.event_seats_taken($1)`, [stEv.id]),
    'permission denied',
  )
  await err(
    '沒登入的人呼叫 event_signup_set_paid → 權限錯誤',
    () => anon(`select public.event_signup_set_paid($1,true)`, [stEv.id]),
    'permission denied',
  )
  await err(
    '教練呼叫 event_daily_cleanup → 權限錯誤',
    () => owner1(`select public.event_daily_cleanup()`),
    'permission denied',
  )
  await err(
    '教練呼叫內部函式 event_hold_deadline → 權限錯誤',
    () => owner1(`select public.event_hold_deadline(now(), 2)`),
    'permission denied',
  )

  // ---------- 6. 送出報名與結果頁 ----------
  const E1 = await mkEv({ title: '轉帳活動', capacity: 4, max: 3, fee: 500, pm: 'transfer' })
  const [eq1] = await q(
    `insert into event_questions (event_id, tenant_id, label, kind, options, display_order) values ($1,$2,'飲食','single','["葷","素"]',1) returning id`,
    [E1.id, T1],
  )
  await q(
    `insert into event_questions (event_id, tenant_id, label, kind, is_active, display_order) values ($1,$2,'停用題','short_text',false,2)`,
    [E1.id, T1],
  )
  const tA = await signup(E1.id, 2, false, '0912-000-001', '  陳大文 ')
  {
    const g = await get(tA)
    ok(
      '轉帳報名 → 待付款，期限約 24 小時後',
      g.signup.status === 'awaiting_transfer' &&
        Math.abs(ms(g.signup.hold_expires_at) - Date.now() - 24 * 3600e3) < 60e3,
      JSON.stringify(g.signup),
    )
    ok(
      '報名編號 = 英文字＋01',
      g.signup.signup_code === E1.signup_prefix + '01',
      g.signup.signup_code,
    )
    ok('金額＝每人費用 × 人數（1000）', Number(g.signup.amount) === 1000)
    ok(
      '結果頁帶收款帳號',
      g.bank && g.bank.bank_code === '004' && g.bank_missing === false,
      JSON.stringify(g.bank),
    )
    ok(
      '結果頁不含 access_token、source_hash',
      !JSON.stringify(g).includes('access_token') && !JSON.stringify(g).includes('source_hash'),
    )
    ok(
      '題目含停用的、依順序',
      g.questions.length === 2 &&
        g.questions[0].id === eq1.id &&
        g.questions[1].is_active === false,
    )
    ok('waitlist_position 非候補為 null', g.signup.waitlist_position === null)
    ok(
      '活動資料齊全',
      g.event.title === '轉帳活動' &&
        g.event.tenant_id === T1 &&
        g.event.payment_method === 'transfer' &&
        'refund_note' in g.event,
    )
  }
  {
    const near = await mkEv({ title: '快開始', startHours: 2, pm: 'transfer', fee: 100 })
    const t = await signup(near.id)
    const r = await row(t)
    ok('活動 2 小時後開始：保留期限＝開始時間', ms(r.hold_expires_at) === ms(near.start_at))
  }
  const tW1 = await signup(E1.id, 3, true) // 2+3 > 4 → 候補
  const tW2 = await signup(E1.id, 1, true) // 已有人候補 → 候補
  {
    const g1 = await get(tW1)
    const g2 = await get(tW2)
    ok(
      '候補第 1、2 順位',
      g1.signup.status === 'waitlisted' &&
        g1.signup.waitlist_position === 1 &&
        g2.signup.waitlist_position === 2,
      `${g1.signup.waitlist_position} ${g2.signup.waitlist_position}`,
    )
    ok('候補拿不到收款帳號', g1.bank === null && g1.bank_missing === false)
  }
  await err('找不到報名連結 → SIGNUP_NOT_FOUND', () => get('nope'), 'SIGNUP_NOT_FOUND', 'P0002')
  await err(
    '報名連結錯一個字元 → SIGNUP_NOT_FOUND',
    () => get(tA.slice(0, -1) + (tA.endsWith('0') ? '1' : '0')),
    'SIGNUP_NOT_FOUND',
  )
  {
    const on = await mkEv({ title: '現場付款', fee: 200, pm: 'onsite' })
    const t = await signup(on.id, 2)
    const g = await get(t)
    ok(
      '現場付款 → 已報名、沒有收款帳號',
      g.signup.status === 'registered' && g.bank === null && g.bank_missing === false,
    )
    const e2 = await mkEv({
      tenant: T2,
      hosts: [M.owner2],
      title: 'T2轉帳',
      fee: 100,
      pm: 'transfer',
    })
    const t2 = await signup(e2.id)
    const g2 = await get(t2)
    ok(
      '轉帳但教練團隊沒有收款帳號 → bank null、bank_missing true',
      g2.bank === null && g2.bank_missing === true,
    )
    const tc = await signup(e2.id)
    await cancelSelf(tc)
    const gc = await get(tc)
    ok('已取消的拿不到收款帳號、bank_missing false', gc.bank === null && gc.bank_missing === false)
  }
  {
    const t = await signup(E1.id, 1, true)
    // 先讓一筆待付款過期，再打開連結
    const e = await mkEv({ title: '過期測試', fee: 100, pm: 'transfer' })
    const tx = await signup(e.id)
    await expire(tx)
    const before = await row(tx)
    const g = await get(tx)
    const after = await row(tx)
    ok(
      '打開連結：期限已過的待付款改成逾期釋出',
      before.status === 'awaiting_transfer' &&
        g.signup.status === 'expired' &&
        after.status === 'expired',
    )
    ok('逾期的轉帳報名仍帶收款帳號（不是候補、不是已取消）', g.bank !== null)
    await cancelSelf(t)
  }

  // ---------- 第二版（2026-12-02）新增的案例 ----------
  {
    // 收款帳號只在「待付款、逾期釋出」回傳
    const e = await mkEv({ title: '帳號顯示', capacity: 5, max: 2, fee: 100, pm: 'transfer' })
    const t = await signup(e.id)
    ok('v2 待付款帶收款帳號', (await get(t)).bank !== null)
    await report(t, '11111')
    const g1 = await get(t)
    ok(
      'v2 已填末 5 碼不再回傳收款帳號',
      g1.signup.status === 'transfer_reported' && g1.bank === null && g1.bank_missing === false,
      JSON.stringify([g1.signup.status, g1.bank, g1.bank_missing]),
    )
    await setPaid(owner1, await sid(t), true)
    const g2 = await get(t)
    ok(
      'v2 已收款不再回傳收款帳號',
      g2.signup.status === 'paid' && g2.bank === null && g2.bank_missing === false,
    )

    // 退款日期、誰取消的
    const c = await act(staff1, await sid(t), 'cancel', '本人來電取消')
    const rc = await row(t)
    ok(
      'v2 教練取消記下是哪一位',
      c.status === 'cancelled' &&
        rc.cancelled_by === 'tenant' &&
        rc.cancelled_by_user_id === U.staff1,
      JSON.stringify([rc.cancelled_by, rc.cancelled_by_user_id]),
    )
    ok('v2 待處理退款時 refund_marked_at 是空的', (await get(t)).signup.refund_marked_at === null)
    await act(owner1, await sid(t), 'refund_refunded')
    const g3 = await get(t)
    ok(
      'v2 結果頁拿得到退款登記時間',
      g3.signup.refund_state === 'refunded' && typeof g3.signup.refund_marked_at === 'string',
    )
    ok(
      'v2 結果頁不含操作者的 id',
      !JSON.stringify(g3).includes(U.staff1!) && !JSON.stringify(g3).includes(U.owner1!),
    )

    // 報名者自己取消：沒有操作者
    const t2 = await signup(e.id)
    await cancelSelf(t2)
    const r2 = await row(t2)
    ok('v2 自己取消沒有操作者', r2.cancelled_by === 'self' && r2.cancelled_by_user_id === null)
  }
  {
    // 誰轉成正式報名的
    const e = await mkEv({ title: '轉正紀錄', capacity: 1, max: 1, fee: 0, pm: 'free' })
    await signup(e.id)
    const tw = await signup(e.id, 1, true)
    ok('v2 候補還沒轉正時 promoted_by 是空的', (await row(tw)).promoted_by === null)
    await act(staff1, await sid(tw), 'promote', null, true)
    const r = await row(tw)
    ok(
      'v2 轉成正式報名記下是哪一位',
      r.status === 'registered' && r.promoted_by === U.staff1 && r.promoted_at !== null,
    )
  }
  {
    // 逾期的報名按已收款：會超過名額要先問
    const e = await mkEv({ title: '逾期收款', capacity: 1, max: 1, fee: 100, pm: 'transfer' })
    const ta = await signup(e.id)
    await expire(ta)
    const tb = await signup(e.id) // 名額被別人報走（同時把 ta 改成逾期釋出）
    ok(
      'v2 前置：第一筆已逾期釋出、名額已滿',
      (await row(ta)).status === 'expired' && (await row(tb)).status === 'awaiting_transfer',
    )
    const ida = await sid(ta)
    await err(
      'v2 逾期的按已收款會超額 → OVER_CAPACITY（不帶 force）',
      () => setPaid(owner1, ida, true),
      'OVER_CAPACITY',
    )
    ok('v2 被擋之後狀態不變', (await row(ta)).status === 'expired')
    const r = await setPaid(owner1, ida, true, true)
    ok('v2 帶 force 就可以', r.status === 'paid' && (await row(ta)).status === 'paid')

    // 待付款但期限已過、資料庫還沒改狀態的那一種，也要先問
    const e2 = await mkEv({ title: '逾期收款2', capacity: 2, max: 2, fee: 100, pm: 'transfer' })
    const tc = await signup(e2.id, 2)
    await expire(tc)
    const td = await signup(e2.id, 2)
    // signup 會順手把 tc 改成 expired；把它改回「待付款但期限已過」來測這個分支
    await q(`update event_signups set status='awaiting_transfer' where access_token=$1`, [tc])
    ok(
      'v2 前置：待付款但期限已過',
      (await row(tc)).status === 'awaiting_transfer' &&
        (await row(td)).status === 'awaiting_transfer',
    )
    await err(
      'v2 待付款但期限已過、會超額 → OVER_CAPACITY',
      async () => setPaid(owner1, await sid(tc), true),
      'OVER_CAPACITY',
    )

    // 還有名額時不用問
    const e3 = await mkEv({ title: '逾期收款3', capacity: 3, max: 1, fee: 100, pm: 'transfer' })
    const te = await signup(e3.id)
    await expire(te)
    await q(`select public.event_daily_cleanup()`)
    ok(
      'v2 逾期但還有名額：按已收款不用 force',
      (await setPaid(owner1, await sid(te), true)).status === 'paid',
    )

    // 期限內的待付款（本來就佔名額）不受影響
    const e4 = await mkEv({ title: '逾期收款4', capacity: 1, max: 1, fee: 100, pm: 'transfer' })
    const tf = await signup(e4.id)
    ok(
      'v2 期限內的待付款按已收款不用 force',
      (await setPaid(owner1, await sid(tf), true)).status === 'paid',
    )
  }

  // ---------- 6b. 送出報名的頻率限制（2026-12-07 放寬：10 分鐘 30 筆、一天 120 筆；系統檢視 E3） ----------
  {
    const signupFrom = async (ev: string, src: string | null) =>
      (
        await svc(`select public.event_signup_create($1,'同一場地',$2,1,'{}'::jsonb,$3,false) t`, [
          ev,
          nextPhone(),
          src,
        ])
      )[0].t as string
    const fromSrc = async (ev: string, src: string) =>
      (
        await q(`select count(*)::int n from event_signups where event_id=$1 and source_hash=$2`, [
          ev,
          src,
        ])
      )[0].n as number
    const rl = await mkEv({ title: '頻率限制', capacity: 500, max: 1 })
    const toks: string[] = []
    for (let i = 0; i < 30; i++) toks.push(await signupFrom(rl.id, 'wifi-1'))
    ok(
      '同一來源 10 分鐘內第 1～30 筆都成功',
      toks.every((t) => typeof t === 'string' && t.length === 32),
    )
    await err(
      '同一來源第 31 筆 → TOO_MANY_ATTEMPTS',
      () => signupFrom(rl.id, 'wifi-1'),
      'TOO_MANY_ATTEMPTS',
    )
    ok('被擋的那筆沒有寫入', (await fromSrc(rl.id, 'wifi-1')) === 30)
    ok('不同來源不互相影響', typeof (await signupFrom(rl.id, 'wifi-2')) === 'string')
    const noSrc: string[] = []
    for (let i = 0; i < 31; i++) noSrc.push(await signupFrom(rl.id, null))
    ok(
      '沒有來源（拿不到連線位址）不限制：連續 31 筆都成功',
      noSrc.every((t) => typeof t === 'string'),
    )

    // 一天 120 筆：把前面的紀錄推到 10 分鐘以前，再補到 120 筆，第 121 筆擋下
    const age = () =>
      q(
        `update event_signups set created_at = created_at - interval '11 minutes' where event_id=$1 and source_hash='wifi-1'`,
        [rl.id],
      )
    await age()
    ok('10 分鐘後恢復：第 31 筆成功', typeof (await signupFrom(rl.id, 'wifi-1')) === 'string')
    for (let i = 0; i < 29; i++) await signupFrom(rl.id, 'wifi-1')
    await age()
    for (let i = 0; i < 30; i++) await signupFrom(rl.id, 'wifi-1')
    await age()
    for (let i = 0; i < 29; i++) await signupFrom(rl.id, 'wifi-1')
    ok(
      '一天內第 120 筆成功',
      (await fromSrc(rl.id, 'wifi-1')) === 119 &&
        typeof (await signupFrom(rl.id, 'wifi-1')) === 'string',
    )
    await err(
      '同一來源一天內第 121 筆 → TOO_MANY_ATTEMPTS',
      () => signupFrom(rl.id, 'wifi-1'),
      'TOO_MANY_ATTEMPTS',
    )
    await q(
      `update event_signups set created_at = created_at - interval '1 day' where event_id=$1 and source_hash='wifi-1'`,
      [rl.id],
    )
    ok('一天後恢復', typeof (await signupFrom(rl.id, 'wifi-1')) === 'string')
  }

  // ---------- 7. 查詢我的報名 ----------
  const find = async (ev: string, phone: string, name: string, src: string | null = null) =>
    (await svc(`select public.event_signup_find($1,$2,$3,$4) t`, [ev, phone, name, src]))[0].t
  const lookups = async (ev: string, src: string) =>
    (
      await q(
        `select count(*)::int n from event_lookup_attempts where event_id=$1 and source_hash=$2`,
        [ev, src],
      )
    )[0].n
  {
    ok('手機含空白、姓名相符 → 找到', (await find(E1.id, '0912 000 001', '陳大文')) === tA)
    ok('手機對、姓名錯 → null', (await find(E1.id, '0912000001', '陳小文')) === null)
    ok('手機錯、姓名對 → null', (await find(E1.id, '0912000009', '陳大文')) === null)
    ok('別場活動 → null', (await find(stEv.id, '0912000001', '陳大文')) === null)
    ok(
      '活動不存在 → null、不寫紀錄',
      (await find('00000000-0000-0000-0000-000000000009', '0912000001', '陳大文', 'h-x')) ===
        null &&
        (await q(`select count(*)::int n from event_lookup_attempts where source_hash='h-x'`))[0]
          .n === 0,
    )
    const e = await mkEv({ title: '查詢' })
    const old1 = await signup(e.id, 1, false, '0933000001', '林一')
    await cancelSelf(old1)
    const old2 = await signup(e.id, 1, false, '0933000001', '林一')
    await cancelSelf(old2)
    ok('只有已取消的 → 回最新的一筆', (await find(e.id, '0933000001', '林一')) === old2)
    const live = await signup(e.id, 1, false, '0933000001', '林一')
    ok('有有效的 → 回有效的那一筆', (await find(e.id, '0933000001', '林一')) === live)

    // 次數限制：10 分鐘 30 次（2026-12-07 從 5 放寬，系統檢視 E3）
    const r: unknown[] = []
    for (let i = 0; i < 29; i++) r.push(await find(e.id, '0933000001', '林一', 'src-a'))
    r.push(await find(e.id, '0999999999', '查不到', 'src-a')) // 第 30 次：查不到也計數
    ok(
      '同一來源第 1～30 次可查（第 30 次查不到回 null）',
      r.slice(0, 29).every((t) => t === live) && r[29] === null,
    )
    ok('查不到也計數：紀錄 30 筆', (await lookups(e.id, 'src-a')) === 30)
    await err(
      '同一來源第 31 次 → TOO_MANY_ATTEMPTS',
      () => find(e.id, '0933000001', '林一', 'src-a'),
      'TOO_MANY_ATTEMPTS',
    )
    ok('被擋的那次不寫紀錄', (await lookups(e.id, 'src-a')) === 30)
    ok('不同來源不互相影響', (await find(e.id, '0933000001', '林一', 'src-b')) === live)
    const e2 = await mkEv({ title: '查詢2' })
    ok(
      '同一來源、別場活動不互相影響',
      (await find(e2.id, '0933000001', '林一', 'src-a')) === null &&
        (await lookups(e2.id, 'src-a')) === 1,
    )
    await q(
      `update event_lookup_attempts set created_at = now() - interval '11 minutes' where event_id=$1 and source_hash='src-a'`,
      [e.id],
    )
    ok('10 分鐘後恢復', (await find(e.id, '0933000001', '林一', 'src-a')) === live)
    ok(
      '沒帶來源時不計數',
      (await find(e.id, '0933000001', '林一')) === live &&
        (await q(`select count(*)::int n from event_lookup_attempts where event_id=$1`, [e.id]))[0]
          .n === 32,
    )
    await err(
      '教練不能直接讀查詢紀錄',
      () => owner1(`select * from event_lookup_attempts`),
      'permission denied',
    )
    await err(
      '後端以外直接呼叫 find → 權限錯誤',
      () => owner1(`select public.event_signup_find($1,'x','y','z')`, [e.id]),
      'permission denied',
    )
  }

  // ---------- 8. 填末 5 碼 ----------
  for (const bad of ['1234', '123456', '12a45', '１２３４５', ' 12345', null])
    await err(`末 5 碼「${bad}」→ LAST5_INVALID`, () => report(tA, bad), 'LAST5_INVALID')
  await err('末 5 碼：找不到 → SIGNUP_NOT_FOUND', () => report('nope', '12345'), 'SIGNUP_NOT_FOUND')
  await err('末 5 碼：候補 → NOT_ALLOWED', () => report(tW1, '12345'), 'NOT_ALLOWED')
  {
    const on = await mkEv({ title: '現場2', fee: 200, pm: 'onsite' })
    const t = await signup(on.id)
    await err('末 5 碼：現場付款 → NOT_ALLOWED', () => report(t, '12345'), 'NOT_ALLOWED')
  }
  {
    const r1 = await report(tA, '11111')
    ok(
      '期限內填 → 待核對、第一次填',
      r1.status === 'transfer_reported' &&
        r1.first_report === true &&
        r1.signup_code === E1.signup_prefix + '01' &&
        r1.name === '陳大文' &&
        r1.event_title === '轉帳活動',
      JSON.stringify(r1),
    )
    const r2 = await report(tA, '22222')
    ok(
      '待核對再填 → 修改、不是第一次',
      r2.first_report === false && (await row(tA)).transfer_last5 === '22222',
    )
  }
  {
    const e = await mkEv({ title: '過期補填', capacity: 3, max: 3, fee: 100, pm: 'transfer' })
    const ta = await signup(e.id, 2)
    await expire(ta)
    const r = await report(ta, '33333')
    ok(
      '待付款期限已過、還有名額 → 待核對',
      r.status === 'transfer_reported' && (await taken(e.id)) === 2,
    )
    const tb = await signup(e.id, 1)
    await expire(tb)
    await setStatus(tb, 'expired')
    const rb = await report(tb, '44444')
    ok(
      '逾期釋出、還有名額 → 待核對（重新佔用）',
      rb.status === 'transfer_reported' && rb.first_report === true && (await taken(e.id)) === 3,
    )
    const tc = await signup(e.id, 1, true) // 額滿 → 候補
    await q(
      `update event_signups set hold_expires_at = now() - interval '1 minute', status='expired' where access_token=$1`,
      [tc],
    )
    await err(
      '逾期釋出、名額不夠 → HOLD_EXPIRED_FULL',
      () => report(tc, '55555'),
      'HOLD_EXPIRED_FULL',
    )
    ok(
      '名額不夠時狀態不變（仍是逾期釋出、沒有末 5 碼）',
      (await row(tc)).status === 'expired' && (await row(tc)).transfer_last5 === null,
    )
    await q(`update event_signups set status='awaiting_transfer' where access_token=$1`, [tc])
    await err(
      '待付款期限已過、名額不夠 → HOLD_EXPIRED_FULL',
      () => report(tc, '55555'),
      'HOLD_EXPIRED_FULL',
    )
    ok(
      '待付款期限已過、名額不夠：資料仍是待付款（例外回滾）',
      (await row(tc)).status === 'awaiting_transfer',
    )
  }
  {
    const e = await mkEv({ title: '同電話', fee: 100, pm: 'transfer' })
    const t1 = await signup(e.id, 1, false, '0944000001')
    await expire(t1)
    await setStatus(t1, 'expired')
    await signup(e.id, 1, false, '0944000001') // 同一支電話逾期後再報
    await err(
      '逾期釋出補填，但同電話已有新報名 → PHONE_ALREADY_SIGNED',
      () => report(t1, '12345'),
      'PHONE_ALREADY_SIGNED',
    )
  }

  // ---------- 9. 自己取消 ----------
  await err('自己取消：找不到 → SIGNUP_NOT_FOUND', () => cancelSelf('nope'), 'SIGNUP_NOT_FOUND')
  await err('自己取消：待核對 → CANCEL_NEEDS_COACH', () => cancelSelf(tA), 'CANCEL_NEEDS_COACH')
  {
    const e = await mkEv({ title: '自己取消', capacity: 5, max: 5, fee: 100, pm: 'transfer' })
    const ta = await signup(e.id, 2) // 待付款（期限內）
    const tb = await signup(e.id, 3) // 待付款，佔滿
    const tw1 = await signup(e.id, 1, true)
    await signup(e.id, 1, true)
    const r1 = await cancelSelf(ta)
    ok(
      '取消期限內的待付款 2 人 → freed 2、候補 2',
      r1.freed_seats === 2 && r1.waitlist_count === 2 && r1.status === 'cancelled',
      JSON.stringify(r1),
    )
    const ra = await row(ta)
    ok(
      '取消後 cancelled_by self、沒有退款紀錄',
      ra.cancelled_by === 'self' && ra.refund_state === null && ra.cancelled_at !== null,
    )
    const r2 = await cancelSelf(tw1)
    ok(
      '取消候補 → freed 0、候補剩 1',
      r2.freed_seats === 0 && r2.waitlist_count === 1,
      JSON.stringify(r2),
    )
    await expire(tb)
    const r3 = await cancelSelf(tb)
    ok('取消期限已過的待付款 → freed 0', r3.freed_seats === 0, JSON.stringify(r3))
    const r4 = await cancelSelf(ta)
    ok('重複取消不報錯、freed 0', r4.status === 'cancelled' && r4.freed_seats === 0)
    const tx = await signup(e.id, 1, true)
    await setStatus(tx, 'expired')
    await q(
      `update event_signups set hold_expires_at=now()-interval '1 hour' where access_token=$1`,
      [tx],
    )
    const r5 = await cancelSelf(tx)
    ok('取消逾期釋出 → freed 0', r5.freed_seats === 0)
    const on = await mkEv({ title: '現場取消', fee: 100, pm: 'onsite' })
    const to = await signup(on.id, 3)
    const r6 = await cancelSelf(to)
    ok(
      '取消現場付款・未收 3 人 → freed 3',
      r6.freed_seats === 3 && r6.event_id === on.id && r6.tenant_id === T1,
    )
    const fr = await mkEv({ title: '免費取消' })
    const tf = await signup(fr.id, 2)
    ok('取消免費報名 → freed 2', (await cancelSelf(tf)).freed_seats === 2)
  }

  // ---------- 10. 教練：打開名單時改逾期 ----------
  {
    const e = await mkEv({ title: '名單', fee: 100, pm: 'transfer' })
    const t1 = await signup(e.id)
    const t2 = await signup(e.id)
    await signup(e.id)
    await expire(t1)
    await expire(t2)
    await err(
      '名單 refresh：別的教練團隊 → NOT_ALLOWED',
      () => owner2(`select public.event_signups_refresh($1)`, [e.id]),
      'NOT_ALLOWED',
      '42501',
    )
    await err(
      '名單 refresh：學員 → NOT_ALLOWED',
      () => student(`select public.event_signups_refresh($1)`, [e.id]),
      'NOT_ALLOWED',
      '42501',
    )
    await err(
      '名單 refresh：平台管理者不可代操作 → NOT_ALLOWED',
      () => padmin(`select public.event_signups_refresh($1)`, [e.id]),
      'NOT_ALLOWED',
      '42501',
    )
    await err(
      '名單 refresh：找不到活動 → EVENT_NOT_FOUND',
      () => owner1(`select public.event_signups_refresh(gen_random_uuid())`),
      'EVENT_NOT_FOUND',
    )
    const [r] = await staff1(`select public.event_signups_refresh($1) n`, [e.id])
    ok('名單 refresh：助教 → 改了 2 筆', r.n === 2)
    const [r2] = await owner1(`select public.event_signups_refresh($1) n`, [e.id])
    ok('名單 refresh：再跑 → 0 筆', r2.n === 0)
  }

  // ---------- 11. 已收款／取消已收款 ----------
  {
    const e = await mkEv({ title: '收款', capacity: 20, max: 5, fee: 100, pm: 'transfer' })
    const tr = await signup(e.id, 2)
    await report(tr, '12345')
    const id = await sid(tr)
    await err(
      '已收款：別的教練團隊 → NOT_ALLOWED',
      () => setPaid(owner2, id, true),
      'NOT_ALLOWED',
      '42501',
    )
    await err(
      '已收款：平台管理者 → NOT_ALLOWED',
      () => setPaid(padmin, id, true),
      'NOT_ALLOWED',
      '42501',
    )
    await err(
      '已收款：找不到 → SIGNUP_NOT_FOUND',
      () => owner1(`select public.event_signup_set_paid(gen_random_uuid(), true)`),
      'SIGNUP_NOT_FOUND',
    )
    await err('已收款：p_paid 空 → NOT_ALLOWED', () => setPaid(owner1, id, null), 'NOT_ALLOWED')
    await err(
      '取消已收款：還不是已收款 → NOT_ALLOWED',
      () => setPaid(owner1, id, false),
      'NOT_ALLOWED',
    )
    ok('待核對 → 已收款（助教）', (await setPaid(staff1, id, true)).status === 'paid')
    const p = await row(tr)
    ok(
      '已收款記下前狀態、時間、誰',
      p.status_before_paid === 'transfer_reported' && p.paid_at !== null && p.paid_by === U.staff1,
    )
    await err('已收款再按已收款 → NOT_ALLOWED', () => setPaid(owner1, id, true), 'NOT_ALLOWED')
    await err('已收款後填末 5 碼 → ALREADY_PAID', () => report(tr, '99999'), 'ALREADY_PAID')
    await err('已收款後自己取消 → CANCEL_NEEDS_COACH', () => cancelSelf(tr), 'CANCEL_NEEDS_COACH')
    ok('取消已收款 → 回到待核對', (await setPaid(owner1, id, false)).status === 'transfer_reported')
    const b = await row(tr)
    ok(
      '取消已收款後清掉收款欄位、末 5 碼還在',
      b.paid_at === null &&
        b.paid_by === null &&
        b.status_before_paid === null &&
        b.transfer_last5 === '12345',
    )

    const ta = await signup(e.id, 1)
    await expire(ta)
    const ida = await sid(ta)
    ok('待付款（期限已過）→ 已收款', (await setPaid(owner1, ida, true)).status === 'paid')
    ok('取消已收款 → 待付款', (await setPaid(owner1, ida, false)).status === 'awaiting_transfer')
    const ra = await row(ta)
    ok(
      '取消已收款後保留期限重算（約 24 小時後）',
      Math.abs(ms(ra.hold_expires_at) - Date.now() - 24 * 3600e3) < 60e3,
    )

    const tx = await signup(e.id, 1)
    await expire(tx)
    await setStatus(tx, 'expired')
    const idx = await sid(tx)
    ok('逾期釋出 → 已收款', (await setPaid(owner1, idx, true)).status === 'paid')
    ok('已收款佔名額', (await taken(e.id)) >= 3)
    ok(
      '取消已收款（原本逾期）→ 待付款',
      (await setPaid(owner1, idx, false)).status === 'awaiting_transfer',
    )
    ok('期限重算', ms((await row(tx)).hold_expires_at) > Date.now())

    const tw2 = await signup(e.id, 1)
    await q(
      `update event_signups set status='waitlisted', hold_expires_at=null where access_token=$1`,
      [tw2],
    )
    await err(
      '候補按已收款 → NOT_ALLOWED',
      async () => setPaid(owner1, await sid(tw2), true),
      'NOT_ALLOWED',
    )
    const tcx = await signup(e.id, 1, true)
    await cancelSelf(tcx)
    await err(
      '已取消按已收款 → NOT_ALLOWED',
      async () => setPaid(owner1, await sid(tcx), true),
      'NOT_ALLOWED',
    )

    const on = await mkEv({ title: '現場收款', fee: 100, pm: 'onsite' })
    const to = await signup(on.id)
    const ido = await sid(to)
    ok('現場付款・未收 → 已收款', (await setPaid(owner1, ido, true)).status === 'paid')
    ok('取消已收款 → 回到已報名', (await setPaid(owner1, ido, false)).status === 'registered')
    const fr = await mkEv({ title: '免費收款' })
    const tf = await signup(fr.id)
    await err(
      '免費的已報名按已收款 → NOT_ALLOWED',
      async () => setPaid(owner1, await sid(tf), true),
      'NOT_ALLOWED',
    )

    const e3 = await mkEv({ title: '收款同電話', fee: 100, pm: 'transfer' })
    const ty = await signup(e3.id, 1, false, '0955000001')
    await expire(ty)
    await setStatus(ty, 'expired')
    await signup(e3.id, 1, false, '0955000001')
    await err(
      '逾期釋出按已收款、同電話已有新報名 → PHONE_ALREADY_SIGNED',
      async () => setPaid(owner1, await sid(ty), true),
      'PHONE_ALREADY_SIGNED',
    )
  }

  // ---------- 12. 教練的其他動作 ----------
  {
    const e = await mkEv({ title: '教練動作', capacity: 4, max: 4, fee: 100, pm: 'transfer' })
    const tr = await signup(e.id, 2)
    await report(tr, '12345')
    const idr = await sid(tr)
    await err(
      '動作：別的教練團隊 → NOT_ALLOWED',
      () => act(owner2, idr, 'request_refill'),
      'NOT_ALLOWED',
      '42501',
    )
    await err(
      '動作：學員 → NOT_ALLOWED',
      () => act(student, idr, 'request_refill'),
      'NOT_ALLOWED',
      '42501',
    )
    await err(
      '動作：平台管理者 → NOT_ALLOWED',
      () => act(padmin, idr, 'request_refill'),
      'NOT_ALLOWED',
      '42501',
    )
    await err(
      '動作：找不到 → SIGNUP_NOT_FOUND',
      () =>
        owner1(`select public.event_signup_tenant_action(gen_random_uuid(),'cancel','x',false)`),
      'SIGNUP_NOT_FOUND',
    )
    await err('動作：不認得 → NOT_ALLOWED', () => act(owner1, idr, 'explode'), 'NOT_ALLOWED')
    await err('動作：空的 → NOT_ALLOWED', () => act(owner1, idr, null), 'NOT_ALLOWED')
    const rr = await act(staff1, idr, 'request_refill')
    const r = await row(tr)
    ok(
      '請他重填（助教）→ 待付款、末 5 碼清空、期限重算',
      rr.status === 'awaiting_transfer' &&
        r.transfer_last5 === null &&
        r.transfer_reported_at === null &&
        Math.abs(ms(r.hold_expires_at) - Date.now() - 24 * 3600e3) < 60e3,
      JSON.stringify(rr),
    )
    await err(
      '請他重填：待付款 → NOT_ALLOWED',
      () => act(owner1, idr, 'request_refill'),
      'NOT_ALLOWED',
    )
    ok('重填後再填末 5 碼 → 又是第一次填', (await report(tr, '67890')).first_report === true)

    // 候補轉正
    const tb = await signup(e.id, 2) // 佔滿 4
    const tw1 = await signup(e.id, 1, true)
    const tw2 = await signup(e.id, 1, true)
    const idw1 = await sid(tw1)
    await err(
      '轉正：名額不夠、沒帶 force → OVER_CAPACITY',
      () => act(owner1, idw1, 'promote'),
      'OVER_CAPACITY',
    )
    ok('OVER_CAPACITY 時狀態不變', (await row(tw1)).status === 'waitlisted')
    const pr = await act(owner1, idw1, 'promote', null, true)
    const rw = await row(tw1)
    ok(
      '轉正帶 force → 待付款、promoted_at、期限從現在算',
      pr.status === 'awaiting_transfer' && rw.promoted_at !== null && rw.hold_expires_at !== null,
    )
    ok('超過名額上限（5 > 4）', (await taken(e.id)) === 5)
    await err(
      '轉正：不是候補 → NOT_ALLOWED',
      () => act(owner1, idw1, 'promote', null, true),
      'NOT_ALLOWED',
    )
    // 取消一筆空出名額後可不帶 force 轉正，且可跳過順位
    const cr = await act(owner1, await sid(tb), 'cancel', '  臨時有事  ')
    ok(
      '教練取消待付款 2 人 → freed 2、候補剩 1、沒有退款紀錄、原因去頭尾空白',
      cr.freed_seats === 2 &&
        cr.waitlist_count === 1 &&
        cr.refund_state === null &&
        (await row(tb)).cancel_reason === '臨時有事' &&
        (await row(tb)).cancelled_by === 'tenant',
      JSON.stringify(cr),
    )
    const pr2 = await act(owner1, await sid(tw2), 'promote')
    ok('名額夠時轉正不用 force', pr2.status === 'awaiting_transfer')

    const on = await mkEv({ title: '現場轉正', capacity: 1, max: 1, fee: 100, pm: 'onsite' })
    await signup(on.id)
    const tow = await signup(on.id, 1, true)
    const po = await act(owner1, await sid(tow), 'promote', null, true)
    ok(
      '現場付款的候補轉正 → 已報名、沒有期限',
      po.status === 'registered' && (await row(tow)).hold_expires_at === null,
    )

    // 恢復報名
    const e2 = await mkEv({ title: '恢復', capacity: 3, max: 3, fee: 100, pm: 'transfer' })
    const tx = await signup(e2.id, 2)
    await expire(tx)
    await setStatus(tx, 'expired')
    const ix = await sid(tx)
    const rs = await act(owner1, ix, 'restore')
    ok(
      '恢復逾期釋出 → 待付款、期限重算',
      rs.status === 'awaiting_transfer' && ms((await row(tx)).hold_expires_at) > Date.now(),
    )
    await err('恢復：期限內的待付款 → NOT_ALLOWED', () => act(owner1, ix, 'restore'), 'NOT_ALLOWED')
    await expire(tx)
    const rs2 = await act(owner1, ix, 'restore')
    ok(
      '恢復：待付款但期限已過 → 待付款',
      rs2.status === 'awaiting_transfer' && ms((await row(tx)).hold_expires_at) > Date.now(),
    )
    await expire(tx)
    await signup(e2.id, 2) // 期限已過的 tx 不佔名額，這一筆 2 人進來；再恢復 tx（2 人）會變 4 > 3
    await err(
      '恢復：名額不夠、沒帶 force → OVER_CAPACITY',
      () => act(owner1, ix, 'restore'),
      'OVER_CAPACITY',
    )
    ok(
      '恢復：帶 force → 成功',
      (await act(owner1, ix, 'restore', null, true)).status === 'awaiting_transfer',
    )
    const onr = await mkEv({ title: '現場恢復', fee: 100, pm: 'onsite' })
    const tor = await signup(onr.id)
    await err(
      '恢復：付款方式不是轉帳 → NOT_ALLOWED',
      async () => act(owner1, await sid(tor), 'restore', null, true),
      'NOT_ALLOWED',
    )
    const e3 = await mkEv({ title: '恢復同電話', fee: 100, pm: 'transfer' })
    const tp = await signup(e3.id, 1, false, '0966000001')
    await expire(tp)
    await setStatus(tp, 'expired')
    await signup(e3.id, 1, false, '0966000001')
    await err(
      '恢復：同電話已有新報名 → PHONE_ALREADY_SIGNED',
      async () => act(owner1, await sid(tp), 'restore', null, true),
      'PHONE_ALREADY_SIGNED',
    )

    // 取消與退款
    const e4 = await mkEv({ title: '退款', capacity: 20, max: 5, fee: 100, pm: 'transfer' })
    const tpaid = await signup(e4.id, 3)
    const ipaid = await sid(tpaid)
    await setPaid(owner1, ipaid, true)
    await err(
      '取消：沒填原因 → REASON_REQUIRED',
      () => act(owner1, ipaid, 'cancel', null),
      'REASON_REQUIRED',
    )
    await err(
      '取消：只有空白（含全形空白、換行）→ REASON_REQUIRED',
      () => act(owner1, ipaid, 'cancel', ' 　\n '),
      'REASON_REQUIRED',
    )
    await err(
      '取消：原因 201 字 → REASON_REQUIRED',
      () => act(owner1, ipaid, 'cancel', '字'.repeat(201)),
      'REASON_REQUIRED',
    )
    const c1 = await act(owner1, ipaid, 'cancel', '字'.repeat(200))
    ok(
      '取消已收款（原因 200 字）→ 待處理退款、freed 3',
      c1.status === 'cancelled' &&
        c1.refund_state === 'pending' &&
        c1.freed_seats === 3 &&
        c1.signup_code === e4.signup_prefix + '01',
      JSON.stringify({ ...c1, name: undefined }),
    )
    await err(
      '取消：已取消 → NOT_ALLOWED',
      () => act(owner1, ipaid, 'cancel', '再取消'),
      'NOT_ALLOWED',
    )
    const trp = await signup(e4.id, 1)
    await report(trp, '11111')
    const c2 = await act(staff1, await sid(trp), 'cancel', '助教取消')
    ok('助教取消待核對 → 待處理退款', c2.refund_state === 'pending')
    const treg = await signup(e4.id, 1)
    const c3 = await act(owner1, await sid(treg), 'cancel', '沒付錢')
    ok('取消待付款 → 沒有退款紀錄', c3.refund_state === null)
    await err(
      '登記退款：沒有退款紀錄的已取消 → NOT_ALLOWED',
      async () => act(owner1, await sid(treg), 'refund_refunded'),
      'NOT_ALLOWED',
    )
    const tlive = await signup(e4.id, 1)
    await err(
      '登記退款：還沒取消 → NOT_ALLOWED',
      async () => act(owner1, await sid(tlive), 'refund_refunded'),
      'NOT_ALLOWED',
    )
    const f1 = await act(staff1, ipaid, 'refund_refunded')
    const rp = await row(tpaid)
    ok(
      '登記已退款（助教）→ 記下時間與誰',
      f1.refund_state === 'refunded' &&
        rp.refund_marked_at !== null &&
        rp.refund_marked_by === U.staff1,
    )
    const f2 = await act(owner1, ipaid, 'refund_pending')
    const rp2 = await row(tpaid)
    ok(
      '改回待處理 → 清掉時間與誰',
      f2.refund_state === 'pending' &&
        rp2.refund_marked_at === null &&
        rp2.refund_marked_by === null,
    )
    const f3 = await act(owner1, ipaid, 'refund_not_refunded')
    ok(
      '登記不退款',
      f3.refund_state === 'not_refunded' && (await row(tpaid)).refund_marked_by === U.owner1,
    )
  }

  // ---------- 13. 取消活動 ----------
  {
    const e = await mkEv({ title: '要取消的活動', capacity: 3, max: 3, fee: 100, pm: 'transfer' })
    const tp = await signup(e.id, 1)
    await setPaid(owner1, await sid(tp), true)
    const tr = await signup(e.id, 1)
    await report(tr, '12345')
    const ta = await signup(e.id, 1)
    const tw = await signup(e.id, 1, true)
    const tc = await signup(e.id, 1, true)
    await cancelSelf(tc)
    await err(
      '取消活動：別的教練團隊 → NOT_ALLOWED',
      () => owner2(`select public.event_cancel($1,'x')`, [e.id]),
      'NOT_ALLOWED',
      '42501',
    )
    await err(
      '取消活動：平台管理者 → NOT_ALLOWED',
      () => padmin(`select public.event_cancel($1,'x')`, [e.id]),
      'NOT_ALLOWED',
      '42501',
    )
    await err(
      '取消活動：找不到 → EVENT_NOT_FOUND',
      () => owner1(`select public.event_cancel(gen_random_uuid(),'x')`),
      'EVENT_NOT_FOUND',
    )
    await err(
      '取消活動：沒填原因 → REASON_REQUIRED',
      () => owner1(`select public.event_cancel($1,'  ')`, [e.id]),
      'REASON_REQUIRED',
    )
    await err(
      '取消活動：原因 201 字 → REASON_REQUIRED',
      () => owner1(`select public.event_cancel($1,$2)`, [e.id, '字'.repeat(201)]),
      'REASON_REQUIRED',
    )
    const [d] = await insEv(owner1, [M.owner1], { status: 'draft' })
    await err(
      '取消活動：草稿 → NOT_ALLOWED',
      () => owner1(`select public.event_cancel($1,'x')`, [d.id]),
      'NOT_ALLOWED',
    )
    const [r] = await staff1(`select public.event_cancel($1,'天候不佳') r`, [e.id])
    ok(
      '取消活動（助教）→ 取消 4 筆、待處理退款 2 筆',
      r.r.cancelled_signups === 4 && r.r.refund_pending === 2,
      JSON.stringify(r.r),
    )
    const ev = (await q(`select * from events where id=$1`, [e.id]))[0]
    ok(
      '活動變成已取消、有原因與時間',
      ev.status === 'cancelled' && ev.cancel_reason === '天候不佳' && ev.cancelled_at !== null,
    )
    const rows = await q(
      `select access_token, status, cancelled_by, refund_state from event_signups where event_id=$1`,
      [e.id],
    )
    const by: Record<string, Row> = Object.fromEntries(rows.map((x) => [x.access_token, x]))
    ok(
      '已收款、待核對 → 待處理退款；待付款、候補 → 沒有退款紀錄；原本已取消的不動',
      by[tp].refund_state === 'pending' &&
        by[tr].refund_state === 'pending' &&
        by[ta].refund_state === null &&
        by[tw].refund_state === null &&
        by[tp].cancelled_by === 'event' &&
        by[tw].cancelled_by === 'event' &&
        by[tc].cancelled_by === 'self',
    )
    ok(
      '標記用完已清掉',
      (await q(`select coalesce(current_setting('app.event_cancel_id', true), '') v`))[0].v === '',
    )
    await err(
      '取消活動：已取消再取消 → NOT_ALLOWED',
      () => owner1(`select public.event_cancel($1,'x')`, [e.id]),
      'NOT_ALLOWED',
    )
    await err(
      '已取消的活動改回開放報名 → NOT_ALLOWED',
      () =>
        owner1(
          `update events set status='open', cancel_reason=null, cancelled_at=null where id=$1`,
          [e.id],
        ),
      'NOT_ALLOWED',
    )
    await err(
      '已取消的活動改取消原因 → NOT_ALLOWED',
      () => owner1(`update events set cancel_reason='改' where id=$1`, [e.id]),
      'NOT_ALLOWED',
    )
    await err('活動取消後報名 → EVENT_NOT_OPEN', () => signup(e.id), 'EVENT_NOT_OPEN')
    const g = await get(tp)
    ok(
      '結果頁看得到活動已取消與原因',
      g.event.status === 'cancelled' &&
        g.event.cancel_reason === '天候不佳' &&
        g.signup.refund_state === 'pending',
    )
    // 已收款的報名在活動取消後，教練可以登記退款
    ok(
      '活動取消後登記已退款',
      (await act(owner1, await sid(tp), 'refund_refunded')).refund_state === 'refunded',
    )
  }

  // ---------- 14. 每日整理 ----------
  {
    const e1 = await mkEv({ title: '整理一', fee: 100, pm: 'transfer' })
    const e2 = await mkEv({ title: '整理二', fee: 100, pm: 'transfer' })
    const a = await signup(e1.id)
    const b = await signup(e2.id)
    await signup(e2.id)
    await expire(a)
    await expire(b)
    const old = await mkEv({ title: '91 天前結束', fee: 100, pm: 'transfer' })
    const o1 = await signup(old.id, 2)
    await setPaid(owner1, await sid(o1), true)
    await signup(old.id, 1)
    const o3 = await signup(old.id, 1)
    await cancelSelf(o3)
    await q(
      `update events set start_at = now() - interval '91 days 2 hours', end_at = now() - interval '91 days' where id=$1`,
      [old.id],
    )
    const recent = await mkEv({ title: '89 天前結束' })
    await signup(recent.id)
    await q(
      `update events set start_at = now() - interval '89 days 2 hours', end_at = now() - interval '89 days' where id=$1`,
      [recent.id],
    )
    const canc = await mkEv({ title: '91 天前取消' })
    await signup(canc.id)
    await owner1(`select public.event_cancel($1,'取消')`, [canc.id])
    await q(`update events set cancelled_at = now() - interval '91 days' where id=$1`, [canc.id])

    await q(
      `insert into event_lookup_attempts (event_id, tenant_id, source_hash, created_at) values
       ($1,$3,'cl-old',now()), ($2,$3,'cl-day',now() - interval '25 hours'), ($2,$3,'cl-new',now() - interval '23 hours')`,
      [old.id, e1.id, T1],
    )
    const [r1] = await q(`select public.event_daily_cleanup() r`)
    const [lk] =
      await q(`select (select count(*) from event_lookup_attempts where source_hash='cl-old')::int o,
       (select count(*) from event_lookup_attempts where source_hash='cl-day')::int d, (select count(*) from event_lookup_attempts where source_hash='cl-new')::int n`)
    ok(
      '每日整理：刪除一天前的查詢紀錄、保留一天內的',
      lk.d === 0 && lk.n === 1 && r1.r.lookup_attempts_deleted >= 1,
      JSON.stringify({ lk, r: r1.r }),
    )
    ok('每日整理：刪 90 天報名時，那場活動的查詢紀錄一起刪', lk.o === 0)
    ok(
      '每日整理：期限已過的待付款改成逾期（全部活動）',
      r1.r.expired >= 2 &&
        (await row(a)).status === 'expired' &&
        (await row(b)).status === 'expired',
      JSON.stringify(r1.r),
    )
    ok(
      '每日整理：刪除 2 場（結束 91 天、取消 91 天）',
      r1.r.purged_events === 2,
      JSON.stringify(r1.r),
    )
    const ev = (await q(`select * from events where id=$1`, [old.id]))[0]
    const s = ev.purge_summary
    ok(
      '刪除前的統計正確',
      s.paid_count === 1 &&
        Number(s.paid_amount) === 200 &&
        s.signups_active === 2 &&
        s.people_active === 3 &&
        s.cancelled === 1,
      JSON.stringify(s),
    )
    ok(
      '報名資料已刪除、題目與活動還在',
      (await q(`select count(*)::int n from event_signups where event_id=$1`, [old.id]))[0].n ===
        0 && ev.signups_purged_at !== null,
    )
    ok(
      '已取消 91 天的也刪除',
      (await q(`select count(*)::int n from event_signups where event_id=$1`, [canc.id]))[0].n ===
        0,
    )
    ok(
      '結束 89 天的還在',
      (await q(`select count(*)::int n from event_signups where event_id=$1`, [recent.id]))[0].n ===
        1,
    )
    await err('刪除後打開舊連結 → SIGNUP_NOT_FOUND', () => get(o1), 'SIGNUP_NOT_FOUND')
    const [r2] = await q(`select public.event_daily_cleanup() r`)
    ok('再跑一次：不重複刪', r2.r.purged_events === 0 && r2.r.expired === 0, JSON.stringify(r2.r))
    // 以「有登入者」的連線跑也不會被防線擋（刪除欄位由函式內部放行）
    await q(
      `update events set start_at = now() - interval '95 days 2 hours', end_at = now() - interval '95 days' where id=$1`,
      [recent.id],
    )
    const [r3] = await superWithUid(U.owner1!)(`select public.event_daily_cleanup() r`)
    ok('有登入者時每日整理仍可刪除（內部放行）', r3.r.purged_events === 1, JSON.stringify(r3.r))
  }

  // ---------- 15. 刪除教練團隊、刪除使用者帳號 ----------
  {
    const uo = await user()
    const T3 = await tenant('t3')
    const m3 = await member(T3, uo, 'owner')
    const o3 = au(uo)
    await o3(
      `insert into tenant_payment_settings (tenant_id, bank_name, bank_code, account_number, account_name, updated_by) values ($1,'銀行','004','1234567','名',$2)`,
      [T3, uo],
    )
    const [e] = await o3(
      `insert into events (tenant_id, title, start_at, end_at, host_member_ids, status, fee, payment_method, created_by)
       values ($1,'T3活動',now()+interval '3 days',now()+interval '3 days 2 hours',$2::uuid[],'open',100,'transfer',$3) returning id`,
      [T3, arr([m3]), uo],
    )
    await o3(
      `insert into event_questions (event_id, tenant_id, label, kind) values ($1,$2,'q','short_text')`,
      [e.id, T3],
    )
    const t = await signup(e.id, 2)
    await setPaid(o3, await sid(t), true)
    await signup(e.id, 1)
    await find(e.id, '0900000000', '某人', 'src-t3')
    ok('T3 有查詢紀錄', (await lookups(e.id, 'src-t3')) === 1)
    // 以「有登入者」的狀態刪除教練團隊：events／題目的刪除防線不可擋住連帶刪除
    let delErr: string | null = null
    try {
      await superWithUid(uo)(`delete from tenants where id = $1`, [T3])
    } catch (x) {
      delErr = (x as Error).message
    }
    ok('刪除教練團隊（有活動、題目、報名、收款帳號）成功', delErr === null, delErr ?? '')
    const [c] = await q(
      `select (select count(*) from events where tenant_id=$1)::int e, (select count(*) from event_questions where tenant_id=$1)::int qn,
              (select count(*) from event_signups where tenant_id=$1)::int s, (select count(*) from tenant_payment_settings where tenant_id=$1)::int p,
              (select count(*) from event_lookup_attempts where tenant_id=$1)::int l`,
      [T3],
    )
    ok(
      '五張新表的資料都被帶走（含查詢紀錄）',
      c.e === 0 && c.qn === 0 && c.s === 0 && c.p === 0 && c.l === 0,
      JSON.stringify(c),
    )

    // 以後端身分（沒有登入者）刪除教練團隊
    const T4 = await tenant('t4')
    const m4 = await member(T4, await user(), 'owner')
    const e4 = await mkEv({ tenant: T4, hosts: [m4], title: 'T4' })
    await q(
      `insert into event_questions (event_id, tenant_id, label, kind) values ($1,$2,'q','short_text')`,
      [e4.id, T4],
    )
    await signup(e4.id)
    let d4: string | null = null
    try {
      await q(`delete from tenants where id=$1`, [T4])
    } catch (x) {
      d4 = (x as Error).message
    }
    ok(
      '以後端身分刪除教練團隊成功',
      d4 === null &&
        (await q(`select count(*)::int n from events where tenant_id=$1`, [T4]))[0].n === 0,
      d4 ?? '',
    )

    // 單獨刪除一場有報名的活動，仍被外鍵擋下（後端身分不經過防線）
    const e5 = await mkEv({ title: '外鍵' })
    await signup(e5.id)
    await err(
      '後端身分單獨刪除有報名的活動 → 外鍵擋下',
      () => q(`delete from events where id=$1`, [e5.id]),
      'foreign key',
    )

    // 刪除使用者帳號：建立過活動、按過已收款、登記過退款、改過收款帳號
    const du = au(U.deluser!)
    const [de] = await du(
      `insert into events (tenant_id, title, start_at, end_at, host_member_ids, status, fee, payment_method, created_by)
       values ($1,'deluser 活動',now()+interval '3 days',now()+interval '3 days 2 hours',$2::uuid[],'open',100,'transfer',$3) returning id`,
      [T1, arr([M.owner1]), U.deluser],
    )
    const tp = await signup(de.id)
    await setPaid(du, await sid(tp), true)
    const tq = await signup(de.id)
    await setPaid(owner1, await sid(tq), true)
    await act(owner1, await sid(tq), 'cancel', '取消')
    await act(du, await sid(tq), 'refund_refunded')
    await du(`update tenant_payment_settings set updated_by=$2 where tenant_id=$1`, [T1, U.deluser])
    let du1: string | null = null
    try {
      await q(`delete from auth.users where id=$1`, [U.deluser])
    } catch (x) {
      du1 = (x as Error).message
    }
    ok('刪除建立過活動、按過已收款的使用者帳號成功', du1 === null, du1 ?? '')
    const [n] = await q(
      `select (select created_by from events where id=$1) cb, (select paid_by from event_signups where access_token=$2) pb,
              (select refund_marked_by from event_signups where access_token=$3) rb, (select updated_by from tenant_payment_settings where tenant_id=$4) ub,
              (select status from event_signups where access_token=$2) st`,
      [de.id, tp, tq, T1],
    )
    ok(
      '對應欄位變成空白、資料其他部分不變',
      n.cb === null && n.pb === null && n.rb === null && n.ub === null && n.st === 'paid',
      JSON.stringify(n),
    )
  }

  // ---------- 16. 第 13 段整段拿掉時仍可執行 ----------
  // terry 已同意第 13 段（查詢次數限制）；保留這兩條，確認萬一要拿掉時檔案仍可執行。
  // 另開一個資料庫：真的 migration 跑到活動報名之前 → 切掉第 13 段的 A 跑兩次 → B。
  {
    const fileA = readMigration(FILE_A).sql
    const fileB = readMigration(FILE_B).sql
    const cut = fileA.indexOf('-- ---------- 13. 「查詢我的報名」的次數限制')
    const marker = fileA.lastIndexOf('-- ====', cut)
    const withoutLookup = fileA.slice(0, marker)
    try {
      if (cut < 0 || marker < 0) throw new Error('找不到第 13 段的開頭標記')
      const { db: db2 } = await bootDatabase({ stopBefore: FILE_A })
      await db2.exec(withoutLookup)
      await db2.exec(withoutLookup)
      await db2.exec(fileB)
      const [r] = (
        await db2.query<Row>(`select public.event_daily_cleanup() r,
         to_regprocedure('public.event_signup_find(uuid,text,text)') is not null f3,
         to_regclass('public.event_lookup_attempts') is null nt`)
      ).rows
      ok(
        '拿掉第 13 段：連跑兩次可執行、三參數 find 存在、沒有查詢紀錄表、每日整理正常',
        r.f3 && r.nt && r.r.error === undefined && r.r.lookup_attempts_deleted === 0,
        JSON.stringify(r),
      )
      let msg = ''
      try {
        await db2.query(`select public.event_signup_find(gen_random_uuid(),'0912345678','x')`)
      } catch (x) {
        msg = (x as Error).message
      }
      ok(
        '拿掉第 13 段：三參數 find 找不到丟 SIGNUP_NOT_FOUND',
        msg.includes('SIGNUP_NOT_FOUND'),
        msg,
      )
      await db2.close()
    } catch (x) {
      ok('拿掉第 13 段後執行', false, (x as Error).message)
    }
  }
})

describe('活動報名 migration（原 QR-B check-db.mjs，294 條）', () => {
  registerChecks(rec.results)
})
