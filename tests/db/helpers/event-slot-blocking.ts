/**
 * 「活動擋住同時間的時段」與活動報名補強（20261204100000、20261204100100）的資料庫測試共用工具。
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Row } from './harness'
import { MIGRATIONS_DIR, type PGlite } from './pglite'

export const EVENT_SLOT_BLOCKING = '20261204100000_event_slot_blocking.sql'
export const EVENT_SIGNUP_FOLLOWUPS = '20261204100100_event_signup_followups.sql'

/** 一天幾分鐘（時段、活動的時間都用「現在起幾分鐘」表示） */
export const DAY_MIN = 24 * 60

/**
 * 以管理者身分直接新增一場活動（不經過畫面；events_guard 對沒有登入者只檢查帶活動的教練）。
 * startMin、endMin＝現在起幾分鐘（可以是負的）。
 */
export async function createEvent(
  db: PGlite,
  o: {
    tenantId: string
    hosts: readonly string[]
    startMin: number
    endMin: number
    status?: 'draft' | 'open' | 'closed'
    title?: string
  },
): Promise<string> {
  const r = await db.query<Row>(
    `insert into public.events (tenant_id, title, start_at, end_at, status, host_member_ids)
     values ($1, $2, now() + make_interval(mins => $3), now() + make_interval(mins => $4), $5, $6::uuid[])
     returning id`,
    [
      o.tenantId,
      o.title ?? '測試活動',
      o.startMin,
      o.endMin,
      o.status ?? 'open',
      '{' + o.hosts.join(',') + '}',
    ],
  )
  return r.rows[0].id
}

const RESTORE_BEGIN = '-- ↓↓↓ 還原語法開始 ↓↓↓'
const RESTORE_END = '-- ↑↑↑ 還原語法結束 ↑↑↑'

/**
 * 取出 migration 檔頭「還原語法開始／結束」兩行之間的語法，去掉每行開頭的「--   」，
 * 得到可以直接執行的還原 SQL（測試照檔頭實際跑一次，證明寫在檔頭的還原語法可用）。
 */
export function restoreSqlOf(file: string): string {
  const lines = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8').split(/\r?\n/)
  const begin = lines.indexOf(RESTORE_BEGIN)
  const end = lines.indexOf(RESTORE_END)
  if (begin < 0 || end <= begin) throw new Error(`${file} 的檔頭找不到還原語法的開始／結束標記`)
  return lines
    .slice(begin + 1, end)
    .map((line) => {
      if (line === '--') return ''
      if (line.startsWith('--   ')) return line.slice(5)
      throw new Error(`${file} 的還原語法有一行格式不對（應以「--   」開頭）：${line}`)
    })
    .join('\n')
}
