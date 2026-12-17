/**
 * 預約流程改版 v2 第 2 階段：只跑第 1 份（資料表）、還沒跑第 2～4 份時，現行（舊）函式照常可用
 * （原 QR-A step3_compat_6a.mjs，9 條；舊版預約若是待確認，會多 1～2 條「Owner 確認」）。
 *
 * 底：現行全部 migration（跳過第 2 階段 5 個檔）→ 只跑第 1 份 → 造資料。
 */
import { describe } from 'vitest'
import { P2, P2_ALL } from './helpers/bfv2-p2'
import {
  ANON,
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

/** 原 QR-A 輸出的現行函式簽章與回傳型別（只跑第 1 份時不應改變） */
const EXPECTED_SIGNATURES: Record<string, { sig: string; res: string }> = {
  book_with_purchase: {
    sig: 'book_with_purchase(uuid,uuid,text,uuid)',
    res: 'TABLE(booking_id uuid, auto_confirmed boolean)',
  },
  cancel_booking: { sig: 'cancel_booking(uuid,text)', res: 'bookings' },
  reschedule_booking: { sig: 'reschedule_booking(uuid,uuid,text)', res: 'bookings' },
  checkin_booking: {
    sig: 'checkin_booking(uuid)',
    res: 'TABLE(booking_id uuid, checked_in_at timestamp with time zone)',
  },
  public_bookable_slots: {
    sig: 'public_bookable_slots(uuid,uuid,timestamp with time zone,timestamp with time zone)',
    res: 'TABLE(id uuid, start_at timestamp with time zone, end_at timestamp with time zone, max_capacity integer, taken integer)',
  },
}

await rec.run(async () => {
  const d1 = await runMigrationFile(db, P2.tables)
  obs.ok(`只跑第 1 份：${P2.tables} 執行成功`, d1.ok, JSON.stringify(d1.error))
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

  for (const [f, want] of Object.entries(EXPECTED_SIGNATURES)) {
    const r = await q(
      `select p.oid::regprocedure::text sig, pg_get_function_result(p.oid) res from pg_proc p where proname=$1 and pronamespace='public'::regnamespace`,
      [f],
    )
    obs.ok(
      `現行函式簽章不變：${want.sig} → ${want.res}`,
      JSON.stringify(r) === JSON.stringify([want]),
      JSON.stringify(r),
    )
  }

  const D = 24 * 60
  const P1 = await createSlot(db, id.tenant!, id.mOwner!, id.sv1!, 3 * D)
  const P2s = await createSlot(db, id.tenant!, id.mOwner!, id.sv1!, 4 * D)
  const P3 = await createSlot(db, id.tenant!, id.mOwner!, id.sv1!, 10, 60)
  const G1 = await createSlot(db, id.tenant!, id.mOwner!, id.sv2!, 5 * D)
  const BWP = 'select * from public.book_with_purchase($1, $2, null, null)'
  const r1 = await check('book_with_purchase(舊)', 'A 預約一對一P1', U('A'), BWP, [P1, id.A], 'ok')
  const b1 = r1.ok ? r1.rows[0]?.booking_id : undefined
  await check('book_with_purchase(舊)', 'A 預約團班G1', U('A'), BWP, [G1, id.A], 'ok')
  await check('book_with_purchase(舊)', 'B 預約團班G1', U('B'), BWP, [G1, id.B], 'ok')
  {
    const bs = await q('select status from bookings where slot_id=$1', [G1])
    const fa = await q('select formed_at from availability_slots where id=$1', [G1])
    obs.ok(
      '舊函式：G1 兩筆都已確認、沒有成班時間',
      JSON.stringify(bs) === JSON.stringify([{ status: 'confirmed' }, { status: 'confirmed' }]) &&
        JSON.stringify(fa) === JSON.stringify([{ formed_at: null }]),
      JSON.stringify({ bs, fa }),
    )
  }
  // 舊版一對一預約可能是待確認，先由 Owner 確認才能改期/簽到
  {
    const st = await q('select status from bookings where id=$1', [b1])
    obs.ok(
      '舊函式：P1 預約直接是已確認',
      JSON.stringify(st) === JSON.stringify([{ status: 'confirmed' }]),
      JSON.stringify(st),
    )
  }
  if ((await q('select status from bookings where id=$1', [b1]))[0].status === 'pending')
    await check(
      'confirm_booking(舊)',
      'Owner 確認P1',
      U('owner'),
      'select id, status from public.confirm_booking($1)',
      [b1],
      'ok',
    )
  const rr = await check(
    'reschedule_booking(舊)',
    'A 改期 P1→P2',
    U('A'),
    'select id, slot_id, status from public.reschedule_booking($1, $2, null)',
    [b1, P2s],
    'ok',
  )
  const b2 = rr.ok ? rr.rows[0]?.id : undefined
  await check(
    'cancel_booking(舊)',
    'A 取消P2',
    U('A'),
    'select id, status, cancel_category from public.cancel_booking($1, $2)',
    [b2, '生病'],
    'ok',
  )
  const r3 = await check(
    'book_with_purchase(舊)',
    'A 預約P3（10分鐘後）',
    U('A'),
    BWP,
    [P3, id.A],
    'ok',
  )
  const b3 = r3.ok ? r3.rows[0]?.booking_id : undefined
  if ((await q('select status from bookings where id=$1', [b3]))[0].status === 'pending')
    await check(
      'confirm_booking(舊)',
      'Owner 確認P3',
      U('owner'),
      'select id, status from public.confirm_booking($1)',
      [b3],
      'ok',
    )
  await check(
    'checkin_booking(舊)',
    'A 簽到P3',
    U('A'),
    'select * from public.checkin_booking($1)',
    [b3],
    'ok',
  )
  await check(
    'public_bookable_slots(舊)',
    'anon 查一對一',
    ANON,
    `select * from public.public_bookable_slots($1, $2, now(), now() + interval '30 days')`,
    [id.tenant, id.sv1],
    'ok',
  )
  await check(
    'public_bookable_slots(舊)',
    'anon 查團班',
    ANON,
    `select * from public.public_bookable_slots($1, $2, now(), now() + interval '30 days')`,
    [id.tenant, id.sv2],
    'ok',
  )
})

describe('bfv2 P2 只跑資料表時舊函式照常（原 QR-A step3，9 條）', () => {
  registerChecks(rec.results)
})

describe('bfv2 P2 只跑資料表時舊函式照常：附帶觀察', () => {
  registerChecks(obs.results)
})
