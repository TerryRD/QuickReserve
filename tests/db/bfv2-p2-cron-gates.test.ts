/**
 * 預約流程改版 v2 第 2 階段：第 5 份（排程判斷 checkin_reminder_due／group_auto_cancel_due）
 * （原 QR-A step5_cron_gates.mjs）。每個情境的預期值照原 QR-A 輸出。
 *   c＝checkin_reminder_due（要不要打網站送簽到／請假提醒）
 *   g＝group_auto_cancel_due（要不要打網站做團班人數不足自動取消）
 *
 * 底：現行全部 migration（跳過第 2 階段 5 個檔）。
 */
import { describe } from 'vitest'
import { P2, P2_ALL } from './helpers/bfv2-p2'
import {
  createSlot,
  Recorder,
  registerChecks,
  seedBookingBasics,
  type Row,
} from './helpers/harness'
import { bootDatabase, runMigrationFile } from './helpers/pglite'

const rec = new Recorder()

const { db } = await bootDatabase({ skip: P2_ALL })

await rec.run(async () => {
  const q = async (sql: string, p: unknown[] = []): Promise<Row[]> =>
    (await db.query<Row>(sql, p)).rows
  const gates = async (label: string, want: { c: boolean; g: boolean }) => {
    const r = (
      await q('select public.checkin_reminder_due() c, public.group_auto_cancel_due() g')
    )[0]
    rec.ok(
      `${label} → c=${want.c} g=${want.g}`,
      r.c === want.c && r.g === want.g,
      JSON.stringify(r),
    )
  }
  const run = async (label: string, file: string) => {
    const r = await runMigrationFile(db, file)
    rec.ok(label, r.ok, JSON.stringify(r.error))
  }

  await gates('0 現行版本、空資料庫', { c: false, g: false })
  // 沒跑資料表那份就先跑第 5 份（順序錯誤時）：應該建立成功，呼叫時走 exception 回 true（寧可照舊打網站）
  await run('第5份（資料表之前）執行成功', P2.cronGates)
  await gates('1 順序錯：第5份在資料表之前（欄位不存在，兩個都走例外回 true）', {
    c: true,
    g: true,
  })
  await run('資料表執行成功', P2.tables)
  await run('第5份 第1遍執行成功', P2.cronGates)
  await run('第5份 第2遍執行成功', P2.cronGates)
  await gates('2 提前執行（只有資料表＋第5份）、空資料庫', { c: false, g: false })
  const id = await seedBookingBasics(db)
  const s60 = await createSlot(db, id.tenant!, id.mOwner!, id.sv2!, 60 * 60)
  await gates('3 團班時段 60 小時後、取消期限 24 小時', { c: false, g: false })
  await q(`update public.services set cancel_deadline_hours = 72 where id = $1`, [id.sv2])
  await gates('4 取消期限改 72 小時 → 已過期限、未成班、在 48 小時之外', { c: false, g: true })
  await q(`update public.availability_slots set formed_at = now() where id = $1`, [s60])
  await gates('5 補上成班時間', { c: false, g: false })
  // 請假：預約已被標未出席、申請仍審核中、課已開始 → 只有新條件抓得到
  const sPast = await createSlot(db, id.tenant!, id.mOwner!, id.sv1!, -30)
  const b = (
    await q(
      `insert into public.bookings (tenant_id, slot_id, customer_id, service_id, status, purchase_id) values ($1,$2,$3,$4,'no_show',$5) returning id`,
      [id.tenant, sPast, id.A, id.sv1, id.p_A_sv1],
    )
  )[0].id
  await gates('6 有未出席預約、沒有請假', { c: false, g: false })
  await q(
    `insert into public.leave_requests (tenant_id, booking_id, customer_id, reason) values ($1,$2,$3,'測試')`,
    [id.tenant, b, id.A],
  )
  await gates('7 加一筆審核中的請假、課已開始', { c: true, g: false })
  await q(
    `update public.leave_requests set status='rejected', handled_at=now(), handled_by_system=true`,
  )
  await gates('8 申請已處理', { c: false, g: false })
  await q(
    `update public.leave_requests set status='pending', handled_at=null, handled_by_system=false`,
  )
  await q(
    `update public.availability_slots set start_at = now() + interval '5 hours', end_at = now() + interval '6 hours' where id = $1`,
    [sPast],
  )
  await gates('9 審核中、課在 5 小時後、提前量 2 小時', { c: false, g: false })
  await q(`delete from public.platform_settings where key='reminder_lead_hours'`)
  await gates('10 提前量設定不見（照舊打網站）', { c: true, g: false })
  const acl = await q(
    `select p.proname, has_function_privilege('authenticated', p.oid, 'execute') a, has_function_privilege('anon', p.oid, 'execute') n
     from pg_proc p where p.proname in ('checkin_reminder_due','group_auto_cancel_due')`,
  )
  rec.ok(
    '權限：兩支排程判斷函式，登入者與沒登入都不能執行',
    acl.length === 2 && acl.every((x) => x.a === false && x.n === false),
    JSON.stringify(acl),
  )
  // 之後再跑第 2、3 份不受影響
  await run(`${P2.bookingFunctions} 執行成功`, P2.bookingFunctions)
  await run(`${P2.leaveFunctions} 執行成功`, P2.leaveFunctions)
})

describe('bfv2 P2 排程判斷（原 QR-A step5）', () => {
  registerChecks(rec.results)
})
