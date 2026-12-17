/**
 * 本機模擬資料庫（PGlite：在 node 裡跑的 Postgres，資料只在記憶體）。
 *
 * 不連任何真實資料庫、不讀任何環境變數檔、不需要任何金鑰。
 * 開一個新的資料庫 → 跑 prelude.sql（Supabase 的替身）→ 依檔名順序跑 supabase/migrations 全部檔。
 */
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export type { PGlite }

const HERE = path.dirname(fileURLToPath(import.meta.url))
/** 專案根目錄（tests/db/helpers 往上三層） */
export const PROJECT_ROOT = path.resolve(HERE, '../../..')
export const MIGRATIONS_DIR = path.join(PROJECT_ROOT, 'supabase/migrations')
const PRELUDE = path.join(HERE, 'prelude.sql')

/**
 * 執行 migration 前要換掉的句子（全部集中在這裡）。
 * 每條 = [檔名, 原文（正規表示式）, 換成什麼, 原因]。
 * 只換「PGlite 做不到、而 prelude.sql 已經放了替身」的句子；不改 migration 檔本身。
 */
export const REWRITES: ReadonlyArray<readonly [string, RegExp, string, string]> = [
  [
    '20260613100200_checkin_reminder_cron.sql',
    /create extension if not exists pg_cron;/i,
    'select 1 /* 本機替換：pg_cron 改用 prelude 的 cron 替身 */;',
    'PGlite 沒有 pg_cron 擴充套件；prelude.sql 已建好 cron.schedule／cron.job 等替身',
  ],
  [
    '20260613100200_checkin_reminder_cron.sql',
    /create extension if not exists pg_net;/i,
    'select 1 /* 本機替換：pg_net 改用 prelude 的 net 替身 */;',
    'PGlite 沒有 pg_net 擴充套件；prelude.sql 已建好 net.http_get／net.http_post 替身',
  ],
]

export type MigrationError = {
  message: string
  code?: string
  /** 出錯的句子在檔案裡的第幾行（換算自錯誤位置） */
  line: number | null
  where?: string
  detail?: string
  hint?: string
}

export type MigrationResult = {
  file: string
  ok: boolean
  rewritten: boolean
  error?: MigrationError
}

/** supabase/migrations 底下所有 .sql 檔名，依檔名排序（＝執行順序） */
export function listMigrationFiles(): string[] {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort()
}

/** 讀一個 migration 檔，並套用 REWRITES 的替換 */
export function readMigration(file: string): { sql: string; rewritten: boolean } {
  let sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')
  let rewritten = false
  for (const [target, pattern, replacement] of REWRITES) {
    if (target === file && pattern.test(sql)) {
      sql = sql.replace(pattern, replacement)
      rewritten = true
    }
  }
  return { sql, rewritten }
}

function lineOf(sql: string, position: unknown): number | null {
  if (!position) return null
  return sql.slice(0, Number(position) - 1).split('\n').length
}

/** 把 Postgres 的錯誤整理成看得懂的樣子（含出錯的行號） */
export function formatError(e: unknown, sql: string): MigrationError {
  const x = e as Record<string, unknown>
  return {
    message: String(x.message ?? e),
    code: x.code as string | undefined,
    line: lineOf(sql, x.position),
    where: x.where as string | undefined,
    detail: x.detail as string | undefined,
    hint: x.hint as string | undefined,
  }
}

/**
 * 跑一個 migration 檔（套用 REWRITES）。失敗不丟例外，回傳錯誤內容。
 * patch：測試需要時先改寫內容再跑（例如切掉某一段）；不會動到檔案本身。
 */
export async function runMigrationFile(
  db: PGlite,
  file: string,
  patch?: (sql: string) => string,
): Promise<MigrationResult> {
  const { sql: raw, rewritten } = readMigration(file)
  const sql = patch ? patch(raw) : raw
  try {
    await db.exec(sql)
    return { file, ok: true, rewritten }
  } catch (e) {
    return { file, ok: false, rewritten, error: formatError(e, sql) }
  }
}

/** 開一個新的空資料庫並跑 prelude.sql（還沒有任何 migration） */
export async function newDatabase(): Promise<PGlite> {
  const db = new PGlite({ extensions: { btree_gist, pgcrypto } })
  await db.waitReady
  await db.exec(fs.readFileSync(PRELUDE, 'utf8'))
  return db
}

export type BootOptions = {
  /** 跑到這個檔「之前」就停（這個檔與之後的都不跑）。不給＝全部跑完 */
  stopBefore?: string
  /** 跳過這些檔（測試自己再挑時機跑） */
  skip?: readonly string[]
  /** migration 失敗時：'throw'（預設，立刻丟例外）或 'collect'（記下來、繼續跑下一個檔） */
  onError?: 'throw' | 'collect'
}

export type BootedDatabase = {
  db: PGlite
  /** 實際跑過的每個檔與結果 */
  results: MigrationResult[]
}

/**
 * 開一個新的資料庫：prelude → 依序跑 supabase/migrations（可指定停在哪、跳過哪些）。
 */
export async function bootDatabase(options: BootOptions = {}): Promise<BootedDatabase> {
  const { stopBefore, skip = [], onError = 'throw' } = options
  const all = listMigrationFiles()
  if (stopBefore && !all.includes(stopBefore)) {
    throw new Error(`找不到 migration 檔：${stopBefore}`)
  }
  for (const f of skip) {
    if (!all.includes(f)) throw new Error(`找不到 migration 檔：${f}`)
  }
  const db = await newDatabase()
  const results: MigrationResult[] = []
  for (const file of all) {
    if (stopBefore && file >= stopBefore) break
    if (skip.includes(file)) continue
    const r = await runMigrationFile(db, file)
    results.push(r)
    if (!r.ok && onError === 'throw') {
      throw new Error(`migration 執行失敗：${file}\n${JSON.stringify(r.error, null, 2)}`)
    }
  }
  return { db, results }
}
