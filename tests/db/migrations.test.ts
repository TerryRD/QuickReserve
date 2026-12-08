/**
 * 全部 migration 依序跑得過；檔頭寫明可以重跑的檔，再跑一遍也過。
 * （原 QR-A step1：全部 migration＋第 2 階段那幾個檔各跑兩遍；這裡擴大到所有標示可重跑的檔，含活動報名兩個檔）
 *
 * 「可以重跑」＝檔頭（前 10 行）寫了「可重複執行」，或「只做一次」（做完寫記號、重跑會整段跳過）。
 * 兩種重跑：
 *   1. 每個可重跑的檔，跑完立刻再跑一次（它自己的那個時間點上可重跑）。
 *      注意：舊的檔不保證在「後面的檔都跑過之後」還能重跑（例如後面的檔改了函式的回傳型別），所以不那樣測。
 *   2. 全部跑完之後，把檔頭標示「尚未執行」的可重跑檔（＝上線時 terry 要一起執行的那一批）依序再跑一遍。
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  listMigrationFiles,
  MIGRATIONS_DIR,
  newDatabase,
  readMigration,
  REWRITES,
  runMigrationFile,
  type MigrationResult,
} from './helpers/pglite'

function headOf(file: string): string {
  return fs
    .readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')
    .split('\n')
    .slice(0, 10)
    .join('\n')
}
const isRerunnable = (file: string) => /可重複執行|只做一次/.test(headOf(file))
const isPending = (file: string) => /尚未執行/.test(headOf(file))

const files = listMigrationFiles()
const db = await newDatabase()
const version = (await db.query<{ version: string }>('select version()')).rows[0]?.version.split(
  ' on ',
)[0]

const firstPass: MigrationResult[] = []
const immediateRerun: MigrationResult[] = []
for (const f of files) {
  const r = await runMigrationFile(db, f)
  firstPass.push(r)
  if (r.ok && isRerunnable(f)) immediateRerun.push(await runMigrationFile(db, f))
}

const pendingGroup = files.filter((f) => isRerunnable(f) && isPending(f))
const groupRerun: MigrationResult[] = []
if (firstPass.every((r) => r.ok)) {
  for (const f of pendingGroup) groupRerun.push(await runMigrationFile(db, f))
}

const show = (r: MigrationResult) => JSON.stringify(r.error, null, 2)

describe(`依序執行全部 migration（${version}）`, () => {
  it('每個 migration 檔都有跑到', () => {
    expect(firstPass.map((r) => r.file)).toEqual(files)
  })
  for (const r of firstPass) {
    it(r.file, () => {
      expect(r.ok, show(r)).toBe(true)
    })
  }
})

describe('替換清單（REWRITES）', () => {
  for (const [file, pattern] of REWRITES) {
    it(`${file}：${pattern} 有找到並換掉`, () => {
      expect(readMigration(file).rewritten).toBe(true)
      expect(readMigration(file).sql).not.toMatch(pattern)
    })
  }
})

describe('可重跑的檔：跑完立刻再跑一次', () => {
  it('有找到可重跑的檔（含活動報名兩個檔與第 2 階段的檔）', () => {
    expect(files.filter(isRerunnable)).toEqual(
      expect.arrayContaining([
        '20261202100000_event_signup.sql',
        '20261202100100_event_signup_cron.sql',
        '20261203100000_bfv2_p2_tables.sql',
        '20261203100100_bfv2_p2_cron_gates.sql',
        '20261203100200_bfv2_p2_booking_functions.sql',
        '20261203100300_bfv2_p2_leave_functions.sql',
        '20261203100400_bfv2_p2_data_conversion.sql',
      ]),
    )
  })
  for (const r of immediateRerun) {
    it(`第 2 次：${r.file}`, () => {
      expect(r.ok, show(r)).toBe(true)
    })
  }
})

describe('尚未執行的那一批：全部跑完之後依序再跑一遍', () => {
  it('全部 migration 第 1 次都成功，才有跑這一段', () => {
    expect(groupRerun.length).toBe(pendingGroup.length)
  })
  for (const r of groupRerun) {
    it(`再跑一遍：${r.file}`, () => {
      expect(r.ok, show(r)).toBe(true)
    })
  }
})
