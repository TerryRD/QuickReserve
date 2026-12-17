/**
 * 預約流程改版 v2 第 2 階段：權限（規格 §12 最終版、§14.1；計畫 Global Constraints、Review Focus 第 9 點）。
 *
 * 一、每支函式的執行權限：沒登入（anon）／登入者（authenticated）／後端身分（service_role）。
 * 二、沒登入的人呼叫任何一支 → 被擋。
 * 三、後端身分呼叫給登入者用的函式：沒有「操作人」→ 只有預約與簽到可以，其餘被擋。
 * 四、平台管理員、已移除的助教、別的教練團隊的 Owner、別人的助教 → 被擋（只限 Owner 的動作助教也被擋）。
 * 五、直接寫資料表（leave_requests、bookings、class_ledger、activity_log）→ 被擋或寫不進去。
 */
import { describe } from 'vitest'
import { bootP2, FN } from './helpers/bfv2-p2'
import { ANON, call, registerChecks, SERVICE } from './helpers/harness'

const c = await bootP2()
const { id, U, ok, err, eq, q } = c

/** 函式簽章 → 預期的執行權限 [anon, authenticated, service_role] */
const EXEC: Record<string, [boolean, boolean, boolean]> = {
  // 給登入者用（函式內再檢查身分）
  'book_with_purchase(uuid,uuid,text,uuid)': [false, true, true],
  'confirm_booking(uuid)': [false, true, true],
  'cancel_booking(uuid,text)': [false, true, true],
  'late_cancel_booking(uuid,text)': [false, true, true],
  'reschedule_booking(uuid,uuid,text)': [false, true, true],
  'close_slot(uuid,text)': [false, true, true],
  'checkin_booking(uuid)': [false, true, true],
  'slot_formation_info(uuid)': [false, true, true],
  'submit_leave_request(uuid,text,uuid)': [false, true, true],
  'withdraw_leave_request(uuid)': [false, true, true],
  'resolve_leave_request(uuid,text,text)': [false, true, true],
  // 2026-12-03 新增：教練團隊有審核中請假申請的預約 id（標記用；函式內只准在職成員與平台管理員）
  'team_pending_leave_booking_ids(uuid)': [false, true, true],
  // 只給排程（後端身分）
  'auto_cancel_group_slot(uuid)': [false, false, true],
  'auto_cancel_unformed_slots()': [false, false, true],
  'expire_leave_requests()': [false, false, true],
  'leave_requests_due_reminder()': [false, false, true],
  'checkin_reminder_due()': [false, false, true],
  'group_auto_cancel_due()': [false, false, true],
  // 輔助函式：登入者與沒登入都不可直接呼叫
  'slot_active_count(uuid)': [false, false, true],
  'refresh_slot_status(uuid)': [false, false, true],
  'mark_slot_formed(uuid)': [false, false, true],
  'platform_setting_int(text)': [false, false, true],
  'refund_class(uuid,text,uuid)': [false, false, true],
  'refund_class_and_disposition(uuid,text,uuid,text,text)': [false, false, true],
  'void_pending_leave(uuid,text)': [false, false, true],
  'void_pending_substitution(uuid,uuid,text)': [false, false, true],
  'reschedule_booking_core(uuid,uuid,text,text,boolean,text)': [false, false, true],
  // 2026-12-02 新增：送出請假時檢查附的時段（與 reschedule_booking_core 同一套條件）
  'check_leave_reschedule_target(uuid,uuid)': [false, false, true],
}

