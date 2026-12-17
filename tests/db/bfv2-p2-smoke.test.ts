/**
 * 預約流程改版 v2 第 2 階段：17 支函式的冒煙檢查（原 QR-A step2_smoke.mjs，79 條）。
 *
 * 底：現行全部 migration（跳過第 2 階段 5 個檔）→ 跑第 1～3 份（資料表、預約函式、請假函式）→ 造資料 → 逐支函式呼叫。
 * 最後再跑第 4 份（資料轉換）兩次、第 1～4 份全部再跑一次（有資料的狀態下）。
 *
 * 流程一路往下跑、後面的檢查依賴前面造的資料，所以整段在載入時跑完並記下每一條結果，再逐條變成具名測試。
 * 「附帶觀察」是原腳本只印出來、沒有判定的數值；這裡照原腳本輸出的值加上判定。
 */
import { describe } from 'vitest'
import { P2_ALL, P2_DRAFTS } from './helpers/bfv2-p2'
import {
  ANON,
  createSlot,
  Recorder,
  registerChecks,
  seedBookingBasics,
  SERVICE,
  user,
  type CallResult,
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
  const SR = SERVICE
  const O = id.mOwner!
  const S = id.mStaff!
  const H = 60
  const D = 24 * 60
  const slot = (m: string, sv: string, off: number, dur = 30) =>
    createSlot(db, id.tenant!, m, sv, off, dur)

  const s: Record<string, string> = {}
  s.P1 = await slot(O, id.sv1!, 3 * D)
  s.P2 = await slot(O, id.sv1!, 4 * D)
  s.P3 = await slot(O, id.sv1!, 2 * H)
  s.P4 = await slot(O, id.sv1!, 5 * D)
  s.P5 = await slot(O, id.sv1!, 6 * D)
  s.P6 = await slot(O, id.sv1!, 10, 60)
  s.P7 = await slot(O, id.sv1!, 3 * H)
  s.P8 = await slot(O, id.sv1!, 7 * D)
  s.P9 = await slot(O, id.sv1!, 4 * H)
  s.P10 = await slot(O, id.sv1!, 5 * H)
  s.P11 = await slot(O, id.sv1!, 5 * D + 2 * H)
  s.G1 = await slot(O, id.sv2!, 5 * D + 4 * H)
  s.PR = await slot(O, id.sv1!, 4 * D + 2 * H)
  s.PX = await slot(O, id.sv1!, -60)
  s.PY = await slot(O, id.sv1!, 85, 25)
  s.PF = await slot(O, id.sv2!, 8 * D)
  s.PP = await slot(O, id.sv1!, -3 * D)
  s.G2 = await slot(S, id.sv2!, 2 * H)
  s.G3 = await slot(S, id.sv2!, 3 * H)
  s.S1 = await slot(S, id.sv1!, 3 * D)

  const BWP = 'select * from public.book_with_purchase($1, $2, null, null)'
  const bookId = (r: CallResult) => (r.ok ? r.rows[0]?.booking_id : null)
  const lrId = (r: CallResult) => (r.ok ? r.rows[0]?.id : null)
  const rowsOf = (r: CallResult) => (r.ok ? r.rows : undefined)
  const json = (x: unknown) => JSON.stringify(x)

  // ---- book_with_purchase
  const bA_P1 = bookId(
    await check('book_with_purchase', '學員A 預約一對一P1', U('A'), BWP, [s.P1, id.A], 'ok'),
  )
  await check('book_with_purchase', '學員A 重複預約P1', U('A'), BWP, [s.P1, id.A], 'ALREADY_BOOKED')
  // 一對一額滿後時段狀態已是 booked，函式先回 SLOT_UNAVAILABLE（既有行為，tests/integration/atomic-booking.test.ts 也這樣認定）；SLOT_FULL 的路徑由 bfv2-p2-rebook.test.ts 補測
  await check(
    'book_with_purchase',
    '學員B 預約已滿P1',
    U('B'),
    BWP,
    [s.P1, id.B],
    'SLOT_UNAVAILABLE',
  )
  await check('book_with_purchase', '學員A 替B預約', U('A'), BWP, [s.P1, id.B], 'FORBIDDEN')
  await check('book_with_purchase', 'anon 呼叫', ANON, BWP, [s.P1, id.A], 'permission denied')

  // ---- confirm_booking（直接造一筆待確認）
  const bB_P2 = (
    await q(
      `insert into public.bookings (tenant_id, slot_id, customer_id, service_id, status, purchase_id) values ($1,$2,$3,$4,'pending',$5) returning id`,
      [id.tenant, s.P2, id.B, id.sv1, id.p_B_sv1],
    )
  )[0].id
  await check(
    'confirm_booking',
    '學員A 確認別人的',
    U('A'),
    'select * from public.confirm_booking($1)',
    [bB_P2],
    'FORBIDDEN',
  )
  await check(
    'confirm_booking',
    'Owner 確認待確認',
    U('owner'),
    'select id, status from public.confirm_booking($1)',
    [bB_P2],
    'ok',
  )
  await check(
    'confirm_booking',
    'Owner 再確認一次',
    U('owner'),
    'select * from public.confirm_booking($1)',
    [bB_P2],
    'INVALID_STATE',
  )

  // ---- cancel_booking
  await check(
    'cancel_booking',
    '學員A 不填原因',
    U('A'),
    'select * from public.cancel_booking($1, null)',
    [bA_P1],
    'REASON_REQUIRED',
  )
  await check(
    'cancel_booking',
    '學員A 期限前取消P1',
    U('A'),
    'select id, status, cancel_category, class_disposition from public.cancel_booking($1, $2)',
    [bA_P1, '生病'],
    'ok',
  )
  {
    const used = (
      await q('select classes_used from customer_purchases where id=$1', [id.p_A_sv1])
    )[0].classes_used
    obs.ok('期限前取消後 p_A_sv1 classes_used = 0', used === 0, json(used))
  }
  const bB_S1 = bookId(
    await check('book_with_purchase', '學員B 預約助教時段S1', U('B'), BWP, [s.S1, id.B], 'ok'),
  )
  await check(
    'cancel_booking',
    '助教取消自己時段的預約',
    U('staff'),
    'select id, status, cancel_category, cancel_actor_role from public.cancel_booking($1, $2)',
    [bB_S1, '教練有事'],
    'ok',
  )

  // ---- late_cancel_booking
  const bA_P3 = bookId(
    await check(
      'book_with_purchase',
      '學員A 預約P3（2小時後、已過期限）',
      U('A'),
      BWP,
      [s.P3, id.A],
      'ok',
    ),
  )
  await check(
    'cancel_booking',
    '學員A 過期限取消',
    U('A'),
    'select * from public.cancel_booking($1, $2)',
    [bA_P3, '生病'],
    'PAST_CANCEL_DEADLINE',
  )
  await check(
    'late_cancel_booking',
    '助教代登',
    U('staff'),
    'select * from public.late_cancel_booking($1, $2)',
    [bA_P3, '臨時有事'],
    'FORBIDDEN',
  )
  await check(
    'late_cancel_booking',
    'Owner 代登臨時取消',
    U('owner'),
    'select id, status, cancel_category, class_disposition from public.late_cancel_booking($1, $2)',
    [bA_P3, '臨時有事'],
    'ok',
  )
  await check(
    'book_with_purchase',
    '學員A 臨時取消後重訂P3',
    U('A'),
    BWP,
    [s.P3, id.A],
    'LATE_CANCEL_NO_REBOOK',
  )
  {
    const r = await q(
      'select status, public.slot_taken_count(id) taken from availability_slots where id=$1',
      [s.P3],
    )
    obs.ok(
      'P3 slot status / taken = booked / 1',
      json(r) === json([{ status: 'booked', taken: 1 }]),
      json(r),
    )
  }

  // ---- group / formation
  const r1 = await check('book_with_purchase', '學員A 預約團班G1', U('A'), BWP, [s.G1, id.A], 'ok')
  const bA_G1 = bookId(r1)
  const r2 = await check(
    'book_with_purchase',
    '學員B 預約團班G1（達開班2人）',
    U('B'),
    BWP,
    [s.G1, id.B],
    'ok',
  )
  obs.ok(
    'slot_formed A/B = false / true',
    rowsOf(r1)?.[0]?.slot_formed === false && rowsOf(r2)?.[0]?.slot_formed === true,
    json([rowsOf(r1)?.[0]?.slot_formed, rowsOf(r2)?.[0]?.slot_formed]),
  )
  await check(
    'slot_formation_info',
    '學員A（有預約）',
    U('A'),
    'select * from public.slot_formation_info($1)',
    [s.G1],
    'ok',
  )
  const sfD = await check(
    'slot_formation_info',
    '學員D（無關）→ 空結果',
    U('D'),
    'select * from public.slot_formation_info($1)',
    [s.G1],
    'ok',
  )
  obs.ok(
    'slot_formation_info 學員D 拿到列數 = 0',
    rowsOf(sfD)?.length === 0,
    json(rowsOf(sfD)?.length),
  )
  await check(
    'slot_formation_info',
    'anon 呼叫',
    ANON,
    'select * from public.slot_formation_info($1)',
    [s.G1],
    'permission denied',
  )
  await check(
    'cancel_booking',
    '學員A 取消已成班G1（會低於開班）',
    U('A'),
    'select * from public.cancel_booking($1, $2)',
    [bA_G1, '生病'],
    'GROUP_MIN_LOCKED',
  )
  await check(
    'late_cancel_booking',
    'Owner 在期限前代登G1',
    U('owner'),
    'select * from public.late_cancel_booking($1, $2)',
    [bA_G1, 'x'],
    'NOT_IN_LATE_WINDOW',
  )

  // ---- reschedule_booking
  const bA_P4 = bookId(
    await check('book_with_purchase', '學員A 預約P4', U('A'), BWP, [s.P4, id.A], 'ok'),
  )
  const rr = await check(
    'reschedule_booking',
    '學員A 改期 P4→P5',
    U('A'),
    'select id, slot_id, status, rescheduled_from_booking_id from public.reschedule_booking($1, $2, null)',
    [bA_P4, s.P5],
    'ok',
  )
  const bA_P5 = rowsOf(rr)?.[0]?.id
  const bC_PR = (
    await q(
      `insert into public.bookings (tenant_id, slot_id, customer_id, service_id, status, purchase_id) values ($1,$2,$3,$4,'pending',$5) returning id`,
      [id.tenant, s.PR, id.C, id.sv1, id.p_C_sv1],
    )
  )[0].id
  await check(
    'reschedule_booking',
    '學員C 改期待確認',
    U('C'),
    'select * from public.reschedule_booking($1, $2, null)',
    [bC_PR, s.P8],
    'PENDING_CANNOT_RESCHEDULE',
  )
  await check(
    'reschedule_booking',
    '助教代改 Owner 時段的預約',
    U('staff'),
    'select * from public.reschedule_booking($1, $2, $3)',
    [bA_P5, s.P8, '調課'],
    'FORBIDDEN',
  )
  await check(
    'reschedule_booking',
    'Owner 代改不填原因',
    U('owner'),
    'select * from public.reschedule_booking($1, $2, null)',
    [bA_P5, s.P8],
    'REASON_REQUIRED',
  )
  {
    const ledger = await q(
      'select delta, reason_code from class_ledger where purchase_id=$1 order by created_at, delta',
      [id.p_A_sv1],
    )
    const want = [
      { delta: -1, reason_code: 'booking' },
      { delta: 1, reason_code: 'cancel_refund' },
      { delta: -1, reason_code: 'booking' },
      { delta: -1, reason_code: 'booking' },
      { delta: -1, reason_code: 'reschedule_in' },
      { delta: 1, reason_code: 'reschedule_out' },
    ]
    obs.ok(
      'p_A_sv1 堂數異動紀錄（預約、取消退回、預約、預約、改期轉入、改期轉出）',
      json(ledger) === json(want),
      json(ledger),
    )
  }

  // ---- close_slot
  await check(
    'close_slot',
    '助教關 Owner 的時段',
    U('staff'),
    'select * from public.close_slot($1, $2)',
    [s.P2, 'x'],
    'FORBIDDEN',
  )
  await check(
    'close_slot',
    'Owner 關P5不填原因',
    U('owner'),
    'select * from public.close_slot($1, null)',
    [s.P5],
    'REASON_REQUIRED',
  )
  await check(
    'close_slot',
    'Owner 關P5（有A的預約）',
    U('owner'),
    'select * from public.close_slot($1, $2)',
    [s.P5, '場地維修'],
    'ok',
  )
  await check(
    'close_slot',
    'Owner 再關一次P5',
    U('owner'),
    'select * from public.close_slot($1, $2)',
    [s.P5, '場地維修'],
    'SLOT_ALREADY_CLOSED',
  )
  {
    const r = await q(
      'select status, cancel_category, class_disposition from bookings where id=$1',
      [bA_P5],
    )
    obs.ok(
      'P5 預約 = 已取消／教練取消／退回',
      json(r) ===
        json([
          {
            status: 'cancelled',
            cancel_category: 'coach_cancelled',
            class_disposition: 'refunded',
          },
        ]),
      json(r),
    )
  }

  // ---- checkin_booking
  const bA_P6 = bookId(
    await check('book_with_purchase', '學員A 預約P6（10分鐘後）', U('A'), BWP, [s.P6, id.A], 'ok'),
  )
  await check(
    'checkin_booking',
    '學員B 替A簽到',
    U('B'),
    'select * from public.checkin_booking($1)',
    [bA_P6],
    'FORBIDDEN',
  )
  await check(
    'checkin_booking',
    '學員A 簽到P6',
    U('A'),
    'select * from public.checkin_booking($1)',
    [bA_P6],
    'ok',
  )
  await check(
    'checkin_booking',
    '學員A 重複簽到',
    U('A'),
    'select * from public.checkin_booking($1)',
    [bA_P6],
    'ALREADY_CHECKED_IN',
  )
  await check(
    'close_slot',
    'Owner 關已有人簽到的P6',
    U('owner'),
    'select * from public.close_slot($1, $2)',
    [s.P6, 'x'],
    'SLOT_HAS_ATTENDANCE',
  )

  // ---- auto_cancel_group_slot
  await check(
    'book_with_purchase',
    '學員A 預約團班G2（助教、2小時後）',
    U('A'),
    BWP,
    [s.G2, id.A],
    'ok',
  )
  await check(
    'auto_cancel_group_slot',
    '學員A（authenticated）呼叫',
    U('A'),
    'select * from public.auto_cancel_group_slot($1)',
    [s.G2],
    'permission denied',
  )
  await check(
    'auto_cancel_group_slot',
    'service_role 取消未成班G2',
    SR,
    'select * from public.auto_cancel_group_slot($1)',
    [s.G2],
    'ok',
  )
  const g1 = await check(
    'auto_cancel_group_slot',
    'service_role 對已成班G1 → 不取消',
    SR,
    'select * from public.auto_cancel_group_slot($1)',
    [s.G1],
    'ok',
  )
  {
    const g1s = await q(
      'select status, formed_at is not null formed from availability_slots where id=$1',
      [s.G1],
    )
    const g2s = await q('select status from availability_slots where id=$1', [s.G2])
    obs.ok(
      'G1 回傳 0 列、G1 仍是 pending 且已成班、G2 已取消',
      rowsOf(g1)?.length === 0 &&
        json(g1s) === json([{ status: 'pending', formed: true }]) &&
        json(g2s) === json([{ status: 'cancelled' }]),
      json({ rows: rowsOf(g1)?.length, g1s, g2s }),
    )
  }

  // ---- auto_cancel_unformed_slots
  await check(
    'book_with_purchase',
    '學員B 預約團班G3（助教、3小時後）',
    U('B'),
    BWP,
    [s.G3, id.B],
    'ok',
  )
  await check(
    'auto_cancel_unformed_slots',
    '學員B（authenticated）呼叫',
    U('B'),
    'select * from public.auto_cancel_unformed_slots()',
    [],
    'permission denied',
  )
  await check(
    'auto_cancel_unformed_slots',
    'service_role 呼叫',
    SR,
    'select * from public.auto_cancel_unformed_slots()',
    [],
    'ok',
  )
  {
    const r = await q('select status from availability_slots where id=$1', [s.G3])
    obs.ok('G3 已取消', json(r) === json([{ status: 'cancelled' }]), json(r))
  }

  // ---- leave: submit / withdraw（G1 團班鎖定路徑）
  const lr1 = lrId(
    await check(
      'submit_leave_request',
      '學員A G1（團班鎖定，未過期限）',
      U('A'),
      'select * from public.submit_leave_request($1, $2, null)',
      [bA_G1, '出差'],
      'ok',
    ),
  )
  await check(
    'submit_leave_request',
    '學員A 重送',
    U('A'),
    'select * from public.submit_leave_request($1, $2, null)',
    [bA_G1, '出差'],
    'LEAVE_ALREADY_PENDING',
  )
  await check(
    'withdraw_leave_request',
    '學員B 撤回A的',
    U('B'),
    'select * from public.withdraw_leave_request($1)',
    [lr1],
    'FORBIDDEN',
  )
  await check(
    'withdraw_leave_request',
    '學員A 撤回',
    U('A'),
    'select id, status, handled_by from public.withdraw_leave_request($1)',
    [lr1],
    'ok',
  )
  await check(
    'withdraw_leave_request',
    '學員A 再撤回',
    U('A'),
    'select * from public.withdraw_leave_request($1)',
    [lr1],
    'INVALID_STATE',
  )

  // approve_reschedule（P7 → P8）
  const bA_P7 = bookId(
    await check('book_with_purchase', '學員A 預約P7（3小時後）', U('A'), BWP, [s.P7, id.A], 'ok'),
  )
  await check(
    'submit_leave_request',
    '學員B 替A送',
    U('B'),
    'select * from public.submit_leave_request($1, $2, null)',
    [bA_P7, 'x'],
    'FORBIDDEN',
  )
  const lr2 = lrId(
    await check(
      'submit_leave_request',
      '學員A P7 過期限、附P8',
      U('A'),
      'select * from public.submit_leave_request($1, $2, $3)',
      [bA_P7, '發燒', s.P8],
      'ok',
    ),
  )
  await check(
    'resolve_leave_request',
    '助教處理 Owner 時段',
    U('staff'),
    'select * from public.resolve_leave_request($1, $2, null)',
    [lr2, 'approve_refund'],
    'FORBIDDEN',
  )
  await check(
    'resolve_leave_request',
    '無效決定',
    U('owner'),
    'select * from public.resolve_leave_request($1, $2, null)',
    [lr2, 'maybe'],
    'INVALID_DECISION',
  )
  await check(
    'resolve_leave_request',
    'Owner 同意改期',
    U('owner'),
    'select id, status, handled_by is not null handled from public.resolve_leave_request($1, $2, null)',
    [lr2, 'approve_reschedule'],
    'ok',
  )
  const bA_P8 = (
    await q(`select id from bookings where slot_id=$1 and customer_id=$2 and status='confirmed'`, [
      s.P8,
      id.A,
    ])
  )[0]?.id
  {
    const old = await q(
      'select status, cancel_category, class_disposition from bookings where id=$1',
      [bA_P7],
    )
    obs.ok(
      '同意改期：A 在 P8 有新預約、P7 舊預約＝已取消／改期／轉移',
      !!bA_P8 &&
        json(old) ===
          json([
            {
              status: 'cancelled',
              cancel_category: 'rescheduled',
              class_disposition: 'transferred',
            },
          ]),
      json({ bA_P8, old }),
    )
  }
  await check(
    'checkin_booking',
    '學員A 7天後的課太早簽到',
    U('A'),
    'select * from public.checkin_booking($1)',
    [bA_P8],
    'CHECKIN_TOO_EARLY',
  )

  // approve_refund（P9）
  const bB_P9 = bookId(
    await check('book_with_purchase', '學員B 預約P9', U('B'), BWP, [s.P9, id.B], 'ok'),
  )
  const lr3 = lrId(
    await check(
      'submit_leave_request',
      '學員B P9 不附時段',
      U('B'),
      'select * from public.submit_leave_request($1, $2, null)',
      [bB_P9, '家裡有事'],
      'ok',
    ),
  )
  await check(
    'resolve_leave_request',
    'Owner 同意改期但沒附時段',
    U('owner'),
    'select * from public.resolve_leave_request($1, $2, null)',
    [lr3, 'approve_reschedule'],
    'LEAVE_NO_SLOT',
  )
  await check(
    'resolve_leave_request',
    'Owner 不同意沒寫說明',
    U('owner'),
    'select * from public.resolve_leave_request($1, $2, null)',
    [lr3, 'reject'],
    'REASON_REQUIRED',
  )
  await check(
    'resolve_leave_request',
    'Owner 同意退回',
    U('owner'),
    'select id, status from public.resolve_leave_request($1, $2, null)',
    [lr3, 'approve_refund'],
    'ok',
  )
  {
    const r = await q(
      'select status, cancel_category, leave_source, class_disposition from bookings where id=$1',
      [bB_P9],
    )
    obs.ok(
      'P9 預約＝已取消／請假／學員申請／退回',
      json(r) ===
        json([
          {
            status: 'cancelled',
            cancel_category: 'leave',
            leave_source: 'request',
            class_disposition: 'refunded',
          },
        ]),
      json(r),
    )
  }

  // reject（P10）
  const bC_P10 = bookId(
    await check('book_with_purchase', '學員C 預約P10', U('C'), BWP, [s.P10, id.C], 'ok'),
  )
  const lr4 = lrId(
    await check(
      'submit_leave_request',
      '學員C P10',
      U('C'),
      'select * from public.submit_leave_request($1, $2, null)',
      [bC_P10, '加班'],
      'ok',
    ),
  )
  await check(
    'resolve_leave_request',
    'Owner 不同意（有說明）',
    U('owner'),
    'select id, status, handle_note from public.resolve_leave_request($1, $2, $3)',
    [lr4, 'reject', '這週無法補課'],
    'ok',
  )
  await check(
    'submit_leave_request',
    '學員C 被拒後重送',
    U('C'),
    'select * from public.submit_leave_request($1, $2, null)',
    [bC_P10, '加班'],
    'LEAVE_ALREADY_REJECTED',
  )

  // LEAVE_NOT_NEEDED + 補堂（P11）
  const bD_P11 = bookId(
    await check('book_with_purchase', '學員D 預約P11（5天後）', U('D'), BWP, [s.P11, id.D], 'ok'),
  )
  await check(
    'submit_leave_request',
    '學員D 未過期限也非團班',
    U('D'),
    'select * from public.submit_leave_request($1, $2, null)',
    [bD_P11, 'x'],
    'LEAVE_NOT_NEEDED',
  )
  await q(`update customer_purchases set expires_at = now() - interval '1 day' where id = $1`, [
    id.p_D_sv1,
  ])
  const usedBefore = (
    await q('select classes_used from customer_purchases where id=$1', [id.p_D_sv1])
  )[0].classes_used
  await check(
    'cancel_booking→refund_class',
    '學員D 取消（原購買已過期→補堂）',
    U('D'),
    'select id, status, class_disposition from public.cancel_booking($1, $2)',
    [bD_P11, '生病'],
    'ok',
  )
  {
    const usedAfter = (
      await q('select classes_used from customer_purchases where id=$1', [id.p_D_sv1])
    )[0].classes_used
    obs.ok(
      '原購買已過期時取消：原購買 classes_used 不變（1 → 1）',
      usedBefore === 1 && usedAfter === 1,
      json([usedBefore, usedAfter]),
    )
    const makeup = await q(
      `select origin, classes_total, classes_used, approval_status, round(extract(epoch from expires_at - now())/86400) days_left, source_booking_id = $1 src_ok from customer_purchases where source_booking_id = $1`,
      [bD_P11],
    )
    obs.ok(
      '補堂：1 堂、未用、已確認、30 天後到期、來源是這筆預約',
      makeup.length === 1 &&
        makeup[0].origin === 'makeup' &&
        makeup[0].classes_total === 1 &&
        makeup[0].classes_used === 0 &&
        makeup[0].approval_status === 'confirmed' &&
        Number(makeup[0].days_left) === 30 &&
        makeup[0].src_ok === true,
      json(makeup),
    )
    const log = await q(
      `select event, actor_role, detail->>'refund_result' rr from activity_log where booking_id=$1 order by created_at`,
      [bD_P11],
    )
    obs.ok(
      '補堂的歷程：預約建立、發補堂、預約取消（退回方式＝補堂）',
      json(log) ===
        json([
          { event: 'booking.created', actor_role: 'customer', rr: null },
          { event: 'purchase.makeup_issued', actor_role: 'system', rr: null },
          { event: 'booking.cancelled', actor_role: 'customer', rr: 'makeup' },
        ]),
      json(log),
    )
  }
  await q(`update customer_purchases set expires_at = now() + interval '60 days' where id = $1`, [
    id.p_D_sv1,
  ])

  // ---- expire_leave_requests（過去的時段，直接造資料）
  const bD_PX = (
    await q(
      `insert into public.bookings (tenant_id, slot_id, customer_id, service_id, status, purchase_id) values ($1,$2,$3,$4,'confirmed',$5) returning id`,
      [id.tenant, s.PX, id.D, id.sv1, id.p_D_sv1],
    )
  )[0].id
  await q(
    `insert into public.leave_requests (tenant_id, booking_id, customer_id, reason) values ($1,$2,$3,'過去的申請')`,
    [id.tenant, bD_PX, id.D],
  )
  await check(
    'expire_leave_requests',
    '學員D（authenticated）呼叫',
    U('D'),
    'select * from public.expire_leave_requests()',
    [],
    'permission denied',
  )
  await check(
    'expire_leave_requests',
    'service_role 呼叫',
    SR,
    'select * from public.expire_leave_requests()',
    [],
    'ok',
  )

  // ---- leave_requests_due_reminder
  const bD_PY = bookId(
    await check('book_with_purchase', '學員D 預約PY（90分鐘後）', U('D'), BWP, [s.PY, id.D], 'ok'),
  )
  const lr5 = lrId(
    await check(
      'submit_leave_request',
      '學員D PY',
      U('D'),
      'select * from public.submit_leave_request($1, $2, null)',
      [bD_PY, '塞車'],
      'ok',
    ),
  )
  await q(`update leave_requests set created_at = now() - interval '1 day' where id=$1`, [lr5])
  await check(
    'leave_requests_due_reminder',
    '學員D（authenticated）呼叫',
    U('D'),
    'select * from public.leave_requests_due_reminder()',
    [],
    'permission denied',
  )
  await check(
    'leave_requests_due_reminder',
    'service_role 第1次',
    SR,
    'select * from public.leave_requests_due_reminder()',
    [],
    'ok',
  )
  const rem2 = await check(
    'leave_requests_due_reminder',
    'service_role 第2次（應0列）',
    SR,
    'select * from public.leave_requests_due_reminder()',
    [],
    'ok',
  )
  obs.ok('請假提醒第 2 次列數 = 0', rowsOf(rem2)?.length === 0, json(rowsOf(rem2)?.length))

  // ---- void_pending_substitution
  await check(
    'void_pending_substitution',
    '學員A（authenticated）呼叫',
    U('A'),
    'select public.void_pending_substitution($1, null, $2)',
    [s.P1, 'slot_closed'],
    'permission denied',
  )
  await check(
    'void_pending_substitution',
    'service_role 呼叫',
    SR,
    'select public.void_pending_substitution($1, null, $2)',
    [s.P1, 'slot_closed'],
    'ok',
  )
  // 簽到讓審核中請假失效（PY 90 分鐘後開課 → 太早；只檢查 void_pending_leave 由取消觸發）
  await check(
    'cancel_booking',
    'Owner 取消D的PY（有審核中請假→失效）',
    U('owner'),
    'select id, status from public.cancel_booking($1, $2)',
    [bD_PY, '教練生病'],
    'ok',
  )
  {
    const r = await q('select status, handled_by_system from leave_requests where id=$1', [lr5])
    obs.ok(
      '取消預約後審核中的請假＝失效、系統處理',
      json(r) === json([{ status: 'void', handled_by_system: true }]),
      json(r),
    )
  }

  // ---- 第 4 份：資料轉換
  const bD_PF = (
    await q(
      `insert into public.bookings (tenant_id, slot_id, customer_id, service_id, status, purchase_id) values ($1,$2,$3,$4,'pending',$5) returning id`,
      [id.tenant, s.PF, id.D, id.sv2, id.p_D_sv2],
    )
  )[0].id
  await q(`update customer_purchases set classes_used = classes_used + 1 where id=$1`, [id.p_D_sv2])
  const bC_PP = (
    await q(
      `insert into public.bookings (tenant_id, slot_id, customer_id, service_id, status, purchase_id) values ($1,$2,$3,$4,'pending',$5) returning id`,
      [id.tenant, s.PP, id.C, id.sv1, id.p_C_sv1],
    )
  )[0].id
  await q(`update customer_purchases set classes_used = classes_used + 1 where id=$1`, [id.p_C_sv1])
  {
    const pend = await q(
      `select b.id, b.status, s.start_at > now() future from bookings b join availability_slots s on s.id=b.slot_id where b.status='pending'`,
    )
    obs.ok(
      '資料轉換前：待確認 3 筆（未來 2、已過 1）',
      pend.length === 3 && pend.filter((x) => x.future).length === 2,
      json(pend),
    )
  }
  const cUsedBefore = (
    await q('select classes_used from customer_purchases where id=$1', [id.p_C_sv1])
  )[0].classes_used
  const d4a = await runMigrationFile(db, P2_DRAFTS[3])
  obs.ok('第 4 份第 1 次（有資料）執行成功', d4a.ok, json(d4a.error))
  {
    const pf = await q('select status from bookings where id=$1', [bD_PF])
    const pp = await q(
      'select status, cancel_category, cancel_actor_role, class_disposition, cancel_reason from bookings where id=$1',
      [bC_PP],
    )
    obs.ok(
      '資料轉換：未來的待確認 PF → 已確認',
      json(pf) === json([{ status: 'confirmed' }]),
      json(pf),
    )
    obs.ok(
      '資料轉換：已過的待確認 PP → 人數不足（系統）取消、退回',
      json(pp) ===
        json([
          {
            status: 'cancelled',
            cancel_category: 'under_min',
            cancel_actor_role: 'system',
            class_disposition: 'refunded',
            cancel_reason: '改版前未成班、當時未被自動取消，系統補取消',
          },
        ]),
      json(pp),
    )
    const cUsedAfter = (
      await q('select classes_used from customer_purchases where id=$1', [id.p_C_sv1])
    )[0].classes_used
    obs.ok(
      '資料轉換：C 的購買 classes_used 2 → 1',
      cUsedBefore === 2 && cUsedAfter === 1,
      json([cUsedBefore, cUsedAfter]),
    )
    const notes = await q(
      `select user_id = $1 d, user_id = $2 c, title from notification_log where channel='in_app' order by title, (user_id = $1)`,
      [id.D, id.C],
    )
    obs.ok(
      '資料轉換：站內通知 3 筆（C 取消 1、C 確認 1、D 確認 1）',
      json(notes) ===
        json([
          { d: false, c: true, title: '預約已取消' },
          { d: false, c: true, title: '預約已確認' },
          { d: true, c: false, title: '預約已確認' },
        ]),
      json(notes),
    )
    const marks = await q(`select key from platform_settings where key like 'bfv2%' order by key`)
    obs.ok(
      '資料轉換：記號 bfv2_p2_converted_at、bfv2_p2_stale_pending_cleaned_at',
      json(marks) ===
        json([{ key: 'bfv2_p2_converted_at' }, { key: 'bfv2_p2_stale_pending_cleaned_at' }]),
      json(marks),
    )
  }
  const cnt = async () =>
    json(
      await q(
        `select (select count(*) from notification_log) n, (select count(*) from activity_log) a, (select count(*) from bookings where status='pending') p`,
      ),
    )
  const before2 = await cnt()
  const d4b = await runMigrationFile(db, P2_DRAFTS[3])
  const after2 = await cnt()
  obs.ok(
    '第 4 份第 2 次：執行成功、通知／歷程／待確認數量不變',
    d4b.ok && before2 === after2,
    json({ err: d4b.error, before2, after2 }),
  )

  // ---- 有資料的狀態下，第 1～4 份再全跑一遍
  for (const d of P2_DRAFTS) {
    const r = await runMigrationFile(db, d)
    obs.ok(`有資料的狀態下再跑：${d} 執行成功`, r.ok, json(r.error))
  }
  {
    const r = await q('select formed_at is not null f from availability_slots where id=$1', [s.G1])
    obs.ok('再跑之後 G1 仍有成班時間', json(r) === json([{ f: true }]), json(r))
  }
})

describe('bfv2 P2 冒煙檢查（原 QR-A step2，79 條）', () => {
  registerChecks(rec.results)
})

describe('bfv2 P2 冒煙檢查：附帶觀察（原腳本只印出的數值）', () => {
  registerChecks(obs.results)
})
