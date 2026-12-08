/**
 * 資料庫測試的共用工具：切換「現在是誰」、記錄每一條檢查、造資料。
 *
 * 身分切換照 Supabase 的做法：換成對應的資料庫角色（anon／authenticated／service_role），
 * 並把登入資訊放進 request.jwt.claims（prelude.sql 的 auth.uid()、auth.role() 讀這裡）。
 * 每次查詢包在一個交易裡，用 set local，查完自動還原，不會影響下一次查詢。
 */
import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import type { PGlite } from './pglite'

// 查詢結果的列：測試逐欄比對、欄位很多變化，用寬鬆型別即可
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = any

// ---------------------------------------------------------------------------
// 身分
// ---------------------------------------------------------------------------

export type DbRole = 'anon' | 'authenticated' | 'service_role'

/**
 * 'super'：資料庫管理者（不受列級權限限制，用來造資料、查結果）。
 * { role, uid }：以該角色、該使用者身分執行。
 * { uid }（沒有 role）：仍是管理者，但「有登入者」（模擬函式內部讀 auth.uid() 的情況）。
 */
export type Who = 'super' | { role?: DbRole; uid?: string | null }

export const SUPER: Who = 'super'
export const ANON: Who = { role: 'anon' }
export const SERVICE: Who = { role: 'service_role' }
export const user = (uid: string): Who => ({ role: 'authenticated', uid })

function claimsOf(who: Exclude<Who, 'super'>): Record<string, string> | null {
  const c: Record<string, string> = {}
  if (who.uid) c.sub = who.uid
  if (who.role) c.role = who.role
  return Object.keys(c).length ? c : null
}

export type CallResult =
  | { ok: true; rows: Row[] }
  | { ok: false; code?: string; message: string; where?: string }

/** 以某個身分執行一句 SQL；錯誤不丟例外，回傳錯誤內容 */
export async function call(
  db: PGlite,
  who: Who,
  sql: string,
  params: unknown[] = [],
): Promise<CallResult> {
  try {
    const rows = await asWho(db, who)(sql, params)
    return { ok: true, rows }
  } catch (e) {
    const x = e as Record<string, unknown>
    return {
      ok: false,
      code: x.code as string | undefined,
      message: String(x.message ?? e),
      where: x.where as string | undefined,
    }
  }
}

/** callAt 的前置句子：純 SQL，或 [SQL, 參數] */
export type SetupSql = string | readonly [string, readonly unknown[]]

/**
 * 在「同一個交易」裡先以管理者身分跑前置句子，再以某個身分執行 SQL；錯誤不丟例外。
 *
 * 用途：測時間臨界值。Postgres 的 now() 在同一個交易裡是同一個值，所以前置句子把資料設成
 * 「now()」「now() - 1 秒」時，被呼叫的函式看到的 now() 與它完全相同，「剛好等於」可以精確重現，
 * 不必假設測試跑得夠快。函式報錯時整個交易（含前置句子）一起還原。
 */
export async function callAt(
  db: PGlite,
  who: Who,
  setup: readonly SetupSql[],
  sql: string,
  params: unknown[] = [],
): Promise<CallResult> {
  try {
    const rows = await db.transaction(async (tx) => {
      for (const s of setup) {
        if (typeof s === 'string') await tx.query(s)
        else await tx.query(s[0], [...s[1]])
      }
      if (who !== 'super') {
        if (who.role) await tx.query(`set local role ${who.role}`)
        const claims = claimsOf(who)
        if (claims) {
          await tx.query(`select set_config('request.jwt.claims', $1, true)`, [
            JSON.stringify(claims),
          ])
        }
      }
      return (await tx.query<Row>(sql, params)).rows
    })
    return { ok: true, rows }
  } catch (e) {
    const x = e as Record<string, unknown>
    return {
      ok: false,
      code: x.code as string | undefined,
      message: String(x.message ?? e),
      where: x.where as string | undefined,
    }
  }
}