await c.rec.run(async () => {
  // =========================================================================
  // 一、執行權限
  // =========================================================================
  for (const [sig, want] of Object.entries(EXEC)) {
    const r = await q(
      `select has_function_privilege('anon', p.oid, 'execute') a,
              has_function_privilege('authenticated', p.oid, 'execute') u,
              has_function_privilege('service_role', p.oid, 'execute') s
         from pg_proc p where p.oid = to_regprocedure('public.' || $1)`,
      [sig],
    )
    eq(
      `執行權限 ${sig}：沒登入／登入者／後端身分＝${want.map((x) => (x ? '可' : '不可')).join('／')}`,
      r.map((x) => [x.a, x.u, x.s]),
      [want],
    )
  }

  // ---- 造資料
  const s = await c.far('mOwner', 'sv1')
  const b = await c.book('A', s, '預約（權限檢查用）')
  const bSoon = await c.book('B', await c.soon('mOwner', 'sv1'), '預約（已過取消期限，權限檢查用）')
  const lr = (
    await ok('submit_leave_request', '學員B 送出請假（權限檢查用）', U('B'), FN.submit, [
      bSoon,
      '生病',
      null,
    ])
  )[0]?.id
  const t = await c.far('mOwner', 'sv1')
  const pend = await c.insertBooking('pending', await c.far('mOwner', 'sv1'), 'C')
  const g = await c.far('mOwner', 'sv2')

  // =========================================================================
  // 二、沒登入的人呼叫任何一支 → 沒有執行權限
  // =========================================================================
  const anonCalls: Array<[string, string, unknown[]]> = [
    ['book_with_purchase', FN.book, [t, id.A]],
    ['confirm_booking', FN.confirm, [pend]],
    ['cancel_booking', FN.cancel, [b, '生病']],
    ['late_cancel_booking', FN.late, [bSoon, '沒來']],
    ['reschedule_booking', FN.reschedule, [b, t, null]],
    ['close_slot', FN.close, [s, '場地']],
    ['checkin_booking', FN.checkin, [b]],
    ['slot_formation_info', FN.formation, [g]],
    ['submit_leave_request', FN.submit, [bSoon, '生病', null]],
    ['withdraw_leave_request', FN.withdraw, [lr]],
    ['resolve_leave_request', FN.resolve, [lr, 'reject', '不行']],
    [
      'team_pending_leave_booking_ids',
      'select * from public.team_pending_leave_booking_ids($1)',
      [id.tenant],
    ],
    ['auto_cancel_group_slot', FN.autoGroup, [g]],
    ['auto_cancel_unformed_slots', FN.autoUnformed, []],
    ['expire_leave_requests', FN.expire, []],
    ['leave_requests_due_reminder', FN.remind, []],
    ['refund_class', 'select public.refund_class($1, $2, null)', [b, 'cancel_refund']],
    [
      'reschedule_booking_core',
      `select * from public.reschedule_booking_core($1, $2, 'owner', 'x', false, 'direct')`,
      [b, t],
    ],
  ]
  const before = await c.fingerprint()
  for (const [fn, sql, params] of anonCalls) {
    await err(fn, '沒登入呼叫', ANON, sql, params, 'permission denied')
  }
  // 登入者直接呼叫輔助函式 → 沒有執行權限
  await err(
    'refund_class',
    '學員A 直接呼叫（想自己退堂）',
    U('A'),
    'select public.refund_class($1, $2, null)',
    [b, 'cancel_refund'],
    'permission denied',
  )
  await err(
    'reschedule_booking_core',
    '學員A 直接呼叫（想跳過取消期限）',
    U('A'),
    `select * from public.reschedule_booking_core($1, $2, 'owner', 'x', false, 'direct')`,
    [b, t],
    'permission denied',
  )
  await err(
    'mark_slot_formed',
    '學員A 直接呼叫',
    U('A'),
    'select public.mark_slot_formed($1)',
    [g],
    'permission denied',
  )
  await err(
    'void_pending_leave',
    '學員A 直接呼叫',
    U('A'),
    `select public.void_pending_leave($1, 'x')`,
    [bSoon],
    'permission denied',
  )
  await err(
    'platform_setting_int',
    '學員A 直接呼叫',
    U('A'),
    `select public.platform_setting_int('makeup_grace_days')`,
    [],
    'permission denied',
  )
  await err(
    'refresh_slot_status',
    'Owner 直接呼叫',
    U('owner'),
    'select public.refresh_slot_status($1)',
    [s],
    'permission denied',
  )
  await err(
    'slot_active_count',
    'Owner 直接呼叫',
    U('owner'),
    'select public.slot_active_count($1)',
    [s],
    'permission denied',
  )
  for (const [fn, sql] of [
    ['auto_cancel_group_slot', FN.autoGroup],
    ['auto_cancel_unformed_slots', FN.autoUnformed],
    ['expire_leave_requests', FN.expire],
    ['leave_requests_due_reminder', FN.remind],
  ] as const) {
    await err(
      fn,
      'Owner（登入者）呼叫排程函式',
      U('owner'),
      sql,
      fn === 'auto_cancel_group_slot' ? [g] : [],
      'permission denied',
    )
  }
  eq('沒登入與直接呼叫輔助／排程函式：整個資料庫不變', await c.fingerprint(), before)

  // =========================================================================
  // 三、後端身分（service_role）呼叫給登入者的函式
  // =========================================================================
  {
    const before2 = await c.fingerprint()
    await err(
      'confirm_booking',
      'service_role 呼叫（沒有操作人）',
      SERVICE,
      FN.confirm,
      [pend],
      'FORBIDDEN',
    )
    await err(
      'cancel_booking',
      'service_role 呼叫（沒有操作人）',
      SERVICE,
      FN.cancel,
      [b, '生病'],
      'FORBIDDEN',
    )
    await err(
      'late_cancel_booking',
      'service_role 呼叫（沒有操作人）',
      SERVICE,
      FN.late,
      [bSoon, '沒來'],
      'FORBIDDEN',
    )
    await err(
      'reschedule_booking',
      'service_role 呼叫（沒有操作人）',
      SERVICE,
      FN.reschedule,
      [b, t, '調課'],
      'FORBIDDEN',
    )
    await err(
      'close_slot',
      'service_role 呼叫（沒有操作人）',
      SERVICE,
      FN.close,
      [s, '場地'],
      'FORBIDDEN',
    )
    await err(
      'submit_leave_request',
      'service_role 呼叫（沒有操作人）',
      SERVICE,
      FN.submit,
      [bSoon, '生病', null],
      'FORBIDDEN',
    )
    await err(
      'withdraw_leave_request',
      'service_role 呼叫（沒有操作人）',
      SERVICE,
      FN.withdraw,
      [lr],
      'FORBIDDEN',
    )
    await err(
      'resolve_leave_request',
      'service_role 呼叫（沒有操作人）',
      SERVICE,
      FN.resolve,
      [lr, 'reject', '不行'],
      'FORBIDDEN',
    )
    eq('service_role 呼叫 8 支需要操作人的函式：整個資料庫不變', await c.fingerprint(), before2)
    await err(
      'team_pending_leave_booking_ids',
      'service_role 呼叫（沒有操作人，不是教練團隊的成員）',
      SERVICE,
      'select * from public.team_pending_leave_booking_ids($1)',
      [id.tenant],
      'NOT_ALLOWED',
    )
    eq(
      'slot_formation_info：service_role 呼叫拿到 0 列（不是有關的人）',
      (await ok('slot_formation_info', 'service_role 呼叫', SERVICE, FN.formation, [g])).length,
      0,
    )
  }

  // =========================================================================
  // 四、身分不對的登入者
  // =========================================================================
  {
    const bStaff2 = await c.book('D', await c.far('mStaff2', 'sv1'), '預約第二位助教的時段')
    const bStaff2Soon = await c.book(
      'E',
      await c.soon('mStaff2', 'sv1'),
      '預約第二位助教的時段（已過期限）',
    )
    const lrStaff2 = (
      await ok('submit_leave_request', '學員E 送出請假（第二位助教的時段）', U('E'), FN.submit, [
        bStaff2Soon,
        '生病',
        null,
      ])
    )[0]?.id
    // 請假申請的讀取（2026-12-03 terry 決定：助教只讀得到自己時段的申請；12/2 的放寬已收回）。
    // 別的教練時段只經由 team_pending_leave_booking_ids 知道「有審核中的申請」（只回預約 id）。
    {
      const sees = async (w: string, lid: string) => {
        const r = await call(c.db, U(w), `select id from public.leave_requests where id = $1`, [
          lid,
        ])
        return r.ok ? r.rows.length === 1 : `錯誤：${r.message}`
      }
      eq(
        '讀取請假申請：助教讀不到第二位助教時段的申請、讀不到 Owner 時段的申請',
        [await sees('staff', lrStaff2), await sees('staff', lr)],
        [false, false],
      )
      eq(
        '讀取請假申請：第二位助教讀得到自己時段的、讀不到 Owner 時段的；Owner 兩筆都讀得到',
        [
          await sees('staff2', lrStaff2),
          await sees('staff2', lr),
          await sees('owner', lrStaff2),
          await sees('owner', lr),
        ],
        [true, false, true, true],
      )
      const marks = (
        await ok(
          'team_pending_leave_booking_ids',
          '助教查教練團隊的請假標記',
          U('staff'),
          'select * from public.team_pending_leave_booking_ids($1)',
          [id.tenant],
        )
      ).map((x) => x.team_pending_leave_booking_ids)
      eq(
        '請假標記：助教讀不到申請本身，但拿得到第二位助教時段、Owner 時段那兩筆預約的標記',
        [marks.includes(bStaff2Soon), marks.includes(bSoon)],
        [true, true],
      )
      eq(
        '讀取請假申請：已移除的助教、別的教練團隊的 Owner、無關的學員F 都讀不到',
        [
          await sees('removed', lrStaff2),
          await sees('owner2', lrStaff2),
          await sees('F', lrStaff2),
        ],
        [false, false, false],
      )
    }
    const pendStaff2 = await c.insertBooking('pending', await c.far('mStaff2', 'sv1'), 'F')
    const sStaff2 = await c.far('mStaff2', 'sv1')
    const before3 = await c.fingerprint()
    const who: Array<[string, string]> = [
      ['admin', '平台管理員'],
      ['removed', '已移除的助教'],
      ['owner2', '別的教練團隊的 Owner'],
      ['F', '無關的學員F'],
    ]
    for (const [w, label] of who) {
      await err('confirm_booking', `${label} 確認待確認`, U(w), FN.confirm, [pend], 'FORBIDDEN')
      await err(
        'cancel_booking',
        `${label} 取消別人的預約`,
        U(w),
        FN.cancel,
        [b, '教練有事'],
        'FORBIDDEN',
      )
      await err(
        'late_cancel_booking',
        `${label} 代登臨時取消`,
        U(w),
        FN.late,
        [bSoon, '沒來'],
        'FORBIDDEN',
      )
      await err(
        'reschedule_booking',
        `${label} 代改期`,
        U(w),
        FN.reschedule,
        [b, t, '調課'],
        'FORBIDDEN',
      )
      await err('close_slot', `${label} 關閉時段`, U(w), FN.close, [s, '場地'], 'FORBIDDEN')
      await err(
        'resolve_leave_request',
        `${label} 處理請假`,
        U(w),
        FN.resolve,
        [lr, 'approve_refund', null],
        'FORBIDDEN',
      )
      await err('checkin_booking', `${label} 替學員簽到`, U(w), FN.checkin, [b], 'FORBIDDEN')
    }
    // 助教只能動自己時段的預約（這裡全是第二位助教的時段）
    await err(
      'confirm_booking',
      '助教確認第二位助教時段的待確認',
      U('staff'),
      FN.confirm,
      [pendStaff2],
      'FORBIDDEN',
    )
    await err(
      'cancel_booking',
      '助教取消第二位助教時段的預約',
      U('staff'),
      FN.cancel,
      [bStaff2, '教練有事'],
      'FORBIDDEN',
    )
    await err(
      'reschedule_booking',
      '助教代改第二位助教時段的預約',
      U('staff'),
      FN.reschedule,
      [bStaff2, t, '調課'],
      'FORBIDDEN',
    )
    await err(
      'close_slot',
      '助教關閉第二位助教的時段',
      U('staff'),
      FN.close,
      [sStaff2, '場地'],
      'FORBIDDEN',
    )
    await err(
      'resolve_leave_request',
      '助教處理第二位助教時段的請假',
      U('staff'),
      FN.resolve,
      [lrStaff2, 'approve_refund', null],
      'FORBIDDEN',
    )
    await err(
      'late_cancel_booking',
      '第二位助教代登自己時段的臨時取消（只限 Owner）',
      U('staff2'),
      FN.late,
      [bStaff2Soon, '沒來'],
      'FORBIDDEN',
    )
    eq('身分不對的 34 次呼叫：整個資料庫不變', await c.fingerprint(), before3)
    // 對照：同一批動作由對的人做可以
    await ok('confirm_booking', '第二位助教確認自己時段的待確認', U('staff2'), FN.confirm, [
      pendStaff2,
    ])
    await ok('resolve_leave_request', '第二位助教處理自己時段的請假', U('staff2'), FN.resolve, [
      lrStaff2,
      'reject',
      '這次不行',
    ])
    await ok('late_cancel_booking', 'Owner 代登第二位助教時段的臨時取消', U('owner'), FN.late, [
      bStaff2Soon,
      '沒來',
    ])
    await ok('cancel_booking', '第二位助教取消自己時段的預約', U('staff2'), FN.cancel, [
      bStaff2,
      '教練有事',
    ])
  }

  // =========================================================================
  // 五、直接寫資料表
  // =========================================================================
  {
    const before4 = await c.fingerprint()
    await err(
      'leave_requests',
      '學員A 直接新增請假申請',
      U('A'),
      `insert into public.leave_requests (tenant_id, booking_id, customer_id, reason) values ($1, $2, $3, '自己寫')`,
      [id.tenant, b, id.A],
      'permission denied',
    )
    await err(
      'leave_requests',
      '學員B 直接把自己的申請改成同意退回',
      U('B'),
      `update public.leave_requests set status = 'approved_refund', handled_at = now() where id = $1`,
      [lr],
      'permission denied',
    )
    await err(
      'leave_requests',
      'Owner 直接刪除申請',
      U('owner'),
      `delete from public.leave_requests where id = $1`,
      [lr],
      'permission denied',
    )
    await err(
      'leave_requests',
      '沒登入讀申請',
      ANON,
      `select * from public.leave_requests`,
      [],
      'permission denied',
    )
    const upd = await call(
      c.db,
      U('A'),
      `update public.bookings set status = 'cancelled' where id = $1 returning id`,
      [b],
    )
    c.rec.ok(
      'bookings：學員A 直接改自己的預約 → 0 列被改（沒有更新規則）',
      upd.ok ? upd.rows.length === 0 : true,
      JSON.stringify(upd),
    )
    const ins = await call(
      c.db,
      U('A'),
      `insert into public.bookings (tenant_id, slot_id, customer_id, service_id, status, purchase_id) values ($1, $2, $3, $4, 'confirmed', $5)`,
      [id.tenant, t, id.A, id.sv1, id.p_A_sv1],
    )
    c.rec.ok('bookings：學員A 直接新增預約 → 被擋', !ins.ok, JSON.stringify(ins))
    const led = await call(
      c.db,
      U('A'),
      `insert into public.class_ledger (purchase_id, booking_id, delta, reason_code) values ($1, $2, 1, 'cancel_refund')`,
      [id.p_A_sv1, b],
    )
    c.rec.ok('class_ledger：學員A 直接新增明細 → 被擋', !led.ok, JSON.stringify(led))
    const act = await call(
      c.db,
      U('owner'),
      `insert into public.activity_log (tenant_id, subject_type, subject_id, event, actor_role) values ($1, 'booking', $2, 'booking.cancelled', 'owner')`,
      [id.tenant, b],
    )
    c.rec.ok('activity_log：Owner 直接新增歷程 → 被擋', !act.ok, JSON.stringify(act))
    const pur = await call(
      c.db,
      U('A'),
      `update public.customer_purchases set classes_used = 0 where id = $1 returning id`,
      [id.p_A_sv1],
    )
    c.rec.ok(
      'customer_purchases：學員A 直接改已用堂數 → 被擋或 0 列',
      !pur.ok || pur.rows.length === 0,
      JSON.stringify(pur),
    )
    eq('直接寫資料表：整個資料庫不變', await c.fingerprint(), before4)
  }

  eq('全部購買「已用堂數＝−明細加總」', await c.ledgerMismatches(), [])
})

describe('bfv2 P2 權限（規格 §12）', () => {
  registerChecks(c.rec.results)
})
