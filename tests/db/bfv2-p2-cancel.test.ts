/**
 * 預約流程改版 v2 第 2 階段：取消、改期、學員臨時取消、關閉時段（計畫任務 13、14；Review Focus 第 1、2、4 點）。
 *
 * 規格 §3.2（取消類別與堂數處理）、§6.2（團班門檻）、§7（時間三段：「剛好等於取消期限」算期限之前）、
 * §7.1（改期）、§7.3（教練取消、學員臨時取消續佔名額、關閉時段）、§20 補充。
 * 時間臨界值用 callAt：在同一個交易裡把取消期限設成 now()／now() − 1 秒再呼叫函式，函式看到的 now() 完全相同。
 */
import { describe } from 'vitest'
import { bootP2, FN } from './helpers/bfv2-p2'
import { ANON, createSlot, registerChecks, type Row } from './helpers/harness'

const c = await bootP2()
const { id, U, ok, err, at, eq, q } = c

const LONG = 'x'.repeat(501)
const ZERO = '00000000-0000-0000-0000-000000000000'
/** 取消紀錄四欄：狀態、類別、堂數處理、取消人身分 */
const rec4 = (b: Row) =>
  b ? [b.status, b.cancel_category, b.class_disposition, b.cancel_actor_role] : null

await c.rec.run(async () => {
  const cancelLog = async (bid: string) =>
    await q(
      `select actor_role, detail->>'category' cat, detail->>'disposition' disp, detail->>'refund_result' rr,
              detail->>'class_returned' returned, detail->>'via' via
         from public.activity_log where booking_id = $1 and event = 'booking.cancelled'`,
      [bid],
    )

  // =========================================================================
  // 一、每一種取消：類別、堂數處理、明細、已用堂數
  // =========================================================================
  // 1. 學員取消（期限前）
  {
    const s = await c.far('mOwner', 'sv1')
    const b = await c.book('A', s, '預約（學員取消用）')
    await ok('cancel_booking', '學員A 期限前取消', U('A'), FN.cancel, [b, '生病'])
    eq('學員取消：已取消／學員取消／退回／學員', rec4(await c.booking(b)), [
      'cancelled',
      'customer',
      'refunded',
      'customer',
    ])
    eq(
      '學員取消：取消人＝學員A、原因＝生病',
      [(await c.booking(b)).cancelled_by, (await c.booking(b)).cancel_reason],
      [id.A, '生病'],
    )
    eq('學員取消：明細 2 筆（−1 booking、+1 cancel_refund），加總 0', await c.ledgerOf(b), [
      { delta: -1, reason_code: 'booking' },
      { delta: 1, reason_code: 'cancel_refund' },
    ])
    eq('學員取消：已用堂數回到 0', await c.used(id.p_A_sv1!), 0)
    eq('學員取消：歷程 booking.cancelled（退回方式＝returned）', await cancelLog(b), [
      {
        actor_role: 'customer',
        cat: 'customer',
        disp: 'refunded',
        rr: 'returned',
        returned: 'true',
        via: null,
      },
    ])
    const sr = await c.slotRow(s)
    eq('學員取消：時段釋出（available、佔用 0）', [sr.status, sr.taken], ['available', 0])
  }
  // 2. 教練取消（Owner）
  {
    const s = await c.far('mOwner', 'sv1')
    const b = await c.book('B', s, '預約（Owner 取消用）')
    await ok('cancel_booking', 'Owner 取消學員B', U('owner'), FN.cancel, [b, '教練有事'])
    eq('Owner 取消：已取消／教練取消／退回／owner', rec4(await c.booking(b)), [
      'cancelled',
      'coach_cancelled',
      'refunded',
      'owner',
    ])
    eq('Owner 取消：取消人＝Owner', (await c.booking(b)).cancelled_by, id.owner)
    eq(
      'Owner 取消：明細加總 0、已用堂數回到 0',
      [
        (await c.ledgerOf(b)).reduce((a: number, x: Row) => a + x.delta, 0),
        await c.used(id.p_B_sv1!),
      ],
      [0, 0],
    )
  }
  // 3. 教練取消（助教，自己的時段）
  {
    const s = await c.far('mStaff', 'sv1')
    const b = await c.book('C', s, '預約助教時段（助教取消用）')
    await ok('cancel_booking', '助教取消自己時段的學員C', U('staff'), FN.cancel, [b, '教練有事'])
    eq('助教取消：已取消／教練取消／退回／staff', rec4(await c.booking(b)), [
      'cancelled',
      'coach_cancelled',
      'refunded',
      'staff',
    ])
    eq('助教取消：已用堂數回到 0', await c.used(id.p_C_sv1!), 0)
  }
  // 4. 教練拒絕（待確認，以管理者身分造）
  {
    const s = await c.far('mOwner', 'sv1')
    const b = await c.insertBooking('pending', s, 'D')
    await ok('cancel_booking', 'Owner 拒絕學員D 的待確認', U('owner'), FN.cancel, [b, '時間不行'])
    eq('教練拒絕：已取消／教練拒絕／退回／owner', rec4(await c.booking(b)), [
      'cancelled',
      'coach_rejected',
      'refunded',
      'owner',
    ])
    eq(
      '教練拒絕：明細 −1、+1，已用堂數回到 0',
      [await c.ledgerOf(b), await c.used(id.p_D_sv1!)],
      [
        [
          { delta: -1, reason_code: 'booking' },
          { delta: 1, reason_code: 'cancel_refund' },
        ],
        0,
      ],
    )
  }
  // 5. 學員取消待確認：已過取消期限也可以（計畫 T13-3）
  {
    const s = await c.soon('mOwner', 'sv1')
    const b = await c.insertBooking('pending', s, 'E')
    await ok('cancel_booking', '學員E 取消待確認（已過取消期限）', U('E'), FN.cancel, [b, '工作'])
    eq('學員取消待確認：已取消／學員取消／退回', rec4(await c.booking(b)), [
      'cancelled',
      'customer',
      'refunded',
      'customer',
    ])
    eq('學員取消待確認：已用堂數回到 0', await c.used(id.p_E_sv1!), 0)
  }
  // 6. 學員臨時取消（教練代登）：不退回、續佔名額
  const sLate = await c.soon('mOwner', 'sv1')
  const bLate = await c.book('F', sLate, '預約一對一（已過取消期限）')
  {
    const ledgerBefore = await c.ledgerOf(bLate)
    await ok('late_cancel_booking', 'Owner 代登學員F 臨時取消', U('owner'), FN.late, [
      bLate,
      '臨時有事',
    ])
    eq('臨時取消：已取消／學員臨時取消／不退回／owner', rec4(await c.booking(bLate)), [
      'cancelled',
      'late_cancel',
      'forfeited',
      'owner',
    ])
    eq(
      '臨時取消：沒有新明細（只有原本的 −1）',
      [ledgerBefore, await c.ledgerOf(bLate)],
      [[{ delta: -1, reason_code: 'booking' }], [{ delta: -1, reason_code: 'booking' }]],
    )
    eq('臨時取消：已用堂數仍是 1（不退回）', await c.used(id.p_F_sv1!), 1)
    eq('臨時取消：歷程 class_returned＝false', await cancelLog(bLate), [
      {
        actor_role: 'owner',
        cat: 'late_cancel',
        disp: 'forfeited',
        rr: null,
        returned: 'false',
        via: null,
      },
    ])
    const sr = await c.slotRow(sLate)
    eq('臨時取消（一對一）：時段仍額滿 booked、佔用 1', [sr.status, sr.taken], ['booked', 1])
    const pub = await ok(
      'public_bookable_slots',
      '未登入查一對一（臨時取消的時段不該出現）',
      ANON,
      `select id from public.public_bookable_slots($1, $2, now(), now() + interval '30 days')`,
      [id.tenant, id.sv1],
    )
    c.rec.ok(
      '臨時取消（一對一）：公開頁查不到這個時段',
      !pub.some((x) => x.id === sLate),
      JSON.stringify(pub),
    )
    await err(
      'book_with_purchase',
      '學員G 預約被臨時取消佔住的一對一',
      U('G'),
      FN.book,
      [sLate, id.G],
      'SLOT_UNAVAILABLE',
    )
    await err(
      'book_with_purchase',
      '學員F 自己重訂',
      U('F'),
      FN.book,
      [sLate, id.F],
      'LATE_CANCEL_NO_REBOOK',
    )
  }
  // 7. 關閉時段：2 筆已確認 → 兩筆都教練取消、退回、同一原因
  {
    const s = await c.far('mOwner', 'sv2')
    const bG = await c.book('G', s, '預約團班（關閉時段用）')
    const bH = await c.book('H', s, '預約團班（關閉時段用）')
    const rows = await ok('close_slot', 'Owner 關閉有 2 筆預約的團班', U('owner'), FN.close, [
      s,
      '場地維修',
    ])
    eq(
      '關閉時段：回傳 2 筆被取消的預約',
      rows.map((x) => x.cancelled_booking_id).sort(),
      [bG, bH].sort(),
    )
    for (const [n, b, p] of [
      ['G', bG, id.p_G_sv2],
      ['H', bH, id.p_H_sv2],
    ] as const) {
      eq(
        `關閉時段：學員${n} 已取消／教練取消／退回／owner、原因＝場地維修`,
        [...(rec4(await c.booking(b!)) ?? []), (await c.booking(b!)).cancel_reason],
        ['cancelled', 'coach_cancelled', 'refunded', 'owner', '場地維修'],
      )
      eq(
        `關閉時段：學員${n} 明細加總 0、已用堂數 0`,
        [(await c.ledgerOf(b!)).reduce((a: number, x: Row) => a + x.delta, 0), await c.used(p!)],
        [0, 0],
      )
      eq(
        `關閉時段：學員${n} 的取消歷程 via＝slot_closed`,
        (await cancelLog(b!)).map((x) => x.via),
        ['slot_closed'],
      )
    }
    eq('關閉時段：時段 cancelled', (await c.slotRow(s)).status, 'cancelled')
    eq(
      '關閉時段：歷程 slot.closed 一筆（cause＝coach、取消 2 筆、原因＝場地維修）',
      await q(
        `select actor_role, reason, detail->>'cause' cause, detail->>'cancelled_bookings' n
           from public.activity_log where subject_id = $1 and event = 'slot.closed'`,
        [s],
      ),
      [{ actor_role: 'owner', reason: '場地維修', cause: 'coach', n: '2' }],
    )
  }
  // 8. 學員自己改期
  {
    const s0 = await c.far('mOwner', 'sv1')
    const s1 = await c.far('mOwner', 'sv1')
    const b = await c.book('A', s0, '預約（改期用）')
    const usedBefore = await c.used(id.p_A_sv1!)
    const nb = (
      await ok('reschedule_booking', '學員A 自己改期（不填原因）', U('A'), FN.reschedule, [
        b,
        s1,
        null,
      ])
    )[0]?.id
    eq('改期：舊預約 已取消／改期／轉到新預約／學員', rec4(await c.booking(b)), [
      'cancelled',
      'rescheduled',
      'transferred',
      'customer',
    ])
    const n = await c.booking(nb)
    eq(
      '改期：新預約 已確認、在新時段、記錄由哪一筆改期而來',
      [n?.status, n?.slot_id, n?.rescheduled_from_booking_id],
      ['confirmed', s1, b],
    )
    eq('改期：舊預約明細 −1 booking、+1 reschedule_out', await c.ledgerOf(b), [
      { delta: -1, reason_code: 'booking' },
      { delta: 1, reason_code: 'reschedule_out' },
    ])
    eq('改期：新預約明細 −1 reschedule_in', await c.ledgerOf(nb), [
      { delta: -1, reason_code: 'reschedule_in' },
    ])
    eq('改期：已用堂數不變', await c.used(id.p_A_sv1!), usedBefore)
    eq(
      '改期：新預約的取消期限＝新時段開課 − 24 小時',
      (
        await q(
          `select b.cancel_deadline_at = s.start_at - interval '24 hours' ok
             from public.bookings b join public.availability_slots s on s.id = b.slot_id where b.id = $1`,
          [nb],
        )
      )[0]?.ok,
      true,
    )
    eq(
      '改期：歷程舊、新各一筆並互相連結（via＝direct）',
      await q(
        `select event, coalesce(detail->>'to_booking_id', detail->>'from_booking_id') link, detail->>'via' via
           from public.activity_log where booking_id in ($1, $2) and event like 'booking.rescheduled_%' order by event`,
        [b, nb],
      ),
      [
        { event: 'booking.rescheduled_in', link: b, via: 'direct' },
        { event: 'booking.rescheduled_out', link: nb, via: 'direct' },
      ],
    )
    eq(
      '改期：舊時段 available、新時段 booked',
      [(await c.slotRow(s0)).status, (await c.slotRow(s1)).status],
      ['available', 'booked'],
    )
  }

  // =========================================================================
  // 二、Review Focus 1：剛好等於取消期限算期限之前
  // =========================================================================
  const setDeadline = (b: string, expr: string) =>
    [`update public.bookings set cancel_deadline_at = ${expr} where id = $1`, [b]] as const
  {
    const b1 = await c.book('B', await c.far('mOwner', 'sv1'), '預約（期限臨界值：取消）')
    await at(
      'cancel_booking',
      '學員B 取消：取消期限＝現在（剛好等於 → 可取消）',
      U('B'),
      [setDeadline(b1, 'now()')],
      FN.cancel,
      [b1, '生病'],
      'ok',
    )
    eq('剛好等於期限取消：學員取消、退回', rec4(await c.booking(b1)), [
      'cancelled',
      'customer',
      'refunded',
      'customer',
    ])
    const b2 = await c.book('C', await c.far('mOwner', 'sv1'), '預約（期限臨界值：多 1 秒）')
    await at(
      'cancel_booking',
      '學員C 取消：取消期限＝現在 − 1 秒（多 1 秒 → 擋）',
      U('C'),
      [setDeadline(b2, "now() - interval '1 second'")],
      FN.cancel,
      [b2, '生病'],
      'PAST_CANCEL_DEADLINE',
    )
    // 存進資料庫再呼叫（不靠交易還原）：預約與明細都不變
    await q(
      `update public.bookings set cancel_deadline_at = now() - interval '1 second' where id = $1`,
      [b2],
    )
    const ledgerBefore = await c.ledgerOf(b2)
    await err(
      'cancel_booking',
      '學員C 取消（取消期限已過 1 秒，已存檔）',
      U('C'),
      FN.cancel,
      [b2, '生病'],
      'PAST_CANCEL_DEADLINE',
    )
    eq(
      '過期限被擋：預約仍已確認、明細不變',
      [await c.status(b2), await c.ledgerOf(b2)],
      ['confirmed', ledgerBefore],
    )

    const b3 = await c.book('D', await c.far('mOwner', 'sv1'), '預約（期限臨界值：改期）')
    const t3 = await c.far('mOwner', 'sv1')
    await at(
      'reschedule_booking',
      '學員D 改期：取消期限＝現在（剛好等於 → 可改期）',
      U('D'),
      [setDeadline(b3, 'now()')],
      FN.reschedule,
      [b3, t3, null],
      'ok',
    )
    const b4 = await c.book('E', await c.far('mOwner', 'sv1'), '預約（期限臨界值：改期多 1 秒）')
    const t4 = await c.far('mOwner', 'sv1')
    await at(
      'reschedule_booking',
      '學員E 改期：取消期限＝現在 − 1 秒（擋）',
      U('E'),
      [setDeadline(b4, "now() - interval '1 second'")],
      FN.reschedule,
      [b4, t4, null],
      'PAST_CANCEL_DEADLINE',
    )
    eq(
      '改期多 1 秒被擋：預約仍已確認、目標時段沒有預約',
      [await c.status(b4), (await c.slotRow(t4)).taken],
      ['confirmed', 0],
    )
    // 已過期限：教練取消仍可以（§7 表：教練取消在 D 之後、S 之前可以）
    const b5 = await c.book('F', await c.soon('mOwner', 'sv1'), '預約（已過期限、教練取消用）')
    await ok('cancel_booking', 'Owner 取消已過取消期限的預約', U('owner'), FN.cancel, [
      b5,
      '教練生病',
    ])
    eq('已過期限的教練取消：教練取消、退回', rec4(await c.booking(b5)), [
      'cancelled',
      'coach_cancelled',
      'refunded',
      'owner',
    ])
  }

  // =========================================================================
  // 三、Review Focus 2：團班門檻（開班 2、上限 3）
  // =========================================================================
  {
    const g = await c.far('mOwner', 'sv2')
    const gOther = await c.far('mOwner', 'sv2')
    const bA = await c.book('A', g, '預約團班門檻 g（第 1 位）')
    const bB = await c.book('B', g, '預約團班門檻 g（第 2 位，成班）')
    await err(
      'cancel_booking',
      '學員A 取消（已成班 2/2）',
      U('A'),
      FN.cancel,
      [bA, '生病'],
      'GROUP_MIN_LOCKED',
    )
    await err(
      'reschedule_booking',
      '學員A 改期離開（已成班 2/2）',
      U('A'),
      FN.reschedule,
      [bA, gOther, null],
      'GROUP_MIN_LOCKED',
    )
    eq(
      '2/2 被擋：A 仍已確認、有效仍 2',
      [await c.status(bA), (await c.slotRow(g)).active],
      ['confirmed', 2],
    )
    await c.book('C', g, '預約團班門檻 g（第 3 位）')
    await ok('cancel_booking', '學員A 取消（3/2，取消後 2 人）', U('A'), FN.cancel, [bA, '生病'])
    await err(
      'cancel_booking',
      '學員B 接著取消（2/2）',
      U('B'),
      FN.cancel,
      [bB, '生病'],
      'GROUP_MIN_LOCKED',
    )
    // 未成班 1/2 可以自由取消
    const g2 = await c.far('mOwner', 'sv2')
    const bD = await c.book('D', g2, '預約未成班團班（1/2）')
    await ok('cancel_booking', '學員D 取消未成班的團班（1/2）', U('D'), FN.cancel, [bD, '生病'])
    // 待確認不受門檻限制；有效人數含待確認
    const g3 = await c.far('mOwner', 'sv2')
    const bE = await c.insertBooking('pending', g3, 'E', 'sv2')
    const bF = await c.book('F', g3, '預約團班 g3（已有 1 筆待確認 → 成班）')
    c.rec.ok('g3：待確認＋已確認＝2 → 已成班', (await c.slotRow(g3)).formed_at !== null)
    await ok('cancel_booking', '學員E 取消待確認（成班 2/2，待確認不受限）', U('E'), FN.cancel, [
      bE,
      '工作',
    ])
    await err(
      'cancel_booking',
      '學員F 取消（剩 1 人，已成班）',
      U('F'),
      FN.cancel,
      [bF, '工作'],
      'GROUP_MIN_LOCKED',
    )
    // 教練代改期不受門檻限制（§7.1、§20）
    const g4 = await c.far('mOwner', 'sv2')
    const bG = await c.book('G', g4, '預約團班 g4（第 1 位）')
    await c.book('H', g4, '預約團班 g4（第 2 位，成班）')
    await ok(
      'reschedule_booking',
      'Owner 代改期 2/2 的學員G（不受門檻）',
      U('owner'),
      FN.reschedule,
      [bG, gOther, '調整班級'],
    )
    {
      const s = await c.slotRow(g4)
      eq('教練代改期後 g4：有效 1、成班時間仍在', [s.active, s.formed_at !== null], [1, true])
    }
  }

  // =========================================================================
  // 四、改期的其他規則（計畫 T13-8～12）
  // =========================================================================
  {
    const pend = await c.insertBooking('pending', await c.far('mOwner', 'sv1'), 'G')
    const t = await c.far('mOwner', 'sv1')
    await err(
      'reschedule_booking',
      '學員G 改期待確認',
      U('G'),
      FN.reschedule,
      [pend, t, null],
      'PENDING_CANNOT_RESCHEDULE',
    )
    await err(
      'reschedule_booking',
      'Owner 代改期待確認',
      U('owner'),
      FN.reschedule,
      [pend, t, '調課'],
      'PENDING_CANNOT_RESCHEDULE',
    )

    // 開課後
    const sp = await c.past('mOwner', 'sv1')
    const bp = await c.insertBooking('confirmed', sp, 'H')
    await err(
      'cancel_booking',
      'Owner 取消已開課的預約',
      U('owner'),
      FN.cancel,
      [bp, '教練有事'],
      'SLOT_STARTED',
    )
    await err(
      'cancel_booking',
      '學員H 取消已開課的預約',
      U('H'),
      FN.cancel,
      [bp, '生病'],
      'SLOT_STARTED',
    )
    await err(
      'reschedule_booking',
      'Owner 代改期已開課的預約',
      U('owner'),
      FN.reschedule,
      [bp, t, '調課'],
      'SLOT_STARTED',
    )
    // 開課時間＝現在（剛好開課 → 擋）、開課前 1 秒（可）：用第二位助教的時段，移動時段不會撞到別的時段
    const sb = await c.far('mStaff2', 'sv1')
    const bb = await c.book('A', sb, '預約（開課臨界值用）')
    const moveSlot = (sid: string, expr: string) =>
      [
        `update public.availability_slots set start_at = ${expr}, end_at = ${expr} + interval '30 minutes' where id = $1`,
        [sid],
      ] as const
    await at(
      'cancel_booking',
      'Owner 取消：開課時間＝現在（剛好開課 → 擋）',
      U('owner'),
      [moveSlot(sb, 'now()')],
      FN.cancel,
      [bb, '教練有事'],
      'SLOT_STARTED',
    )
    await at(
      'cancel_booking',
      'Owner 取消：開課時間＝現在 + 1 秒（開課前 → 可以）',
      U('owner'),
      [moveSlot(sb, "now() + interval '1 second'")],
      FN.cancel,
      [bb, '教練有事'],
      'ok',
    )

    // 教練代改期：已過取消期限仍可、必填原因
    const bs = await c.book('B', await c.soon('mOwner', 'sv1'), '預約（已過期限，教練代改期用）')
    await err(
      'reschedule_booking',
      'Owner 代改期不填原因',
      U('owner'),
      FN.reschedule,
      [bs, t, null],
      'REASON_REQUIRED',
    )
    await err(
      'reschedule_booking',
      'Owner 代改期原因只有全形空白與換行',
      U('owner'),
      FN.reschedule,
      [bs, t, '　\n '],
      'REASON_REQUIRED',
    )
    await err(
      'reschedule_booking',
      'Owner 代改期原因 501 字',
      U('owner'),
      FN.reschedule,
      [bs, t, LONG],
      'REASON_TOO_LONG',
    )
    const nb = (
      await ok('reschedule_booking', 'Owner 代改期已過取消期限的預約', U('owner'), FN.reschedule, [
        bs,
        t,
        '教練調課',
      ])
    )[0]?.id
    {
      const old = await c.booking(bs)
      eq(
        '教練代改期：舊預約 改期／轉到新預約／owner、原因＝教練調課',
        [old.cancel_category, old.class_disposition, old.cancel_actor_role, old.cancel_reason],
        ['rescheduled', 'transferred', 'owner', '教練調課'],
      )
      eq('教練代改期：新預約已確認', await c.status(nb), 'confirmed')
    }
    // 助教：自己時段的預約可代改到別人的時段；別人時段的預約不行
    const bst = await c.book('C', await c.far('mStaff', 'sv1'), '預約助教時段（助教代改期用）')
    const tOwner = await c.far('mOwner', 'sv1')
    await ok(
      'reschedule_booking',
      '助教代改自己時段的預約到 Owner 的時段',
      U('staff'),
      FN.reschedule,
      [bst, tOwner, '換教練'],
    )
    eq('助教代改期：舊預約取消人身分＝staff', (await c.booking(bst)).cancel_actor_role, 'staff')
    const bs2 = await c.book('D', await c.far('mStaff2', 'sv1'), '預約第二位助教的時段')
    await err(
      'reschedule_booking',
      '助教代改第二位助教時段的預約',
      U('staff'),
      FN.reschedule,
      [bs2, tOwner, '換教練'],
      'FORBIDDEN',
    )

    // 改期被擋的各種情況：整個資料庫不變
    const bx = await c.book('E', await c.far('mOwner', 'sv1'), '預約（改期被擋用）')
    const tSv2 = await c.far('mOwner', 'sv2')
    const tOther = await createSlot(c.db, id.tenant2!, id.mOwner2!, id.t2sv1!, 3 * 24 * 60)
    const tPast = await c.past('mOwner', 'sv1')
    const tClosed = await c.far('mOwner', 'sv1')
    await ok('close_slot', 'Owner 關閉空時段（改期目標用）', U('owner'), FN.close, [tClosed, null])
    const tFull = await c.far('mOwner', 'sv2')
    for (const x of ['A', 'B', 'C']) await c.book(x, tFull, '預約（把團班訂滿）')
    await q(`update public.availability_slots set status = 'pending' where id = $1`, [tFull])
    const gHas = await c.far('mOwner', 'sv2')
    await c.book('E', gHas, '預約團班（改期目標已有預約用）')
    const bEsv2 = await c.book(
      'E',
      await c.far('mOwner', 'sv2'),
      '預約團班（改到已有預約的團班用）',
    )
    const bF = await c.book('F', await c.far('mOwner', 'sv1'), '預約（改期進臨時取消時段用）')
    const before = await c.fingerprint()
    await err(
      'reschedule_booking',
      '改到同一個時段',
      U('E'),
      FN.reschedule,
      [bx, (await c.booking(bx)).slot_id, null],
      'SAME_SLOT',
    )
    await err(
      'reschedule_booking',
      '改到別的教練團隊的時段',
      U('E'),
      FN.reschedule,
      [bx, tOther, null],
      'CROSS_TENANT',
    )
    await err(
      'reschedule_booking',
      '一對一改到團班（不同服務）',
      U('E'),
      FN.reschedule,
      [bx, tSv2, null],
      'SERVICE_MISMATCH',
    )
    await err(
      'reschedule_booking',
      '改到已開課的時段',
      U('E'),
      FN.reschedule,
      [bx, tPast, null],
      'SLOT_PAST',
    )
    await err(
      'reschedule_booking',
      '改到已關閉的時段',
      U('E'),
      FN.reschedule,
      [bx, tClosed, null],
      'SLOT_UNAVAILABLE',
    )
    await err(
      'reschedule_booking',
      '改到不存在的時段',
      U('E'),
      FN.reschedule,
      [bx, ZERO, null],
      'SLOT_NOT_FOUND',
    )
    await err(
      'reschedule_booking',
      '不存在的預約',
      U('E'),
      FN.reschedule,
      [ZERO, tOwner, null],
      'BOOKING_NOT_FOUND',
    )
    await err(
      'reschedule_booking',
      '學員F 改到自己臨時取消過的時段',
      U('F'),
      FN.reschedule,
      [bF, sLate, null],
      'LATE_CANCEL_NO_REBOOK',
    )
    await err(
      'reschedule_booking',
      '學員E 改到自己已有預約的團班',
      U('E'),
      FN.reschedule,
      [bEsv2, gHas, null],
      'ALREADY_BOOKED',
    )
    await err(
      'reschedule_booking',
      '學員E 改到已滿 3 人的團班（狀態被改回 pending、走到名額檢查）',
      U('E'),
      FN.reschedule,
      [bEsv2, tFull, null],
      'SLOT_FULL',
    )
    eq(
      '改期被擋的 10 種情況：整個資料庫不變（預約、明細、歷程、時段）',
      await c.fingerprint(),
      before,
    )
    // 被封鎖的學員不可自己改期
    const bBlock = await c.book('H', await c.far('mOwner', 'sv1'), '預約（之後被封鎖）')
    await q(
      `insert into public.tenant_customers (tenant_id, customer_id, is_blocked) values ($1, $2, true)
             on conflict (tenant_id, customer_id) do update set is_blocked = true`,
      [id.tenant, id.H],
    )
    await err(
      'reschedule_booking',
      '被封鎖的學員H 自己改期',
      U('H'),
      FN.reschedule,
      [bBlock, tOwner, null],
      'CUSTOMER_BLOCKED',
    )
    await q(
      `update public.tenant_customers set is_blocked = false where tenant_id = $1 and customer_id = $2`,
      [id.tenant, id.H],
    )
  }

  // =========================================================================
  // 五、取消的其他擋法
  // =========================================================================
  {
    const b = await c.book('G', await c.far('mOwner', 'sv1'), '預約（取消擋法用）')
    const before = await c.fingerprint()
    await err(
      'cancel_booking',
      '學員G 原因只有全形空白',
      U('G'),
      FN.cancel,
      [b, '　 '],
      'REASON_REQUIRED',
    )
    await err(
      'cancel_booking',
      '學員G 原因 501 字',
      U('G'),
      FN.cancel,
      [b, LONG],
      'REASON_TOO_LONG',
    )
    await err(
      'cancel_booking',
      'Owner 取消不填原因',
      U('owner'),
      FN.cancel,
      [b, null],
      'REASON_REQUIRED',
    )
    await err(
      'cancel_booking',
      '不存在的預約',
      U('G'),
      FN.cancel,
      [ZERO, '生病'],
      'BOOKING_NOT_FOUND',
    )
    eq('取消被擋：整個資料庫不變', await c.fingerprint(), before)
    await ok('cancel_booking', '學員G 取消', U('G'), FN.cancel, [b, '生病'])
    await err('cancel_booking', '學員G 再取消一次', U('G'), FN.cancel, [b, '生病'], 'INVALID_STATE')
  }

  // =========================================================================
  // 六、學員臨時取消（計畫 T14-1～7）
  // =========================================================================
  {
    const s = await c.soon('mOwner', 'sv1')
    const b = await c.book('A', s, '預約（臨時取消擋法用）')
    const bStaff = await c.book('B', await c.soon('mStaff', 'sv1'), '預約助教時段（臨時取消用）')
    const bFar = await c.book('C', await c.far('mOwner', 'sv1'), '預約（取消期限之前）')
    const bPast = await c.insertBooking('confirmed', await c.past('mOwner', 'sv1'), 'D')
    const bPend = await c.insertBooking('pending', await c.soon('mOwner', 'sv1'), 'E')
    const before = await c.fingerprint()
    await err(
      'late_cancel_booking',
      '助教代登自己時段的臨時取消（只限 Owner）',
      U('staff'),
      FN.late,
      [bStaff, '臨時有事'],
      'FORBIDDEN',
    )
    await err(
      'late_cancel_booking',
      '平台管理員代登',
      U('admin'),
      FN.late,
      [b, '臨時有事'],
      'FORBIDDEN',
    )
    await err(
      'late_cancel_booking',
      '學員A 自己呼叫',
      U('A'),
      FN.late,
      [b, '臨時有事'],
      'FORBIDDEN',
    )
    await err(
      'late_cancel_booking',
      '已移除的助教呼叫',
      U('removed'),
      FN.late,
      [b, '臨時有事'],
      'FORBIDDEN',
    )
    await err(
      'late_cancel_booking',
      '別的教練團隊的 Owner 呼叫',
      U('owner2'),
      FN.late,
      [b, '臨時有事'],
      'FORBIDDEN',
    )
    await err(
      'late_cancel_booking',
      'Owner 不填原因',
      U('owner'),
      FN.late,
      [b, null],
      'REASON_REQUIRED',
    )
    await err(
      'late_cancel_booking',
      'Owner 原因只有空白',
      U('owner'),
      FN.late,
      [b, ' \t'],
      'REASON_REQUIRED',
    )
    await err(
      'late_cancel_booking',
      'Owner 原因 501 字',
      U('owner'),
      FN.late,
      [b, LONG],
      'REASON_TOO_LONG',
    )
    await err(
      'late_cancel_booking',
      'Owner 在取消期限之前代登',
      U('owner'),
      FN.late,
      [bFar, '臨時有事'],
      'NOT_IN_LATE_WINDOW',
    )
    await err(
      'late_cancel_booking',
      'Owner 在開課後代登',
      U('owner'),
      FN.late,
      [bPast, '臨時有事'],
      'NOT_IN_LATE_WINDOW',
    )
    await err(
      'late_cancel_booking',
      'Owner 對待確認代登',
      U('owner'),
      FN.late,
      [bPend, '臨時有事'],
      'INVALID_STATE',
    )
    eq(
      '臨時取消被擋的 11 種情況：整個資料庫不變（預約、歷程、明細）',
      await c.fingerprint(),
      before,
    )
    // 臨界值：取消期限＝現在 → 仍在期限之前（擋）；取消期限＝現在 − 1 秒 → 可以
    const bEdge = await c.book('F', await c.far('mOwner', 'sv1'), '預約（臨時取消臨界值用）')
    await at(
      'late_cancel_booking',
      'Owner 代登：取消期限＝現在（剛好等於算期限之前 → 擋）',
      U('owner'),
      [setDeadline(bEdge, 'now()')],
      FN.late,
      [bEdge, '臨時有事'],
      'NOT_IN_LATE_WINDOW',
    )
    await at(
      'late_cancel_booking',
      'Owner 代登：取消期限＝現在 − 1 秒（可以）',
      U('owner'),
      [setDeadline(bEdge, "now() - interval '1 second'")],
      FN.late,
      [bEdge, '臨時有事'],
      'ok',
    )
    // 開課時間＝現在 → 擋（不存檔：失敗會還原）
    await at(
      'late_cancel_booking',
      'Owner 代登：開課時間＝現在（剛好開課 → 擋）',
      U('owner'),
      [
        [
          `update public.availability_slots set start_at = now(), end_at = now() + interval '30 minutes' where id = $1`,
          [s],
        ],
      ],
      FN.late,
      [b, '臨時有事'],
      'NOT_IN_LATE_WINDOW',
    )

    // 團班：臨時取消佔一個名額，其他名額照常開放；同一學員不可再訂
    const g = await c.soon('mOwner', 'sv2')
    const gA = await c.book('A', g, '預約團班（臨時取消續佔名額用）')
    await c.book('B', g, '預約團班（臨時取消續佔名額用）')
    await ok('late_cancel_booking', 'Owner 代登學員A 團班臨時取消', U('owner'), FN.late, [
      gA,
      '臨時有事',
    ])
    {
      const sr = await c.slotRow(g)
      eq(
        '團班臨時取消後：佔用 2、有效 1、時段 pending',
        [sr.taken, sr.active, sr.status],
        [2, 1, 'pending'],
      )
    }
    await ok('book_with_purchase', '學員C 預約剩下的名額', U('C'), FN.book, [g, id.C])
    eq('團班第 3 個名額被訂走：時段 booked', (await c.slotRow(g)).status, 'booked')
    await err(
      'book_with_purchase',
      '學員D 預約（臨時取消佔住第 3 名額，已滿）',
      U('D'),
      FN.book,
      [g, id.D],
      'SLOT_UNAVAILABLE',
    )
    await err(
      'book_with_purchase',
      '學員A 重訂臨時取消過的團班',
      U('A'),
      FN.book,
      [g, id.A],
      'LATE_CANCEL_NO_REBOOK',
    )

    // 第 1 階段過渡期的「學員取消＋不退回」不佔名額（§20 補充）
    const tr = await c.far('mOwner', 'sv1')
    const bTr = await c.insertBooking('confirmed', tr, 'G')
    await q(
      `update public.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = customer_id,
              cancel_category = 'customer', cancel_actor_role = 'customer', class_disposition = 'forfeited',
              cancel_reason = '第 1 階段過渡期'
        where id = $1`,
      [bTr],
    )
    {
      const sr = await c.slotRow(tr)
      eq('過渡期紀錄（學員取消＋不退回）：佔用 0', sr.taken, 0)
    }
    await ok('book_with_purchase', '學員H 預約有過渡期紀錄的一對一（不被佔）', U('H'), FN.book, [
      tr,
      id.H,
    ])
    const trg = await c.far('mOwner', 'sv2')
    const bTrg = await c.insertBooking('confirmed', trg, 'G', 'sv2')
    await q(
      `update public.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = customer_id,
              cancel_category = 'customer', cancel_actor_role = 'customer', class_disposition = 'forfeited'
        where id = $1`,
      [bTrg],
    )
    await ok(
      'book_with_purchase',
      '學員G 重訂自己有過渡期紀錄的團班（不是臨時取消，可以）',
      U('G'),
      FN.book,
      [trg, id.G],
    )
  }

  // =========================================================================
  // 七、關閉時段的其他情況（計畫 T14-9～11）
  // =========================================================================
  {
    const s = await c.far('mOwner', 'sv1')
    const b = await c.book('A', s, '預約（關閉時段擋法用）')
    const before = await c.fingerprint()
    await err(
      'close_slot',
      'Owner 關閉有預約的時段不填原因',
      U('owner'),
      FN.close,
      [s, null],
      'REASON_REQUIRED',
    )
    await err(
      'close_slot',
      'Owner 關閉原因只有空白',
      U('owner'),
      FN.close,
      [s, '　'],
      'REASON_REQUIRED',
    )
    await err(
      'close_slot',
      'Owner 關閉原因 501 字',
      U('owner'),
      FN.close,
      [s, LONG],
      'REASON_TOO_LONG',
    )
    await err('close_slot', '平台管理員關閉', U('admin'), FN.close, [s, '場地'], 'FORBIDDEN')
    await err(
      'close_slot',
      '別的教練團隊的 Owner 關閉',
      U('owner2'),
      FN.close,
      [s, '場地'],
      'FORBIDDEN',
    )
    await err('close_slot', '學員A 關閉', U('A'), FN.close, [s, '場地'], 'FORBIDDEN')
    await err('close_slot', '不存在的時段', U('owner'), FN.close, [ZERO, '場地'], 'SLOT_NOT_FOUND')
    eq(
      '關閉時段被擋：整個資料庫不變、預約仍已確認',
      [await c.fingerprint(), await c.status(b)],
      [before, 'confirmed'],
    )
    const sEmpty = await c.far('mOwner', 'sv1')
    const r = await ok('close_slot', 'Owner 關閉沒有預約的時段（不填原因）', U('owner'), FN.close, [
      sEmpty,
      null,
    ])
    eq(
      '關閉空時段：回傳 0 筆、時段 cancelled',
      [r.length, (await c.slotRow(sEmpty)).status],
      [0, 'cancelled'],
    )
    eq(
      '關閉空時段：歷程 slot.closed（取消 0 筆）',
      (
        await q(
          `select detail->>'cancelled_bookings' n from public.activity_log where subject_id = $1 and event = 'slot.closed'`,
          [sEmpty],
        )
      ).map((x) => x.n),
      ['0'],
    )
    const sSt = await c.far('mStaff', 'sv1')
    const bSt = await c.book('B', sSt, '預約助教時段（助教關閉用）')
    await err(
      'close_slot',
      '助教關閉第二位助教的時段',
      U('staff'),
      FN.close,
      [await c.far('mStaff2', 'sv1'), '場地'],
      'FORBIDDEN',
    )
    await ok('close_slot', '助教關閉自己的時段', U('staff'), FN.close, [sSt, '教練受傷'])
    eq('助教關閉：預約 教練取消／退回／staff', rec4(await c.booking(bSt)), [
      'cancelled',
      'coach_cancelled',
      'refunded',
      'staff',
    ])
    const sPast = await c.past('mOwner', 'sv1')
    await c.insertBooking('confirmed', sPast, 'C')
    await err(
      'close_slot',
      'Owner 關閉已開課的時段',
      U('owner'),
      FN.close,
      [sPast, '場地'],
      'SLOT_STARTED',
    )
    const sNs = await c.soon('mOwner', 'sv1')
    await c.insertBooking('no_show', sNs, 'D')
    await err(
      'close_slot',
      'Owner 關閉已有未出席紀錄的時段',
      U('owner'),
      FN.close,
      [sNs, '場地'],
      'SLOT_HAS_ATTENDANCE',
    )
    // 時段裡有臨時取消、待確認、已確認：只取消待確認與已確認；臨時取消的紀錄不動
    const g = await c.soon('mOwner', 'sv2')
    const gE = await c.book('E', g, '預約團班（關閉混合狀態用）')
    const gF = await c.book('F', g, '預約團班（關閉混合狀態用）')
    const gG = await c.insertBooking('pending', g, 'G', 'sv2')
    await ok('late_cancel_booking', 'Owner 代登學員E 臨時取消（關閉前）', U('owner'), FN.late, [
      gE,
      '臨時有事',
    ])
    const rows = await ok(
      'close_slot',
      'Owner 關閉有臨時取消、已確認、待確認的團班',
      U('owner'),
      FN.close,
      [g, '教練出國'],
    )
    eq(
      '關閉混合狀態：只回傳已確認與待確認 2 筆',
      rows.map((x) => x.cancelled_booking_id).sort(),
      [gF, gG].sort(),
    )
    eq('關閉混合狀態：臨時取消的紀錄不變（late_cancel／forfeited）', rec4(await c.booking(gE)), [
      'cancelled',
      'late_cancel',
      'forfeited',
      'owner',
    ])
    eq('關閉混合狀態：待確認也記為教練取消、退回', rec4(await c.booking(gG)), [
      'cancelled',
      'coach_cancelled',
      'refunded',
      'owner',
    ])
  }

  eq('全部購買「已用堂數＝−明細加總」', await c.ledgerMismatches(), [])
})

describe('bfv2 P2 取消、改期、臨時取消、關閉時段（計畫任務 13、14）', () => {
  registerChecks(c.rec.results)
})