/** 回傳一個「以某個身分執行 SQL」的函式；錯誤會丟例外 */
export function asWho(db: PGlite, who: Who) {
  return async (sql: string, params: unknown[] = []): Promise<Row[]> => {
    if (who === 'super') return (await db.query<Row>(sql, params)).rows
    return db.transaction(async (tx) => {
      if (who.role) await tx.query(`set local role ${who.role}`)
      const claims = claimsOf(who)
      if (claims) {
        await tx.query(`select set_config('request.jwt.claims', $1, true)`, [
          JSON.stringify(claims),
        ])
      }
      return (await tx.query<Row>(sql, params)).rows
    })
  }
}

// ---------------------------------------------------------------------------
// 檢查紀錄：流程一路往下跑、每一條檢查記下結果，最後逐條變成具名的 vitest 測試
// ---------------------------------------------------------------------------

export type CheckResult = {
  label: string
  pass: boolean
  detail: string
  /** 已知差異：原腳本就判定為不通過、且有說明原因的檢查（用 it.fails 保留） */
  knownIssue?: string
}

export class Recorder {
  readonly results: CheckResult[] = []

  /** knownIssues：label → 原因。符合的檢查會標成已知差異 */
  constructor(private readonly knownIssues: Record<string, string> = {}) {}

  /** 直接判定 */
  ok(label: string, cond: unknown, extra = ''): void {
    const pass = !!cond
    this.results.push({
      label,
      pass,
      detail: pass ? '' : extra,
      knownIssue: this.knownIssues[label],
    })
  }

  /** 預期 fn 丟出錯誤，且訊息含 want（有給 wantCode 時錯誤代碼也要相同） */
  async err(
    label: string,
    fn: () => Promise<unknown>,
    want: string,
    wantCode?: string,
  ): Promise<void> {
    try {
      const r = await fn()
      this.ok(label, false, `(沒有錯誤) ${JSON.stringify(r)}`)
    } catch (e) {
      const x = e as Record<string, unknown>
      const message = String(x.message ?? e)
      const good = message.includes(want) && (!wantCode || x.code === wantCode)
      this.ok(label, good, `-> ${message} [${String(x.code)}]`)
    }
  }

  /**
   * 以某個身分呼叫，expect 是 'ok'（要成功）或預期的錯誤訊息片段（例如 'SLOT_FULL'）。
   * 回傳呼叫結果，讓流程可以接著用（例如拿新預約的 id）。
   */
  async check(
    db: PGlite,
    fn: string,
    label: string,
    who: Who,
    sql: string,
    params: unknown[],
    expected: string,
  ): Promise<CallResult> {
    const r = await call(db, who, sql, params)
    this.recordCall(`${fn} | ${label}`, r, expected)
    return r
  }

  /** 同 check，但先在同一個交易裡跑前置句子（見 callAt：測時間臨界值用） */
  async checkAt(
    db: PGlite,
    fn: string,
    label: string,
    who: Who,
    setup: readonly SetupSql[],
    sql: string,
    params: unknown[],
    expected: string,
  ): Promise<CallResult> {
    const r = await callAt(db, who, setup, sql, params)
    this.recordCall(`${fn} | ${label}`, r, expected)
    return r
  }

  /** 兩個值轉成 JSON 後相同才算通過 */
  eq(label: string, actual: unknown, expected: unknown): void {
    const a = JSON.stringify(actual)
    const e = JSON.stringify(expected)
    this.ok(label, a === e, `預期 ${e}，實際 ${a}`)
  }

  private recordCall(name: string, r: CallResult, expected: string): void {
    const pass = expected === 'ok' ? r.ok : !r.ok && r.message.includes(expected)
    const got = r.ok
      ? JSON.stringify(r.rows).slice(0, 300)
      : `${r.code} ${r.message}${r.where ? ' | where=' + r.where.replace(/\n/g, ' / ') : ''}`
    this.results.push({
      label: name,
      pass,
      detail: `預期 ${expected}，實際 ${got}`,
      knownIssue: this.knownIssues[name],
    })
  }

