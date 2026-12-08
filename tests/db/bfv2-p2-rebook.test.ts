/**
 * 預約流程改版 v2 第 2 階段：補測 ALREADY_BOOKED／LATE_CANCEL_NO_REBOOK／SLOT_FULL 在團班時段的可達性，
 * 以及 PURCHASE_EXPIRES_BEFORE_CLASS（原 QR-A step2b_rebook_paths.mjs，10 條）。
 *
 * 底：現行全部 migration（跳過第 2 階段 5 個檔）→ 跑第 1～3 份 → 造資料。
 */
import { describe } from 'vitest'
import { P2_ALL, P2_DRAFTS } from './helpers/bfv2-p2'
import {
  createSlot,
  Recorder,
  registerChecks,
  seedBookingBasics,
  user,
  type Row,
  type Who,
} from './helpers/harness'
import { bootDatabase, runMigrationFile } from './helpers/pglite'

const rec = new Recorder()
const obs = new Recorder()

const { db } = await bootDatabase({ skip: P2_ALL })

await rec.run(async () => {
  for (const d of P2_DRAFTS.slice(0, 3)) {
    const r = await runMigrationFile(db, d)
    obs.ok(`第 1～3 份：${d} 執行成功`, r.ok, JSON.stringify(r.error))
  }
  const id = await seedBookingBasics(db)
  const q = async (sql: string, p: unknown[] = []): Promise<Row[]> =>
    (await db.query<Row>(sql, p)).rows
  const check = (
    fn: string,
    label: string,
    who: Who,
    sql: string,
    params: unknown[],
    expected: string,
  ) => rec.check(db, fn, label, who, sql, params, expected)
  const U = (n: string) => user(id[n]!)
  const BWP = 'select * from public.book_with_purchase($1, $2, null, null)'

  const G4 = await createSlot(db, id.tenant!, id.mOwner!, id.sv2!, 120)
  const rA = await check('book_with_purchase', 'A 預約團班G4', U('A'), BWP, [G4, id.A], 'ok')
  const bA = rA.ok ? rA.rows[0]?.booking_id : null
  await check('book_with_purchase', 'B 預約團班G4', U('B'), BWP, [G4, id.B], 'ok')
  await check('book_with_purchase', 'B 重複預約G4', U('B'), BWP, [G4, id.B], 'ALREADY_BOOKED')
  await check(
    'late_cancel_booking',
    'Owner 代登A臨時取消',
    U('owner'),
    'select id, status from public.late_cancel_booking($1, $2)',
    [bA, '臨時有事'],
    'ok',
  )
  await check(
    'book_with_purchase',
    'A 臨時取消後重訂G4',
    U('A'),
    BWP,
    [G4, id.A],
    'LATE_CANCEL_NO_REBOOK',
  )
  await check(
    'book_with_purchase',
    'C 預約G4（佔第3名額：A臨時取消+B+C）',
    U('C'),
    BWP,
    [G4, id.C],
    'ok',
  )
  {
    const r = await q(
      'select status, public.slot_taken_count(id) taken, public.slot_active_count(id) active from availability_slots where id=$1',
      [G4],
    )
    obs.ok(
      'G4 狀態 booked、佔用 3、有效 2',
      JSON.stringify(r) === JSON.stringify([{ status: 'booked', taken: 3, active: 2 }]),
      JSON.stringify(r),
    )
  }
  await check(
    'book_with_purchase',
    'D 預約已滿G4（時段狀態=booked）',
    U('D'),
    BWP,
    [G4, id.D],
    'SLOT_UNAVAILABLE',
  )
  await q(`update availability_slots set status='pending' where id=$1`, [G4])
  await check(
    'book_with_purchase',
    'D 預約G4（人工把時段狀態改回 pending 以走到名額檢查）',
    U('D'),
    BWP,
    [G4, id.D],
    'SLOT_FULL',
  )
  // PURCHASE_EXPIRES_BEFORE_CLASS
  const G5 = await createSlot(db, id.tenant!, id.mOwner!, id.sv2!, 3 * 24 * 60)
  await q(`update customer_purchases set expires_at = now() + interval '1 day' where id=$1`, [
    id.p_D_sv2,
  ])
  await check(
    'book_with_purchase',
    'D 購買1天後到期、課在3天後',
    U('D'),
    BWP,
    [G5, id.D],
    'PURCHASE_EXPIRES_BEFORE_CLASS',
  )
  await check(
    'book_with_purchase',
    'D 指定購買、同上',
    U('D'),
    'select * from public.book_with_purchase($1, $2, null, $3)',
    [G5, id.D, id.p_D_sv2],
    'PURCHASE_EXPIRES_BEFORE_CLASS',
  )
})

describe('bfv2 P2 團班重訂與到期路徑（原 QR-A step2b，10 條）', () => {
  registerChecks(rec.results)
})

describe('bfv2 P2 團班重訂與到期路徑：附帶觀察', () => {
  registerChecks(obs.results)
})
