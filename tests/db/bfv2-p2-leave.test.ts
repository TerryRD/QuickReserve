/**
 * 預約流程改版 v2 第 2 階段：請假申請（計畫任務 15；Review Focus 第 5、6、9 點）。
 *
 * 規格 §3.7（狀態、失效、開課自動不同意）、§7.2（送出條件、處理三種、不同意必填說明、撤回可再送）、
 * §12（處理請假：Owner 與該時段助教；平台管理員不可代操作）、§20 補充（失效的情形、同意改期整筆不變）。
 * 時間臨界值用 callAt（同一個交易裡 now() 相同）。
 */
import { randomUUID } from 'node:crypto'
import { describe } from 'vitest'
import { bootP2, FN } from './helpers/bfv2-p2'
import { ANON, call, createSlot, registerChecks, SERVICE, type SetupSql } from './helpers/harness'

const c = await bootP2()
const { id, U, ok, err, at, eq, q } = c

const LONG = 'x'.repeat(501)
const ZERO = '00000000-0000-0000-0000-000000000000'

await c.rec.run(async () => {
  const submit = async (
    cust: string,
    b: string,
    reason: string,
    slot: string | null = null,
    label = '',
  ) =>
    (
      await ok('submit_leave_request', `學員${cust} 送出請假${label}`, U(cust), FN.submit, [
        b,
        reason,
        slot,
      ])
    )[0]?.id
  const leaveEvents = async (lid: string) =>
    (
      await q(
        `select event from public.activity_log where subject_type = 'leave_request' and subject_id = $1 order by event`,
        [lid],
      )
    ).map((x) => x.event)
  const setDeadline = (b: string, expr: string): SetupSql => [
    `update public.bookings set cancel_deadline_at = ${expr} where id = $1`,
    [b],
  ]

  // =========================================================================
  // 一、送出（計畫 T15-1～8）
  // =========================================================================
  // 1. 期限前、非團班 → 不需要；臨界值
  const b0 = await c.book('A', await c.far('mOwner', 'sv1'), '預約（取消期限前）')
  await err(
    'submit_leave_request',
    '學員A 取消期限前、非團班',
    U('A'),
    FN.submit,
    [b0, '出差', null],
    'LEAVE_NOT_NEEDED',
  )
  await at(
    'submit_leave_request',
    '學員A：取消期限＝現在（剛好等於，還能自己取消 → 不需要）',
    U('A'),
    [setDeadline(b0, 'now()')],
    FN.submit,
    [b0, '出差', null],
    'LEAVE_NOT_NEEDED',
  )
  await at(
    'submit_leave_request',
    '學員A：取消期限＝現在 − 1 秒（已過 → 可以送）',
    U('A'),
    [setDeadline(b0, "now() - interval '1 second'")],
    FN.submit,
    [b0, '出差', null],
    'ok',
  )

  // 2. 已過取消期限 → 送出成功
  const b2 = await c.book('B', await c.soon('mOwner', 'sv1'), '預約（已過取消期限）')
  const l2 = await submit('B', b2, '發燒')
  eq(
    '過期限送出：審核中、尚未處理',
    [(await c.leave(l2))?.status, (await c.leave(l2))?.handled],
    ['pending', false],
  )
  eq(
    '過期限送出：歷程 leave_request.submitted 一筆（學員、past_deadline＝true、group_locked＝false）',
    await q(
      `select actor_role, reason, detail->>'past_deadline' pd, detail->>'group_locked' gl
         from public.activity_log where subject_id = $1`,
      [l2],
    ),
    [{ actor_role: 'customer', reason: '發燒', pd: 'true', gl: 'false' }],
  )
  eq('送出請假：預約仍已確認', await c.status(b2), 'confirmed')

  // 3. 團班 2/2、期限前 → 被門檻擋的情況可以送
  const g = await c.far('mOwner', 'sv2')
  const bgC = await c.book('C', g, '預約團班（第 1 位）')
  await c.book('D', g, '預約團班（第 2 位，成班）')
  const lg = await submit('C', bgC, '出差', null, '（團班 2/2、期限前）')
  eq(
    '團班鎖定送出：歷程 group_locked＝true、past_deadline＝false',
    await q(
      `select detail->>'past_deadline' pd, detail->>'group_locked' gl from public.activity_log where subject_id = $1`,
      [lg],
    ),
    [{ pd: 'false', gl: 'true' }],
  )

  // 4. 原因、狀態、身分
  const b4 = await c.book('E', await c.soon('mOwner', 'sv1'), '預約（送出擋法用）')
  const bPend = await c.insertBooking('pending', await c.soon('mOwner', 'sv1'), 'F')
  const bPast = await c.insertBooking('confirmed', await c.past('mOwner', 'sv1'), 'G')
  {
    const before = await c.fingerprint()
    await err(
      'submit_leave_request',
      '學員E 不填原因',
      U('E'),
      FN.submit,
      [b4, null, null],
      'REASON_REQUIRED',
    )
    await err(
      'submit_leave_request',
      '學員E 原因只有全形空白與換行',
      U('E'),
      FN.submit,
      [b4, '　\n', null],
      'REASON_REQUIRED',
    )
    await err(
      'submit_leave_request',
      '學員E 原因 501 字',
      U('E'),
      FN.submit,
      [b4, LONG, null],
      'REASON_TOO_LONG',
    )
    await err(
      'submit_leave_request',
      '學員F 對待確認的預約送出',
      U('F'),
      FN.submit,
      [bPend, '生病', null],
      'INVALID_STATE',
    )
    await err(
      'submit_leave_request',
      '學員G 對已開課的預約送出',
      U('G'),
      FN.submit,
      [bPast, '生病', null],
      'SLOT_STARTED',
    )
    await err(
      'submit_leave_request',
      'Owner 替學員送出',
      U('owner'),
      FN.submit,
      [b4, '生病', null],
      'FORBIDDEN',
    )
    await err(
      'submit_leave_request',
      '平台管理員替學員送出',
      U('admin'),
      FN.submit,
      [b4, '生病', null],
      'FORBIDDEN',
    )
    await err(
      'submit_leave_request',
      '學員F 替學員E 送出',
      U('F'),
      FN.submit,
      [b4, '生病', null],
      'FORBIDDEN',
    )
    await err(
      'submit_leave_request',
      '不存在的預約',
      U('E'),
      FN.submit,
      [ZERO, '生病', null],
      'BOOKING_NOT_FOUND',
    )
    await at(
      'submit_leave_request',
      '學員E：開課時間＝現在（剛好開課 → 擋）',
      U('E'),
      [
        [
          `update public.availability_slots set start_at = now(), end_at = now() + interval '30 minutes'
          where id = (select slot_id from public.bookings where id = $1)`,
          [b4],
        ],
      ],
      FN.submit,
      [b4, '生病', null],
      'SLOT_STARTED',
    )
    eq('送出被擋的 10 種情況：整個資料庫不變', await c.fingerprint(), before)
  }

  // 5、6. 已有審核中 → 擋；撤回 → 可再送
  await err(
    'submit_leave_request',
    '學員B 已有審核中再送',
    U('B'),
    FN.submit,
    [b2, '發燒', null],
    'LEAVE_ALREADY_PENDING',
  )
  await err(
    'withdraw_leave_request',
    'Owner 撤回學員的申請',
    U('owner'),
    FN.withdraw,
    [l2],
    'FORBIDDEN',
  )
  await err(
    'withdraw_leave_request',
    '學員C 撤回學員B 的申請',
    U('C'),
    FN.withdraw,
    [l2],
    'FORBIDDEN',
  )
  await err(
    'withdraw_leave_request',
    '不存在的申請',
    U('B'),
    FN.withdraw,
    [ZERO],
    'LEAVE_NOT_FOUND',
  )
  await ok('withdraw_leave_request', '學員B 撤回', U('B'), FN.withdraw, [l2])
  {
    const l = await c.leave(l2)
    eq(
      '撤回：已撤回、處理人＝學員B、不是系統處理',
      [l?.status, l?.handled_by, l?.handled_by_system],
      ['withdrawn', id.B, false],
    )
  }
  eq('撤回：預約仍已確認', await c.status(b2), 'confirmed')
  await err(
    'withdraw_leave_request',
    '學員B 再撤回一次',
    U('B'),
    FN.withdraw,
    [l2],
    'INVALID_STATE',
  )
  const l2b = await submit('B', b2, '家裡有事', null, '（撤回後再送）')
  eq('撤回後再送：新的一筆審核中', (await c.leave(l2b))?.status, 'pending')

  // 8. 附的時段不合格 → 送出當下就擋，代碼與「教練同意改期」被擋的代碼相同
  //    （2026-12-02 terry 決定：送出時做與 reschedule_booking_core 同一套檢查；改前一律是 LEAVE_SLOT_INVALID）
  //    每個條件比三條：送出請假、教練同意改期（直接造一筆附該時段的審核中申請）、直接呼叫 core（同意請假改期的參數）。
  {
    const sFull = await c.far('mOwner', 'sv1')
    await c.book('F', sFull, '預約（把一對一訂滿）')
    const sClosed = await c.far('mOwner', 'sv1')
    await ok('close_slot', 'Owner 關閉空時段（附時段用）', U('owner'), FN.close, [sClosed, null])
    const sOther = await createSlot(c.db, id.tenant2!, id.mOwner2!, id.t2sv1!, 3 * 24 * 60)
    // 學員E 自己已經訂了的時段
    const sMine = await c.far('mOwner', 'sv1')
    await c.book('E', sMine, '預約（已訂過的時段用）')
    // 學員E 在這個時段被記過「學員臨時取消」
    const sLate = await c.soon('mOwner', 'sv1')
    const bLate = await c.book('E', sLate, '預約（之後被記臨時取消）')
    await ok('late_cancel_booking', 'Owner 代登學員E 臨時取消（附時段用）', U('owner'), FN.late, [
      bLate,
      '沒來',
    ])
    // 學員E 的一對一購買 60 天後到期；61 天後的時段晚於到期日
    const sAfterExpiry = await c.slotAt('mOwner', 'sv1', 61 * 24 * 60)
    // 名額已滿但時段狀態沒跟上（core 的 SLOT_FULL 這道保險）：一對一訂滿後，在同一個交易裡把狀態改回可預約
    const sStale = await c.far('mOwner', 'sv1')
    await c.book('G', sStale, '預約（名額已滿、狀態沒跟上用）')
    const staleSetup: SetupSql = [
      `update public.availability_slots set status = 'available' where id = $1`,
      [sStale],
    ]
    const sNearExpiry = await c.far('mOwner', 'sv1')
    const nearExpirySetup: SetupSql = [
      `update public.customer_purchases
          set expires_at = (select start_at from public.availability_slots where id = $2) - interval '1 second'
        where id = $1`,
      [id.p_E_sv1, sNearExpiry],
    ]
    const cases: Array<[string, string, string, SetupSql[]]> = [
      ['原本的時段', (await c.booking(b4)).slot_id, 'SAME_SLOT', []],
      ['已經訂了這個時段', sMine, 'ALREADY_BOOKED', []],
      ['在這個時段被記過學員臨時取消', sLate, 'LATE_CANCEL_NO_REBOOK', []],
      ['已額滿（時段狀態＝已滿）', sFull, 'SLOT_UNAVAILABLE', []],
      ['已關閉', sClosed, 'SLOT_UNAVAILABLE', []],
      ['別的教練團隊', sOther, 'CROSS_TENANT', []],
      ['不同服務（團班）', await c.far('mOwner', 'sv2'), 'SERVICE_MISMATCH', []],
      ['已開課', await c.past('mOwner', 'sv1'), 'SLOT_PAST', []],
      ['名額已滿、時段狀態還是可預約', sStale, 'SLOT_FULL', [staleSetup]],
      ['上課時間晚於購買到期日（61 天後）', sAfterExpiry, 'PURCHASE_EXPIRES_BEFORE_CLASS', []],
      [
        '購買到期日＝上課時間 − 1 秒（臨界值）',
        sNearExpiry,
        'PURCHASE_EXPIRES_BEFORE_CLASS',
        [nearExpirySetup],
      ],
    ]
    const before2 = await c.fingerprint()
    for (const [label, slot, code, setup] of cases) {
      await at(
        'submit_leave_request',
        `學員E 附的時段：${label} → ${code}`,
        U('E'),
        setup,
        FN.submit,
        [b4, '生病', slot],
        code,
      )
      const lid = randomUUID()
      await at(
        'resolve_leave_request',
        `一致性：同一個時段（${label}）由 Owner 同意改期 → ${code}`,
        U('owner'),
        [
          ...setup,
          [
            `insert into public.leave_requests (id, tenant_id, booking_id, customer_id, reason, requested_slot_id)
             values ($1, $2, $3, $4, '生病', $5)`,
            [lid, id.tenant, b4, id.E, slot],
          ],
        ],
        FN.resolve,
        [lid, 'approve_reschedule', null],
        code,
      )
      await at(
        'reschedule_booking_core',
        `一致性：同一個時段（${label}）直接呼叫 core（同意請假改期的參數）→ ${code}`,
        { uid: id.owner },
        setup,
        `select * from public.reschedule_booking_core($1, $2, 'owner', '生病', false, 'leave_request')`,
        [b4, slot],
        code,
      )
    }
    // 不存在的時段：請假申請的「想改去的時段」有外鍵，造不出指向不存在時段的申請，只比送出與 core
    await err(
      'submit_leave_request',
      '學員E 附的時段：不存在 → SLOT_NOT_FOUND',
      U('E'),
      FN.submit,
      [b4, '生病', ZERO],
      'SLOT_NOT_FOUND',
    )
    await at(
      'reschedule_booking_core',
      '一致性：不存在的時段直接呼叫 core → SLOT_NOT_FOUND',
      { uid: id.owner },
      [],
      `select * from public.reschedule_booking_core($1, $2, 'owner', '生病', false, 'leave_request')`,
      [b4, ZERO],
      'SLOT_NOT_FOUND',
    )
    eq(
      `附的時段不合格的 ${cases.length + 1} 種情況（送出、同意改期、core 各自被擋）：整個資料庫不變（沒有新增申請、預約狀態、歷程與通知筆數不變）`,
      await c.fingerprint(),
      before2,
    )
    eq(
      '附的時段不合格：學員E 這筆預約沒有任何請假申請、仍已確認',
      [
        (
          await q(`select count(*)::int n from public.leave_requests where booking_id = $1`, [b4])
        )[0]?.n,
        await c.status(b4),
      ],
      [0, 'confirmed'],
    )
    // 臨界值的另一邊：購買到期日＝上課時間 → 可以送（core 用「到期日早於上課時間」才擋）
    const bEq = await c.book('H', await c.soon('mOwner', 'sv1'), '預約（到期日臨界值用）')
    const sEq = await c.far('mOwner', 'sv1')
    await q(
      `update public.customer_purchases
          set expires_at = (select start_at from public.availability_slots where id = $2)
        where id = $1`,
      [id.p_H_sv1, sEq],
    )
    const lEq = await submit('H', bEq, '生病', sEq, '（附時段：購買到期日＝上課時間）')
    eq('購買到期日＝上課時間：送出成功、審核中', (await c.leave(lEq))?.status, 'pending')
    await ok('withdraw_leave_request', '學員H 撤回（到期日臨界值用）', U('H'), FN.withdraw, [lEq])
    await q(
      `update public.customer_purchases set expires_at = now() + interval '60 days' where id = $1`,
      [id.p_H_sv1],
    )
  }
  // 8b. 想改去的時段被活動擋住 → SLOT_EVENT_BLOCKED（2026-12-02 複核跟進）
  //     活動擋時段（20261204100000）已在 migration 裡：用真的 slot_blocked_by_event 與一場開放報名的活動。
  //     活動只蓋住 sEvBlocked 那 30 分鐘（far 時段每個間隔 1 小時），用完刪掉，不影響後面的檢查。
  {
    eq(
      '活動擋時段：模擬庫有 slot_blocked_by_event',
      (await q(`select to_regprocedure('public.slot_blocked_by_event(uuid)')::text f`))[0]?.f,
      'slot_blocked_by_event(uuid)',
    )
    const bEv = await c.book('D', await c.soon('mOwner', 'sv1'), '預約（活動擋時段用）')
    const sEvOk = await c.far('mOwner', 'sv1')
    const sEvBlocked = await c.far('mOwner', 'sv1')
    const ev = (
      await q(
        `insert into public.events (tenant_id, title, start_at, end_at, status, host_member_ids)
         select s.tenant_id, '測試活動（請假附時段用）', s.start_at, s.end_at, 'open', array[s.member_id]
           from public.availability_slots s where s.id = $1
         returning id`,
        [sEvBlocked],
      )
    )[0]?.id

    // (a) 附的時段被活動擋住 → 擋下，整個資料庫不變
    const before = await c.fingerprint()
    await err(
      'submit_leave_request',
      '學員D 附的時段被活動擋住 → SLOT_EVENT_BLOCKED',
      U('D'),
      FN.submit,
      [bEv, '生病', sEvBlocked],
      'SLOT_EVENT_BLOCKED',
    )
    eq('附的時段被活動擋住：整個資料庫不變（沒有新增申請）', await c.fingerprint(), before)
    eq(
      '附的時段被活動擋住：學員D 這筆預約沒有審核中的申請、仍已確認',
      [
        (
          await q(
            `select count(*)::int n from public.leave_requests where booking_id = $1 and status = 'pending'`,
            [bEv],
          )
        )[0]?.n,
        await c.status(bEv),
      ],
      [0, 'confirmed'],
    )

    // (b) 同一位教練、沒被活動蓋到的時段 → 可以送出
    const lEv1 = await submit('D', bEv, '生病', sEvOk, '（有活動、附沒被擋的時段）')
    eq('附沒被擋的時段：送出成功、審核中', (await c.leave(lEv1))?.status, 'pending')
    await ok('withdraw_leave_request', '學員D 撤回（活動擋時段用）', U('D'), FN.withdraw, [lEv1])

    await q(`delete from public.events where id = $1`, [ev])
    eq(
      '活動刪掉後：那個時段不再被擋',
      (await q(`select public.slot_blocked_by_event($1) b`, [sEvBlocked]))[0]?.b,
      false,
    )
  }

  // 附第二位助教的時段（同服務、不同成員）→ 可以
  const tE = await c.far('mStaff2', 'sv1')
  const lE = await submit('E', b4, '受傷', tE, '（附第二位助教的時段）')
  eq(
    '附時段送出：requested_slot_id 有存',
    (await q(`select requested_slot_id from public.leave_requests where id = $1`, [lE]))[0]
      ?.requested_slot_id,
    tE,
  )

  // =========================================================================
  // 二、處理（計畫 T15-9～16）
  // =========================================================================
  // 9. 同意退回（不填說明）
  await ok('resolve_leave_request', 'Owner 同意退回（不填說明）', U('owner'), FN.resolve, [
    l2b,
    'approve_refund',
    null,
  ])
  {
    const l = await c.leave(l2b)
    eq(
      '同意退回：申請 同意退回、處理人＝Owner、說明空白',
      [l?.status, l?.handled_by, l?.handle_note],
      ['approved_refund', id.owner, null],
    )
    const b = await c.booking(b2)
    eq(
      '同意退回：預約 已取消／請假／來源學員申請／退回／owner、取消原因空白（請假原因只留在請假申請）',
      [
        b.status,
        b.cancel_category,
        b.leave_source,
        b.class_disposition,
        b.cancel_actor_role,
        b.cancel_reason,
      ],
      ['cancelled', 'leave', 'request', 'refunded', 'owner', null],
    )
    eq(
      '同意退回：明細 −1 booking、+1 cancel_refund；已用堂數回到 0',
      [await c.ledgerOf(b2), await c.used(id.p_B_sv1!)],
      [
        [
          { delta: -1, reason_code: 'booking' },
          { delta: 1, reason_code: 'cancel_refund' },
        ],
        0,
      ],
    )
    eq('同意退回：申請的歷程＝送出、同意退回', await leaveEvents(l2b), [
      'leave_request.approved_refund',
      'leave_request.submitted',
    ])
    eq('同意退回：時段釋出', (await c.slotRow(b.slot_id)).status, 'available')
  }

  // 10. 同意改期（不填說明）
  const usedE = await c.used(id.p_E_sv1!)
  await ok('resolve_leave_request', 'Owner 同意改期到學員附的時段', U('owner'), FN.resolve, [
    lE,
    'approve_reschedule',
    null,
  ])
  {
    eq('同意改期：申請 同意改期', (await c.leave(lE))?.status, 'approved_reschedule')
    const old = await c.booking(b4)
    eq(
      '同意改期：舊預約 已取消／改期／轉到新預約／owner、取消原因空白（請假原因只留在請假申請）',
      [
        old.status,
        old.cancel_category,
        old.class_disposition,
        old.cancel_actor_role,
        old.cancel_reason,
      ],
      ['cancelled', 'rescheduled', 'transferred', 'owner', null],
    )
    const nb = (
      await q(`select id, status from public.bookings where rescheduled_from_booking_id = $1`, [b4])
    )[0]
    eq(
      '同意改期：新預約已確認、在學員附的時段',
      [nb?.status, (await c.booking(nb?.id))?.slot_id],
      ['confirmed', tE],
    )
    eq(
      '同意改期：新預約明細 −1 reschedule_in、已用堂數不變',
      [await c.ledgerOf(nb?.id), await c.used(id.p_E_sv1!)],
      [[{ delta: -1, reason_code: 'reschedule_in' }], usedE],
    )
    eq(
      '同意改期：申請的處理歷程帶新預約 id；改期歷程 via＝leave_request',
      [
        (
          await q(
            `select detail->>'new_booking_id' nb from public.activity_log where subject_id = $1 and event = 'leave_request.approved_reschedule'`,
            [lE],
          )
        )[0]?.nb,
        (
          await q(
            `select detail->>'via' via from public.activity_log where booking_id = $1 and event = 'booking.rescheduled_in'`,
            [nb?.id],
          )
        )[0]?.via,
      ],
      [nb?.id, 'leave_request'],
    )
    eq(
      '同意改期：舊預約的這筆申請沒有被改成失效',
      (await leaveEvents(lE)).includes('leave_request.voided'),
      false,
    )
  }

  // 2026-12-03 terry 決定（看板第 1 題做法 A、第 5 題）：請假原因只留在請假申請，
  // 不複製到預約與預約歷程；別的教練時段的助教、改期去的那位助教都讀不到。
  {
    const nb = (
      await q(`select id from public.bookings where rescheduled_from_booking_id = $1`, [b4])
    )[0]?.id as string
    const reasonsOf = async (bookingIds: string[], events: string[]) =>
      (
        await q(
          `select event, reason from public.activity_log
            where booking_id = any($1::uuid[]) and event = any($2::text[]) order by event`,
          [bookingIds, events],
        )
      ).map((r) => [r.event, r.reason])
    eq(
      '請假原因不複製：同意退回的 booking.cancelled、同意改期的改出／改入歷程，原因都空白',
      await reasonsOf(
        [b2, b4, nb],
        ['booking.cancelled', 'booking.rescheduled_out', 'booking.rescheduled_in'],
      ),
      [
        ['booking.cancelled', null],
        ['booking.rescheduled_in', null],
        ['booking.rescheduled_out', null],
      ],
    )
    eq(
      '請假原因仍在：請假申請的原因、送出請假那筆歷程的原因都還在（Owner 看得到）',
      [
        ...(
          await q(
            `select reason from public.leave_requests where id = any($1::uuid[]) order by reason`,
            [[l2b, lE]],
          )
        ).map((r) => r.reason),
        ...(
          await q(
            `select reason from public.activity_log
              where subject_id = any($1::uuid[]) and event = 'leave_request.submitted' order by reason`,
            [[l2b, lE]],
          )
        ).map((r) => r.reason),
      ],
      ['受傷', '家裡有事', '受傷', '家裡有事'],
    )
    // 改期去的那位助教（第二位助教）：新預約在自己時段，讀得到新預約與它的歷程，但看不到請假原因
    const asStaff2 = async (sql: string, p: unknown[]) => {
      const r = await call(c.db, U('staff2'), sql, p)
      return r.ok ? r.rows : r.message
    }
    eq(
      '請假原因不複製：改期去的那位助教讀新預約、舊預約、改入歷程都沒有原因，讀不到那筆請假申請',
      [
        await asStaff2(
          `select cancel_reason from public.bookings where id = any($1::uuid[]) order by id`,
          [[b4, nb]],
        ),
        await asStaff2(
          `select reason from public.activity_log where booking_id = $1 and event = 'booking.rescheduled_in'`,
          [nb],
        ),
        await asStaff2(`select id from public.leave_requests where id = $1`, [lE]),
      ],
      [[{ cancel_reason: null }, { cancel_reason: null }], [{ reason: null }], []],
    )
  }

  // 11. 沒附時段卻同意改期
  const b11 = await c.book('A', await c.soon('mOwner', 'sv1'), '預約（沒附時段用）')
  const l11 = await submit('A', b11, '出差')
  await err(
    'resolve_leave_request',
    'Owner 同意改期但學員沒附時段',
    U('owner'),
    FN.resolve,
    [l11, 'approve_reschedule', null],
    'LEAVE_NO_SLOT',
  )

  // 12. Review Focus 5：同意改期時新時段已滿／已關閉／到期日不夠／已開課／被刪除 → 整筆不變
  {
    const bF = await c.book('F', await c.soon('mOwner', 'sv1'), '預約（同意改期：新時段已滿）')
    const tF = await c.far('mOwner', 'sv1')
    const lF = await submit('F', bF, '生病', tF, '（附時段，之後被訂走）')
    await c.book('G', tF, '預約學員F 想改去的時段（訂走）')
    const bH = await c.book('H', await c.soon('mOwner', 'sv1'), '預約（同意改期：新時段已關閉）')
    const tH = await c.far('mOwner', 'sv1')
    const lH = await submit('H', bH, '生病', tH, '（附時段，之後被關閉）')
    await ok('close_slot', 'Owner 關閉學員H 想改去的時段', U('owner'), FN.close, [tH, null])
    const bC = await c.book('C', await c.soon('mOwner', 'sv1'), '預約（同意改期：到期日不夠）')
    const tC = await c.far('mOwner', 'sv1')
    const lC = await submit('C', bC, '生病', tC, '（附 3 天後的時段）')
    await q(
      `update public.customer_purchases set expires_at = now() + interval '2 days' where id = $1`,
      [id.p_C_sv1],
    )
    const bD = await c.book('D', await c.soon('mOwner', 'sv1'), '預約（同意改期：時段被刪除）')
    const tD = await c.far('mOwner', 'sv1')
    const lD = await submit('D', bD, '生病', tD, '（附時段，之後被刪除）')
    await q(`delete from public.availability_slots where id = $1`, [tD])
    const bG = await c.book('G', await c.soon('mOwner', 'sv1'), '預約（同意改期：新時段已開課）')
    const tG = await c.far('mStaff', 'sv1')
    const lG = await submit('G', bG, '生病', tG, '（附助教的時段）')

    const before = await c.fingerprint()
    await err(
      'resolve_leave_request',
      '同意改期：新時段已被訂滿',
      U('owner'),
      FN.resolve,
      [lF, 'approve_reschedule', null],
      'SLOT_UNAVAILABLE',
    )
    await err(
      'resolve_leave_request',
      '同意改期：新時段已關閉',
      U('owner'),
      FN.resolve,
      [lH, 'approve_reschedule', null],
      'SLOT_UNAVAILABLE',
    )
    await err(
      'resolve_leave_request',
      '同意改期：購買到期日早於新時段',
      U('owner'),
      FN.resolve,
      [lC, 'approve_reschedule', null],
      'PURCHASE_EXPIRES_BEFORE_CLASS',
    )
    await err(
      'resolve_leave_request',
      '同意改期：新時段被刪除（附的時段變空）',
      U('owner'),
      FN.resolve,
      [lD, 'approve_reschedule', null],
      'LEAVE_NO_SLOT',
    )
    await at(
      'resolve_leave_request',
      '同意改期：新時段已開課',
      U('owner'),
      [
        [
          `update public.availability_slots set start_at = now() - interval '10 minutes', end_at = now() + interval '20 minutes' where id = $1`,
          [tG],
        ],
      ],
      FN.resolve,
      [lG, 'approve_reschedule', null],
      'SLOT_PAST',
    )
    eq(
      '同意改期失敗的 5 種情況：整個資料庫不變（申請、預約、歷程、明細）',
      await c.fingerprint(),
      before,
    )
    eq(
      '同意改期失敗：4 筆申請仍審核中、預約仍已確認',
      [
        ...(await Promise.all([lF, lH, lC, lG].map(async (l) => (await c.leave(l))?.status))),
        ...(await Promise.all([bF, bH, bC, bG].map((b) => c.status(b)))),
      ],
      [
        'pending',
        'pending',
        'pending',
        'pending',
        'confirmed',
        'confirmed',
        'confirmed',
        'confirmed',
      ],
    )
    await ok(
      'resolve_leave_request',
      '同意改期失敗後，Owner 改為同意退回',
      U('owner'),
      FN.resolve,
      [lF, 'approve_refund', '改退回'],
    )
    eq(
      '改為同意退回：申請 同意退回、說明有存',
      [(await c.leave(lF))?.status, (await c.leave(lF))?.handle_note],
      ['approved_refund', '改退回'],
    )
    await q(
      `update public.customer_purchases set expires_at = now() + interval '60 days' where id = $1`,
      [id.p_C_sv1],
    )
  }

  // 13. 不同意：必填說明；被不同意後不可再送；已處理的不能再處理
  const b13 = await c.book('H', await c.soon('mOwner', 'sv1'), '預約（不同意用）')
  const l13 = await submit('H', b13, '加班')
  {
    const before = await c.fingerprint()
    await err(
      'resolve_leave_request',
      '不同意不填說明',
      U('owner'),
      FN.resolve,
      [l13, 'reject', null],
      'REASON_REQUIRED',
    )
    await err(
      'resolve_leave_request',
      '不同意說明只有空白',
      U('owner'),
      FN.resolve,
      [l13, 'reject', '　 '],
      'REASON_REQUIRED',
    )
    await err(
      'resolve_leave_request',
      '不同意說明 501 字',
      U('owner'),
      FN.resolve,
      [l13, 'reject', LONG],
      'REASON_TOO_LONG',
    )
    await err(
      'resolve_leave_request',
      '無效的決定',
      U('owner'),
      FN.resolve,
      [l13, 'maybe', null],
      'INVALID_DECISION',
    )
    await err(
      'resolve_leave_request',
      '決定是空值',
      U('owner'),
      FN.resolve,
      [l13, null, null],
      'INVALID_DECISION',
    )
    await err(
      'resolve_leave_request',
      '不存在的申請',
      U('owner'),
      FN.resolve,
      [ZERO, 'reject', '不行'],
      'LEAVE_NOT_FOUND',
    )
    // 14. 權限
    await err(
      'resolve_leave_request',
      '學員H 自己處理',
      U('H'),
      FN.resolve,
      [l13, 'approve_refund', null],
      'FORBIDDEN',
    )
    await err(
      'resolve_leave_request',
      '助教處理 Owner 時段的申請',
      U('staff'),
      FN.resolve,
      [l13, 'approve_refund', null],
      'FORBIDDEN',
    )
    await err(
      'resolve_leave_request',
      '平台管理員處理',
      U('admin'),
      FN.resolve,
      [l13, 'approve_refund', null],
      'FORBIDDEN',
    )
    await err(
      'resolve_leave_request',
      '已移除的助教處理',
      U('removed'),
      FN.resolve,
      [l13, 'approve_refund', null],
      'FORBIDDEN',
    )
    await err(
      'resolve_leave_request',
      '別的教練團隊的 Owner 處理',
      U('owner2'),
      FN.resolve,
      [l13, 'approve_refund', null],
      'FORBIDDEN',
    )
    await at(
      'resolve_leave_request',
      '開課時間＝現在（剛好開課 → 不能再處理）',
      U('owner'),
      [
        [
          `update public.availability_slots set start_at = now(), end_at = now() + interval '30 minutes'
          where id = (select slot_id from public.bookings where id = $1)`,
          [b13],
        ],
      ],
      FN.resolve,
      [l13, 'approve_refund', null],
      'SLOT_STARTED',
    )
    eq(
      '處理被擋的 12 種情況：整個資料庫不變、申請仍審核中',
      [await c.fingerprint(), (await c.leave(l13))?.status],
      [before, 'pending'],
    )
  }
  const ledger13 = await c.ledgerOf(b13)
  await ok('resolve_leave_request', 'Owner 不同意（有說明）', U('owner'), FN.resolve, [
    l13,
    'reject',
    '這週無法補課',
  ])
  eq(
    '不同意：申請 不同意、說明有存；預約維持已確認、明細不變',
    [
      (await c.leave(l13))?.status,
      (await c.leave(l13))?.handle_note,
      await c.status(b13),
      await c.ledgerOf(b13),
    ],
    ['rejected', '這週無法補課', 'confirmed', ledger13],
  )
  await err(
    'submit_leave_request',
    '學員H 被不同意後再送',
    U('H'),
    FN.submit,
    [b13, '加班', null],
    'LEAVE_ALREADY_REJECTED',
  )
  await err(
    'resolve_leave_request',
    '已處理的申請再處理',
    U('owner'),
    FN.resolve,
    [l13, 'approve_refund', null],
    'INVALID_STATE',
  )
  await err(
    'withdraw_leave_request',
    '學員H 撤回已處理的申請',
    U('H'),
    FN.withdraw,
    [l13],
    'INVALID_STATE',
  )

  // 15. 助教處理自己時段的申請，同意改期到別的成員的時段（權限看舊時段）
  const bS = await c.book('A', await c.soon('mStaff', 'sv1'), '預約助教時段（助教處理用）')
  const tS = await c.far('mOwner', 'sv1')
  const lS = await submit('A', bS, '生病', tS, '（附 Owner 的時段）')
  await ok('resolve_leave_request', '助教同意改期到 Owner 的時段', U('staff'), FN.resolve, [
    lS,
    'approve_reschedule',
    '好',
  ])
  eq(
    '助教同意改期：申請處理人＝助教、舊預約取消人身分＝staff',
    [(await c.leave(lS))?.handled_by, (await c.booking(bS)).cancel_actor_role],
    [id.staff, 'staff'],
  )
  // 同意改期進入團班剛好達開班人數 → 新時段成班
  {
    const gT = await c.far('mOwner', 'sv2')
    await c.book('E', gT, '預約團班（同意改期成班用，第 1 位）')
    const bGs = await c.book('G', await c.soon('mOwner', 'sv2'), '預約團班（已過期限）')
    const lGs = await submit('G', bGs, '生病', gT, '（附團班時段）')
    await ok(
      'resolve_leave_request',
      'Owner 同意改期進團班（達開班人數）',
      U('owner'),
      FN.resolve,
      [lGs, 'approve_reschedule', null],
    )
    c.rec.ok('同意改期進團班達開班人數：新時段有成班時間', (await c.slotRow(gT)).formed_at !== null)
  }

  // =========================================================================
  // 三、Review Focus 6：失效（教練取消、關閉時段、代改期、學員簽到、臨時取消）
  // =========================================================================
  const voidCheck = async (label: string, lid: string, cause: string) => {
    const l = await c.leave(lid)
    eq(
      `失效（${label}）：申請 已失效、系統處理、沒有處理人`,
      [l?.status, l?.handled_by_system, l?.handled_by],
      ['void', true, null],
    )
    eq(
      `失效（${label}）：歷程 leave_request.voided（cause＝${cause}）`,
      (
        await q(
          `select detail->>'cause' cause from public.activity_log where subject_id = $1 and event = 'leave_request.voided'`,
          [lid],
        )
      ).map((x) => x.cause),
      [cause],
    )
  }
  {
    const v1 = await c.book('B', await c.soon('mOwner', 'sv1'), '預約（失效：教練取消）')
    const lv1 = await submit('B', v1, '生病')
    await ok('cancel_booking', 'Owner 取消有審核中請假的預約', U('owner'), FN.cancel, [
      v1,
      '教練生病',
    ])
    await voidCheck('教練取消', lv1, 'booking_cancelled')

    const sv2 = await c.soon('mOwner', 'sv1')
    const v2 = await c.book('C', sv2, '預約（失效：關閉時段）')
    const lv2 = await submit('C', v2, '生病')
    await ok('close_slot', 'Owner 關閉有審核中請假的時段', U('owner'), FN.close, [sv2, '場地維修'])
    await voidCheck('關閉時段', lv2, 'booking_cancelled')

    const v3 = await c.book('D', await c.soon('mOwner', 'sv1'), '預約（失效：教練代改期）')
    const lv3 = await submit('D', v3, '生病', await c.far('mOwner', 'sv1'), '（附時段）')
    await ok('reschedule_booking', 'Owner 代改期有審核中請假的預約', U('owner'), FN.reschedule, [
      v3,
      await c.far('mOwner', 'sv1'),
      '換時間',
    ])
    await voidCheck('教練代改期', lv3, 'booking_rescheduled')

    const v4 = await c.book(
      'E',
      await c.checkinSlot('mOwner', 'sv1'),
      '預約（失效：學員簽到，5 分鐘後開課）',
    )
    const lv4 = await submit('E', v4, '可能遲到')
    await ok('checkin_booking', '學員E 簽到（有審核中請假）', U('E'), FN.checkin, [v4])
    await voidCheck('學員簽到', lv4, 'checked_in')

    const v5 = await c.book('F', await c.soon('mOwner', 'sv1'), '預約（失效：臨時取消）')
    const lv5 = await submit('F', v5, '生病')
    await ok('late_cancel_booking', 'Owner 代登有審核中請假的臨時取消', U('owner'), FN.late, [
      v5,
      '沒來',
    ])
    await voidCheck('學員臨時取消', lv5, 'booking_cancelled')
  }

  // =========================================================================
  // 四、開課自動不同意、第二次提醒（計畫 T15-17、18）
  // =========================================================================
  /**
   * 在同一個交易裡造「時段（第二位助教）＋已確認預約（扣堂、寫明細）＋審核中請假」，
   * 時段開課時間與申請建立時間都是相對於 now() 的 SQL 運算式。回傳前置句子與各 id。
   */
  const pendingLeaveSetup = (
    member: string,
    cust: string,
    startExpr: string,
    createdExpr: string,
  ) => {
    const slot = randomUUID()
    const booking = randomUUID()
    const lid = randomUUID()
    const p = id[`p_${cust}_sv1`]
    const setup: SetupSql[] = [
      [
        `insert into public.availability_slots (id, tenant_id, member_id, service_id, start_at, end_at)
         values ($1, $2, $3, $4, ${startExpr}, ${startExpr} + interval '30 minutes')`,
        [slot, id.tenant, id[member], id.sv1],
      ],
      [
        `insert into public.bookings (id, tenant_id, slot_id, customer_id, service_id, status, purchase_id)
         values ($1, $2, $3, $4, $5, 'confirmed', $6)`,
        [booking, id.tenant, slot, id[cust], id.sv1, p],
      ],
      [`update public.customer_purchases set classes_used = classes_used + 1 where id = $1`, [p]],
      [
        `insert into public.class_ledger (purchase_id, booking_id, delta, reason_code) values ($1, $2, -1, 'booking')`,
        [p, booking],
      ],
      [
        `insert into public.leave_requests (id, tenant_id, booking_id, customer_id, reason, created_at)
         values ($1, $2, $3, $4, '測試', ${createdExpr})`,
        [lid, id.tenant, booking, id[cust]],
      ],
    ]
    return { setup, slot, booking, lid }
  }
  {
    // 已開課的審核中申請（直接造）
    const sp = await c.past('mOwner', 'sv1')
    const bp = await c.insertBooking('confirmed', sp, 'G')
    const lp = (
      await q(
        `insert into public.leave_requests (tenant_id, booking_id, customer_id, reason) values ($1, $2, $3, '已開課') returning id`,
        [id.tenant, bp, id.G],
      )
    )[0].id
    const pendingBefore = (
      await q(
        `select id from public.leave_requests where status = 'pending' and id <> $1 order by id`,
        [lp],
      )
    ).map((x) => x.id)
    const rows = await ok(
      'expire_leave_requests',
      'service_role 呼叫（有 1 筆已開課）',
      SERVICE,
      FN.expire,
      [],
    )
    eq(
      '開課自動不同意：只回傳已開課的那筆',
      rows.map((x) => [x.request_id, x.request_booking_id, x.request_customer_id]),
      [[lp, bp, id.G]],
    )
    const l = await c.leave(lp)
    eq(
      '開課自動不同意：不同意、系統處理、沒有處理人',
      [l?.status, l?.handled_by_system, l?.handled_by],
      ['rejected', true, null],
    )
    eq(
      '開課自動不同意：歷程 auto_rejected 一筆（系統）',
      await q(`select event, actor_role from public.activity_log where subject_id = $1`, [lp]),
      [{ event: 'leave_request.auto_rejected', actor_role: 'system' }],
    )
    eq('開課自動不同意：預約仍已確認（交給點名處理）', await c.status(bp), 'confirmed')
    eq(
      '開課自動不同意：還沒開課的審核中申請不受影響',
      (await q(`select id from public.leave_requests where status = 'pending' order by id`)).map(
        (x) => x.id,
      ),
      pendingBefore,
    )
    const rows2 = await ok('expire_leave_requests', 'service_role 重跑', SERVICE, FN.expire, [])
    eq(
      '開課自動不同意重跑：0 筆、歷程不重複',
      [rows2.length, (await leaveEvents(lp)).length],
      [0, 1],
    )
    // 臨界值：開課時間＝現在 → 算已開課
    const e = pendingLeaveSetup('mStaff2', 'H', 'now()', 'now()')
    const re = await at(
      'expire_leave_requests',
      'service_role：開課時間＝現在（剛好開課 → 自動不同意）',
      SERVICE,
      e.setup,
      FN.expire,
      [],
      'ok',
    )
    eq(
      '開課時間＝現在：回傳那一筆',
      re.map((x) => x.request_id),
      [e.lid],
    )
    const e2 = pendingLeaveSetup('mRemoved', 'H', "now() + interval '1 second'", 'now()')
    const re2 = await at(
      'expire_leave_requests',
      'service_role：開課時間＝現在 + 1 秒（還沒開課 → 不處理）',
      SERVICE,
      e2.setup,
      FN.expire,
      [],
      'ok',
    )
    eq(
      '開課前 1 秒：不回傳',
      re2.map((x) => x.request_id),
      [],
    )
  }
  {
    // 第二次提醒（提醒提前量取自平台設定：2 小時）
    const r1 = pendingLeaveSetup(
      'mStaff',
      'A',
      "now() + interval '90 minutes'",
      "now() - interval '1 day'",
    )
    await at(
      'leave_requests_due_reminder',
      '造資料：90 分鐘後開課、1 天前送出',
      SERVICE,
      r1.setup,
      'select 1',
      [],
      'ok',
    )
    const r2 = pendingLeaveSetup(
      'mStaff2',
      'B',
      "now() + interval '100 minutes'",
      "now() - interval '10 minutes'",
    )
    await at(
      'leave_requests_due_reminder',
      '造資料：100 分鐘後開課、10 分鐘前送出（已在提醒時間內才送）',
      SERVICE,
      r2.setup,
      'select 1',
      [],
      'ok',
    )
    const r3 = pendingLeaveSetup(
      'mRemoved',
      'C',
      "now() + interval '5 hours'",
      "now() - interval '1 day'",
    )
    await at(
      'leave_requests_due_reminder',
      '造資料：5 小時後開課、1 天前送出（還沒到提醒時間）',
      SERVICE,
      r3.setup,
      'select 1',
      [],
      'ok',
    )
    const rem = (
      await ok('leave_requests_due_reminder', 'service_role 第 1 次', SERVICE, FN.remind, [])
    ).map((x) => x.request_id)
    eq(
      '第二次提醒：較早送出、已進入提醒時間的回傳；提醒時間內才送出的、還沒到提醒時間的不回傳',
      [rem.includes(r1.lid), rem.includes(r2.lid), rem.includes(r3.lid)],
      [true, false, false],
    )
    eq(
      '第二次提醒：歷程 leave_request.reminded 一筆（系統）',
      await q(
        `select actor_role from public.activity_log where subject_id = $1 and event = 'leave_request.reminded'`,
        [r1.lid],
      ),
      [{ actor_role: 'system' }],
    )
    const rem2 = (
      await ok('leave_requests_due_reminder', 'service_role 第 2 次', SERVICE, FN.remind, [])
    ).map((x) => x.request_id)
    eq('第二次提醒：再呼叫不再回傳同一筆', rem2.includes(r1.lid), false)
    // 臨界值：開課時間－提醒提前量＝現在（剛好進入）→ 回傳；申請建立時間＝提醒時間點（不是「之前」）→ 不回傳
    const r4 = pendingLeaveSetup(
      'mStaff',
      'D',
      "now() + interval '2 hours'",
      "now() - interval '1 hour'",
    )
    const rem4 = await at(
      'leave_requests_due_reminder',
      'service_role：開課－提前量＝現在（剛好進入提醒時間）',
      SERVICE,
      r4.setup,
      FN.remind,
      [],
      'ok',
    )
    eq('剛好進入提醒時間：回傳', rem4.map((x) => x.request_id).includes(r4.lid), true)
    const r5 = pendingLeaveSetup('mRemoved', 'E', "now() + interval '2 hours'", 'now()')
    const rem5 = await at(
      'leave_requests_due_reminder',
      'service_role：申請建立時間＝提醒時間點',
      SERVICE,
      r5.setup,
      FN.remind,
      [],
      'ok',
    )
    eq(
      '申請在提醒時間點才送出：不回傳（送出當下已通知過）',
      rem5.map((x) => x.request_id).includes(r5.lid),
      false,
    )
  }

  // =========================================================================
  // 五、讀取範圍（計畫 T15-20）
  // =========================================================================
  {
    // Owner 時段的一筆審核中申請：助教讀不到、也不能處理（2026-12-03 terry 決定，收回 12/2 的放寬；
    // 助教只經由 team_pending_leave_booking_ids 知道這筆預約有審核中的申請，見下面「六」）
    const bRead = await c.book('B', await c.soon('mOwner', 'sv1'), '預約（讀取範圍：Owner 時段）')
    const lRead = await submit('B', bRead, '生病', null, '（Owner 時段，助教讀取用）')
    const all = await q(
      `select lr.id, lr.customer_id, lr.tenant_id, s.member_id
         from public.leave_requests lr join public.bookings b on b.id = lr.booking_id
         join public.availability_slots s on s.id = b.slot_id order by lr.id`,
    )
    const inTenant = all.filter((x) => x.tenant_id === id.tenant)
    const ids = (rows: { id: string }[]) => rows.map((x) => x.id).sort()
    const see = async (who: string) => {
      const r = await call(c.db, U(who), `select id from public.leave_requests order by id`)
      return r.ok ? ids(r.rows) : [`錯誤：${r.message}`]
    }
    eq(
      '讀取：學員A 只看到自己的申請',
      await see('A'),
      ids(all.filter((x) => x.customer_id === id.A)),
    )
    eq(
      '讀取：學員F 只看到自己的申請（看不到別的學員的）',
      await see('F'),
      ids(all.filter((x) => x.customer_id === id.F)),
    )
    // 2026-12-03：改回「助教只看到自己時段的申請」（12/2 曾放寬成整個教練團隊，已收回）
    eq(
      '讀取：助教只看到自己時段的申請',
      await see('staff'),
      ids(all.filter((x) => x.member_id === id.mStaff)),
    )
    eq(
      '讀取：第二位助教只看到自己時段的申請',
      await see('staff2'),
      ids(all.filter((x) => x.member_id === id.mStaff2)),
    )
    eq(
      '讀取：助教、第二位助教都讀不到 Owner 時段那一筆',
      [(await see('staff')).includes(lRead), (await see('staff2')).includes(lRead)],
      [false, false],
    )
    {
      const before = await c.fingerprint()
      await err(
        'resolve_leave_request',
        '助教讀不到 Owner 時段的申請，處理（同意退回）也被擋',
        U('staff'),
        FN.resolve,
        [lRead, 'approve_refund', null],
        'FORBIDDEN',
      )
      await err(
        'resolve_leave_request',
        '第二位助教處理 Owner 時段的申請（不同意）被擋',
        U('staff2'),
        FN.resolve,
        [lRead, 'reject', '不行'],
        'FORBIDDEN',
      )
      eq(
        '助教處理別的時段的申請被擋：整個資料庫不變、申請仍審核中',
        [await c.fingerprint(), (await c.leave(lRead))?.status],
        [before, 'pending'],
      )
    }
    eq('讀取：Owner 看到整個教練團隊的申請', await see('owner'), ids(inTenant))
    eq('讀取：平台管理員看到全部', await see('admin'), ids(all))
    eq('讀取：別的教練團隊的 Owner 看不到', await see('owner2'), [])
    eq('讀取：已移除的助教看不到', await see('removed'), [])
    const anon = await call(c.db, ANON, `select id from public.leave_requests`)
    c.rec.ok(
      '讀取：未登入被擋（沒有讀取權限）',
      !anon.ok && anon.message.includes('permission denied'),
      JSON.stringify(anon),
    )
    c.rec.ok(
      '讀取範圍的資料不是空的（學員A、助教各至少 1 筆）',
      all.some((x) => x.customer_id === id.A) && all.some((x) => x.member_id === id.mStaff),
    )
  }

  // =========================================================================
  // 六、教練團隊的「有請假申請」標記：team_pending_leave_booking_ids（2026-12-03 terry 決定）
  //    助教看別的教練時段，只看得到「有請假申請」的標記（與從預約表讀的學員名字），
  //    看不到原因與處理說明——函式只回預約 id。
  // =========================================================================
  {
    const TEAM = 'select * from public.team_pending_leave_booking_ids($1)'
    const pendingOf = async (tenant: string) =>
      (
        await q(
          `select booking_id from public.leave_requests where tenant_id = $1 and status = 'pending'`,
          [tenant],
        )
      )
        .map((x) => x.booking_id as string)
        .sort()
    /** 結果的唯一一欄（預約 id），排序後比對 */
    const bids = (rows: Record<string, unknown>[]) =>
      rows.map((x) => x.team_pending_leave_booking_ids as string).sort()
    // 助教時段的一筆審核中申請（再加一筆，確定「自己時段的」也在結果裡）
    const bStaffSlot = await c.book('G', await c.soon('mStaff', 'sv1'), '預約（標記用：助教時段）')
    const lStaffSlot = await submit('G', bStaffSlot, '生病', null, '（助教時段，標記用）')
    const expected = await pendingOf(id.tenant!)
    // Owner 時段的審核中申請（助教讀不到這些申請本身，但要拿得到標記）
    const ownerPend = (
      await q(
        `select lr.booking_id from public.leave_requests lr
           join public.bookings b on b.id = lr.booking_id
           join public.availability_slots s on s.id = b.slot_id
          where lr.tenant_id = $1 and lr.status = 'pending' and s.member_id = $2`,
        [id.tenant, id.mOwner],
      )
    ).map((x) => x.booking_id as string)
    c.rec.ok(
      '標記：資料不是空的（Owner 時段至少 1 筆審核中、助教時段 1 筆審核中）',
      ownerPend.length > 0 && expected.includes(bStaffSlot),
    )

    const rStaff = await ok('team_pending_leave_booking_ids', '標記：助教呼叫', U('staff'), TEAM, [
      id.tenant,
    ])
    eq('標記：助教拿到這個教練團隊全部審核中申請的預約 id', bids(rStaff), expected)
    eq(
      '標記：助教的結果含 Owner 時段的、也含自己時段的',
      [ownerPend.every((b) => bids(rStaff).includes(b)), bids(rStaff).includes(bStaffSlot)],
      [true, true],
    )
    eq(
      '標記：回傳只有一欄（預約 id），沒有原因、處理說明、申請 id',
      [...new Set(rStaff.map((x) => Object.keys(x).join(',')))],
      ['team_pending_leave_booking_ids'],
    )
    for (const [who, label] of [
      ['owner', 'Owner'],
      ['staff2', '第二位助教'],
      ['admin', '平台管理員'],
    ] as const) {
      const r = await ok('team_pending_leave_booking_ids', `標記：${label}呼叫`, U(who), TEAM, [
        id.tenant,
      ])
      eq(`標記：${label}拿到的與助教相同（全部審核中申請的預約 id）`, bids(r), expected)
    }
    // 已處理的申請不在結果裡（只看「那筆預約沒有另一筆審核中申請」的，撤回後再送的那種排除）
    const handled = await q(
      `select lr.status, lr.booking_id from public.leave_requests lr
        where lr.tenant_id = $1 and lr.status <> 'pending'
          and not exists (select 1 from public.leave_requests p
                           where p.booking_id = lr.booking_id and p.status = 'pending')`,
      [id.tenant],
    )
    const handledStatuses = [...new Set(handled.map((x) => x.status as string))].sort()
    c.rec.ok(
      '標記：資料裡有已處理的申請（不同意、同意退回、撤回）',
      ['approved_refund', 'rejected', 'withdrawn'].every((s) => handledStatuses.includes(s)),
      JSON.stringify(handledStatuses),
    )
    eq(
      '標記：已處理的申請（不同意、同意退回、撤回等）不在結果裡',
      handled.filter((x) => bids(rStaff).includes(x.booking_id as string)),
      [],
    )
    // 不能呼叫的身分、不能查的租戶
    for (const [who, label] of [
      ['removed', '已移除的助教'],
      ['F', '學員F'],
      ['owner2', '別的教練團隊的 Owner'],
    ] as const) {
      await err(
        'team_pending_leave_booking_ids',
        `標記：${label}呼叫 → NOT_ALLOWED`,
        U(who),
        TEAM,
        [id.tenant],
        'NOT_ALLOWED',
      )
    }
    await err(
      'team_pending_leave_booking_ids',
      '標記：助教傳別的教練團隊的 id → NOT_ALLOWED',
      U('staff'),
      TEAM,
      [id.tenant2],
      'NOT_ALLOWED',
    )
    await err(
      'team_pending_leave_booking_ids',
      '標記：助教傳空值 → NOT_ALLOWED',
      U('staff'),
      TEAM,
      [null],
      'NOT_ALLOWED',
    )
    const rAnon = await call(c.db, ANON, TEAM, [id.tenant])
    c.rec.ok(
      '標記：未登入被擋（沒有執行權限）',
      !rAnon.ok && rAnon.message.includes('permission denied'),
      JSON.stringify(rAnon),
    )
    // 撤回後就不在結果裡
    await ok('withdraw_leave_request', '學員G 撤回（標記用）', U('G'), FN.withdraw, [lStaffSlot])
    const rAfter = await ok(
      'team_pending_leave_booking_ids',
      '標記：撤回後助教再呼叫',
      U('staff'),
      TEAM,
      [id.tenant],
    )
    eq(
      '標記：撤回後那筆預約不在結果裡，其他不變',
      bids(rAfter),
      expected.filter((b) => b !== bStaffSlot),
    )
  }

  eq('全部購買「已用堂數＝−明細加總」', await c.ledgerMismatches(), [])
})

describe('bfv2 P2 請假申請（計畫任務 15）', () => {
  registerChecks(c.rec.results)
})