  /** 跑完整個流程；流程中途丟出非預期的例外時，記成一條不通過的檢查（後面的檢查就不會出現） */
  async run(flow: () => Promise<void>): Promise<this> {
    try {
      await flow()
    } catch (e) {
      const x = e as Record<string, unknown>
      this.results.push({
        label: '流程中斷（之後的檢查都沒有跑）',
        pass: false,
        detail: `${String(x.message ?? e)}${x.where ? ' | where=' + String(x.where) : ''}\n${String(x.stack ?? '')}`,
      })
    }
    return this
  }
}

/** 把記下的每一條檢查變成一個具名的 vitest 測試（名稱前面加序號，失敗時看得出是哪一條） */
export function registerChecks(results: readonly CheckResult[]): void {
  results.forEach((r, i) => {
    const name = `${String(i + 1).padStart(3, '0')} ${r.label}`
    if (r.knownIssue) {
      // 已知差異：預期這條不通過。哪天它通過了，這裡會變紅，提醒把標記拿掉
      it.fails(`${name}（已知差異：${r.knownIssue}）`, () => {
        expect(r.pass, r.detail).toBe(true)
      })
    } else {
      it(name, () => {
        expect(r.pass, r.detail).toBe(true)
      })
    }
  })
}

// ---------------------------------------------------------------------------
// 造資料（以管理者身分直接寫入，照真實的表結構）
// ---------------------------------------------------------------------------

/** 新增一個登入帳號（auth.users） */
export async function createUser(db: PGlite, email?: string): Promise<string> {
  const id = randomUUID()
  await db.query(`insert into auth.users (id, email) values ($1, $2)`, [
    id,
    email ?? `${id}@example.test`,
  ])
  return id
}

/** 新增一個教練團隊（tenants） */
export async function createTenant(db: PGlite, slug: string, name = slug): Promise<string> {
  const r = await db.query<Row>(
    `insert into public.tenants (slug, name) values ($1, $2) returning id`,
    [slug, name],
  )
  return r.rows[0].id
}

/** 新增一位成員（tenant_members）；助教要掛在某位 Owner 底下時給 parentMemberId */
export async function createMember(
  db: PGlite,
  tenantId: string,
  userId: string | null,
  role: 'owner' | 'staff',
  status: 'active' | 'invited' | 'removed' = 'active',
  parentMemberId: string | null = null,
): Promise<string> {
  const r = await db.query<Row>(
    `insert into public.tenant_members (tenant_id, user_id, role, status, parent_member_id)
     values ($1, $2, $3, $4, $5) returning id`,
    [tenantId, userId, role, status, parentMemberId],
  )
  return r.rows[0].id
}

/**
 * 預約流程用的最小資料：一個教練團隊（Owner＋助教）、學員 A～D、一對一與團班兩種課，
 * 每位學員各有一對一 10 堂、團班 10 堂（已付款已確認、60 天後到期）。
 */
export async function seedBookingBasics(db: PGlite): Promise<Record<string, string>> {
  const id: Record<string, string> = {}
  const q = async (sql: string, p: unknown[] = []) => (await db.query<Row>(sql, p)).rows
  for (const u of ['owner', 'staff', 'A', 'B', 'C', 'D']) {
    id[u] = await createUser(db, `${u}@example.test`)
  }
  for (const c of ['A', 'B', 'C', 'D']) {
    await q(`insert into public.customers (id, display_name) values ($1, $2)`, [id[c], `學員${c}`])
  }
  id.tenant = (
    await q(`insert into public.tenants (slug, name) values ('t1', '測試教練') returning id`)
  )[0].id
  id.mOwner = await createMember(db, id.tenant!, id.owner!, 'owner')
  id.mStaff = await createMember(db, id.tenant!, id.staff!, 'staff', 'active', id.mOwner)
  id.sv1 = (
    await q(
      `insert into public.services (tenant_id, name, duration_minutes, max_capacity, min_attendance, cancel_deadline_hours)
       values ($1, '一對一', 30, 1, 1, 24) returning id`,
      [id.tenant],
    )
  )[0].id
  id.sv2 = (
    await q(
      `insert into public.services (tenant_id, name, duration_minutes, max_capacity, min_attendance, cancel_deadline_hours)
       values ($1, '團班', 30, 3, 2, 24) returning id`,
      [id.tenant],
    )
  )[0].id
  for (const c of ['A', 'B', 'C', 'D']) {
    for (const sv of ['sv1', 'sv2']) {
      id[`p_${c}_${sv}`] = (
        await q(
          `insert into public.customer_purchases (tenant_id, customer_id, service_id, classes_total, classes_used,
             expires_at, payment_self_reported, approval_status, approved_at)
           values ($1, $2, $3, 10, 0, now() + interval '60 days', 'claimed_paid', 'confirmed', now()) returning id`,
          [id.tenant, id[c], id[sv]],
        )
      )[0].id
    }
  }
  return id
}

/** 新增一個可預約時段：offsetMinutes 分鐘後開始、長 durMinutes 分鐘 */
export async function createSlot(
  db: PGlite,
  tenantId: string,
  memberId: string,
  serviceId: string,
  offsetMinutes: number,
  durMinutes = 30,
): Promise<string> {
  const r = await db.query<Row>(
    `insert into public.availability_slots (tenant_id, member_id, service_id, start_at, end_at)
     values ($1, $2, $3, now() + make_interval(mins => $4), now() + make_interval(mins => $4 + $5)) returning id`,
    [tenantId, memberId, serviceId, offsetMinutes, durMinutes],
  )
  return r.rows[0].id
}

/** 新增一位學員（auth.users＋customers） */
export async function createCustomer(db: PGlite, name: string): Promise<string> {
  const id = await createUser(db, `${name}-${randomUUID()}@example.test`)
  await db.query(`insert into public.customers (id, display_name) values ($1, $2)`, [id, name])
  return id
}

/** 新增一位平台管理員（auth.users＋platform_admins） */
export async function createPlatformAdmin(db: PGlite): Promise<string> {
  const id = await createUser(db)
  await db.query(`insert into public.platform_admins (user_id) values ($1)`, [id])
  return id
}

/** 新增一個服務 */
export async function createService(
  db: PGlite,
  tenantId: string,
  opts: { name: string; maxCapacity: number; minAttendance: number; cancelDeadlineHours: number },
): Promise<string> {
  const r = await db.query<Row>(
    `insert into public.services (tenant_id, name, duration_minutes, max_capacity, min_attendance, cancel_deadline_hours)
     values ($1, $2, 30, $3, $4, $5) returning id`,
    [tenantId, opts.name, opts.maxCapacity, opts.minAttendance, opts.cancelDeadlineHours],
  )
  return r.rows[0].id
}

/**
 * 新增一筆已核准的購買。expiresSql 是到期日的 SQL 運算式（例如 "now() + interval '60 days'"、'null'），
 * 只接受測試程式自己寫的字串。
 */
export async function createPurchase(
  db: PGlite,
  opts: {
    tenantId: string
    customerId: string
    serviceId: string
    total?: number
    expiresSql?: string
  },
): Promise<string> {
  const r = await db.query<Row>(
    `insert into public.customer_purchases (tenant_id, customer_id, service_id, classes_total, classes_used,
       expires_at, payment_self_reported, approval_status, approved_at)
     values ($1, $2, $3, $4, 0, ${opts.expiresSql ?? "now() + interval '60 days'"}, 'claimed_paid', 'confirmed', now())
     returning id`,
    [opts.tenantId, opts.customerId, opts.serviceId, opts.total ?? 10],
  )
  return r.rows[0].id
}
