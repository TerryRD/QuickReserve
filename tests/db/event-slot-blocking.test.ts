/**
 * 活動擋住同時間的時段（supabase/migrations/20261204100000_event_slot_blocking.sql）。
 * 規則（規格 §13.1、§15.2；影響清單做法二）：活動是開放報名或停止報名、還沒結束時，
 * 帶活動的教練名下、時間與活動重疊的時段，學員不可以預約、不可以改期進去；已經有人預約的不動。
 *
 * 三個資料庫：
 *   1. 全部 migration（含第 2 階段）：影響清單第 6 節的每一組，加上權限與請假同意改期。
 *   2. 不載入第 2 階段 5 個檔（＝第 1 階段的預約、改期函式）：第 1、2、5 組的核心案例再跑一次，
 *      證明第 2 階段不論先上還是後上都擋得到。
 *   3. 先不跑本檔、造好資料後再跑：檔頭「還原」那段實際跑一次，結果與加本檔之前相同；之後再跑本檔仍可以。
 *
 * 現有的資料庫檢查都在「沒有任何活動」的情形下跑，加上本檔後仍全過，就是「沒有活動時現有流程不變」的證明。
 */
import { describe } from 'vitest'
import { bootP2, FN, P2_ALL, type P2Ctx } from './helpers/bfv2-p2'
import {
  DAY_MIN as D,
  createEvent,
  EVENT_SLOT_BLOCKING,
  restoreSqlOf,
} from './helpers/event-slot-blocking'
import {
  ANON,
  createPurchase,
  createSlot,
  registerChecks,
  SERVICE,
  SUPER,
  type Row,
  type Who,
} from './helpers/harness'
import { runMigrationFile } from './helpers/pglite'

const BLOCKED = 'SLOT_EVENT_BLOCKED'
const PBS =
  "select id from public.public_bookable_slots($1, $2, now(), now() + interval '62 days') order by start_at"
const IS_BLOCKED = 'select public.slot_blocked_by_event($1) as b'

/** 第幾天的幾點幾分（現在起的分鐘數） */
const dayAt = (day: number, hour: number, minute = 0) => day * D + hour * 60 + minute

/** 共用的小工具：列出公開時段、問有沒有被擋、直接寫預約 */
function toolsOf(c: P2Ctx) {
  const { db, id, q } = c
  /** 沒登入的人看到的公開時段（不記檢查） */
  const listed = async (tenant: string, service: string): Promise<string[]> => {
    const rows = await db.transaction(async (tx) => {
      await tx.query('set local role anon')
      return (await tx.query<Row>(PBS, [id[tenant], id[service]])).rows
    })
    return rows.map((r) => r.id)
  }
  const blocked = async (slot: string): Promise<boolean> =>
    (await q(IS_BLOCKED, [slot]))[0]?.b === true
  /** 直接在預約表寫一筆（不經函式），回傳 SQL 與參數給 check 用 */
  const rawInsert = (
    slot: string,
    cust: string,
    sv: 'sv1' | 'sv2',
    status: string,
    cancelled = false,
  ): [string, unknown[]] => [
    `insert into public.bookings (tenant_id, slot_id, customer_id, service_id, status, purchase_id${
      cancelled ? ', cancel_category' : ''
    })
     values ($1, $2, $3, $4, $5, $6${cancelled ? ", 'legacy'" : ''}) returning id`,
    [id.tenant, slot, id[cust], id[sv], status, id[`p_${cust}_${sv}`]],
  ]
  return { listed, blocked, rawInsert }
}

/**
 * 第 1、2、5 組的核心案例：第 1 階段、第 2 階段的函式各跑一次。
 * tag：檢查名稱的前綴（兩個資料庫的檢查名稱不重複）；fingerprint：比對「整筆不變」用。
 */
async function coreScenarios(c: P2Ctx, tag: string, fingerprint: () => Promise<string>) {
  const { db, id, q, U, slotAt, ok, err, eq, book, insertBooking, status, used } = c
  const { listed, blocked } = toolsOf(c)
  const T = (s: string) => `${tag}｜${s}`

  // ---------- 第 1 組：帶活動教練的重疊時段 ----------
  await createEvent(db, {
    tenantId: id.tenant!,
    hosts: [id.mOwner!],
    startMin: dayAt(10, 10),
    endMin: dayAt(10, 12),
  })
  const s1 = await slotAt('mOwner', 'sv1', dayAt(10, 10, 30))
  const sFree = await slotAt('mOwner', 'sv1', dayAt(10, 15))
  const sStaff = await slotAt('mStaff', 'sv1', dayAt(10, 10, 30))
  const sT2 = await createSlot(db, id.tenant2!, id.mOwner2!, id.t2sv1!, dayAt(10, 10, 30))

  eq(T('第 1 組 帶活動教練、時間重疊的時段：被擋'), await blocked(s1), true)
  eq(T('第 1 組 帶活動教練、活動之後的時段：不擋'), await blocked(sFree), false)
  {
    const ids = await listed('tenant', 'sv1')
    eq(T('第 1 組 公開時段不列出被擋的時段'), ids.includes(s1), false)
    eq(T('第 1 組 公開時段照常列出活動之後的時段'), ids.includes(sFree), true)
  }

  const fp0 = await fingerprint()
  const usedA0 = await used(id.p_A_sv1!)
  await err(
    'book_with_purchase',
    T('第 1 組 學員預約被擋的時段'),
    U('A'),
    FN.book,
    [s1, id.A],
    BLOCKED,
  )
  eq(T('第 1 組 預約被擋：預約、堂數、明細、歷程都沒有變'), await fingerprint(), fp0)
  eq(T('第 1 組 預約被擋：不扣堂數'), await used(id.p_A_sv1!), usedA0)
  eq(
    T('第 1 組 預約被擋：沒有留下預約'),
    (await q(`select count(*)::int n from public.bookings where slot_id = $1`, [s1]))[0].n,
    0,
  )

  const bA = await book('A', sFree, '預約活動之後的時段（不擋）')
  const bAStatus = await status(bA)
  const fp1 = await fingerprint()
  await err(
    'reschedule_booking',
    T('第 1 組 學員改期進被擋的時段'),
    U('A'),
    FN.reschedule,
    [bA, s1, '想換時間'],
    BLOCKED,
  )
  await err(
    'reschedule_booking',
    T('第 1 組 教練代改期進被擋的時段'),
    U('owner'),
    FN.reschedule,
    [bA, s1, '幫學員換時間'],
    BLOCKED,
  )
  eq(T('第 1 組 改期被擋：整筆不變'), await fingerprint(), fp1)
  eq(T('第 1 組 改期被擋：舊預約維持原狀'), await status(bA), bAStatus)

  // ---------- 第 2 組：同團隊另一位教練、別的教練團隊 ----------
  eq(T('第 2 組 同團隊另一位教練同時間的時段：不擋'), await blocked(sStaff), false)
  eq(
    T('第 2 組 同團隊另一位教練的時段：公開時段照常列出'),
    (await listed('tenant', 'sv1')).includes(sStaff),
    true,
  )
  await book('B', sStaff, '預約同團隊另一位教練同時間的時段')
  eq(T('第 2 組 別的教練團隊同時間的時段：不擋'), await blocked(sT2), false)
  eq(
    T('第 2 組 別的教練團隊：公開時段照常列出'),
    (await listed('tenant2', 't2sv1')).includes(sT2),
    true,
  )
  await createPurchase(db, { tenantId: id.tenant2!, customerId: id.A!, serviceId: id.t2sv1! })
  await ok('book_with_purchase', T('第 2 組 學員A 預約別的教練團隊同時間的時段'), U('A'), FN.book, [
    sT2,
    id.A,
  ])

  // ---------- 第 5 組：活動前就有的預約 ----------
  const sPre1 = await slotAt('mOwner', 'sv1', dayAt(24, 10))
  const sPre2 = await slotAt('mOwner', 'sv1', dayAt(24, 10, 30))
  const sPre3 = await slotAt('mOwner', 'sv1', dayAt(24, 11))
  const sPre4 = await slotAt('mOwner', 'sv1', dayAt(24, 11, 30))
  const sOther = await slotAt('mOwner', 'sv1', dayAt(24, 15))
  const bP1 = await book('A', sPre1, '活動前先預約（之後改期出去）')
  const bP2 = await book('B', sPre2, '活動前先預約（之後自己取消）')
  const bP3 = await insertBooking('pending', sPre3, 'C')
  const bP4 = await insertBooking('pending', sPre4, 'D')
  const before = [await status(bP1), await status(bP2)]
  await createEvent(db, {
    tenantId: id.tenant!,
    hosts: [id.mOwner!],
    startMin: dayAt(24, 10),
    endMin: dayAt(24, 12),
  })
  eq(T('第 5 組 活動開放後，原本有預約的時段算被擋'), await blocked(sPre1), true)
  eq(T('第 5 組 活動前的預約還在、狀態不變'), [await status(bP1), await status(bP2)], before)
  eq(
    T('第 5 組 活動前的待確認預約還在'),
    [await status(bP3), await status(bP4)],
    ['pending', 'pending'],
  )
  await ok(
    'reschedule_booking',
    T('第 5 組 學員把活動時間內的預約改期到別的時段'),
    U('A'),
    FN.reschedule,
    [bP1, sOther, '活動那天不方便'],
  )
  eq(T('第 5 組 改期出去：舊的取消'), await status(bP1), 'cancelled')
  await ok('cancel_booking', T('第 5 組 學員取消活動時間內的預約'), U('B'), FN.cancel, [
    bP2,
    '不去了',
  ])
  await ok('confirm_booking', T('第 5 組 教練確認活動時間內的待確認預約'), U('owner'), FN.confirm, [
    bP3,
  ])
  eq(T('第 5 組 教練確認後是已確認'), await status(bP3), 'confirmed')
  await ok('cancel_booking', T('第 5 組 教練取消活動時間內的待確認預約'), U('owner'), FN.cancel, [
    bP4,
    '教練當天有活動',
  ])
  eq(T('第 5 組 教練取消後是已取消'), await status(bP4), 'cancelled')

  return { blockedSlot: s1 }
}

// =============================================================================
// 1. 全部 migration（含第 2 階段）
// =============================================================================
const main = await bootP2()

await main.rec.run(async () => {
  const c = main
  const {
    db,
    id,
    q,
    U,
    slotAt,
    soon,
    ok,
    err,
    at,
    eq,
    insertBooking,
    status,
    slotRow,
    leave,
    fingerprint,
  } = c
  const { listed, blocked, rawInsert } = toolsOf(c)

  const { blockedSlot } = await coreScenarios(c, '第 2 階段函式', fingerprint)

  // ---------- 第 3 組：時間邊界（每個案例各一場活動、各一天，活動都是 10:00～12:00） ----------
  const boundary: [string, number, number, number, boolean][] = [
    // [說明, 第幾天, 時段開始（當天第幾分）, 時段長度, 應不應該擋]
    ['時段結束＝活動開始（剛好接在前面）', 14, 9 * 60 + 30, 30, false],
    ['時段開始＝活動結束（剛好接在後面）', 15, 12 * 60, 30, false],
    ['時段尾端與活動開頭重疊 1 分鐘', 16, 9 * 60 + 31, 30, true],
    ['時段開頭與活動尾端重疊 1 分鐘', 17, 11 * 60 + 59, 30, true],
    ['時段把活動整個包住', 18, 9 * 60 + 30, 180, true],
    ['時段被活動整個包住', 19, 10 * 60 + 30, 30, true],
  ]
  const custs = ['E', 'F', 'G', 'H', 'E', 'F']
  for (const [i, [label, day, startOfDay, dur, want]] of boundary.entries()) {
    const ev = await createEvent(db, {
      tenantId: id.tenant!,
      hosts: [id.mOwner!],
      startMin: dayAt(day, 10),
      endMin: dayAt(day, 12),
    })
    const s = await slotAt('mOwner', 'sv1', day * D + startOfDay, dur)
    // 活動與時段是在不同的交易建立的，各自的 now() 差幾毫秒；以時段的開始時間為準重新對齊活動，邊界才精確
    await q(
      `update public.events e
          set start_at = s.start_at + make_interval(mins => $3),
              end_at = s.start_at + make_interval(mins => $4)
         from public.availability_slots s
        where e.id = $1 and s.id = $2`,
      [ev, s, 10 * 60 - startOfDay, 12 * 60 - startOfDay],
    )
    eq(`第 3 組 ${label}：${want ? '擋' : '不擋'}`, await blocked(s), want)
    eq(
      `第 3 組 ${label}：公開時段${want ? '不列出' : '照常列出'}`,
      (await listed('tenant', 'sv1')).includes(s),
      !want,
    )
    if (want) {
      await err(
        'book_with_purchase',
        `第 3 組 ${label}：預約被擋`,
        U(custs[i]!),
        FN.book,
        [s, id[custs[i]!]],
        BLOCKED,
      )
    } else {
      await ok('book_with_purchase', `第 3 組 ${label}：可以預約`, U(custs[i]!), FN.book, [
        s,
        id[custs[i]!],
      ])
    }
  }

  // ---------- 第 4 組：活動狀態 ----------
  for (const [label, day, st, want] of [
    ['草稿', 20, 'draft', false],
    ['開放報名', 21, 'open', true],
    ['停止報名', 22, 'closed', true],
  ] as const) {
    await createEvent(db, {
      tenantId: id.tenant!,
      hosts: [id.mOwner!],
      startMin: dayAt(day, 10),
      endMin: dayAt(day, 12),
      status: st,
    })
    const s = await slotAt('mOwner', 'sv1', dayAt(day, 10, 30))
    eq(`第 4 組 ${label}的活動：${want ? '擋' : '不擋'}`, await blocked(s), want)
    if (want) {
      await err(
        'book_with_purchase',
        `第 4 組 ${label}的活動：預約被擋`,
        U('C'),
        FN.book,
        [s, id.C],
        BLOCKED,
      )
    } else {
      await ok('book_with_purchase', `第 4 組 ${label}的活動：可以預約`, U('C'), FN.book, [s, id.C])
    }
  }
  {
    const ev = await createEvent(db, {
      tenantId: id.tenant!,
      hosts: [id.mOwner!],
      startMin: dayAt(23, 10),
      endMin: dayAt(23, 12),
    })
    const s = await slotAt('mOwner', 'sv1', dayAt(23, 10, 30))
    await err('book_with_purchase', '第 4 組 取消前：預約被擋', U('D'), FN.book, [s, id.D], BLOCKED)
    await ok(
      'event_cancel',
      '第 4 組 教練取消活動',
      U('owner'),
      'select public.event_cancel($1, $2) r',
      [ev, '場地臨時整修'],
    )
    eq('第 4 組 取消活動後：立刻不擋', await blocked(s), false)
    eq('第 4 組 取消活動後：公開時段立刻列出', (await listed('tenant', 'sv1')).includes(s), true)
    await ok('book_with_purchase', '第 4 組 取消活動後：可以預約', U('D'), FN.book, [s, id.D])
  }
  {
    // 已結束：時段已經開始（10 分鐘前到 20 分鐘後），活動 1 小時前開始。
    // 用同一個交易設定活動結束時間（now() 在同一個交易裡是同一個值），測「剛好等於現在」與差 1 秒。
    const ev = await createEvent(db, {
      tenantId: id.tenant!,
      hosts: [id.mOwner!],
      startMin: -60,
      endMin: 60,
    })
    const s = await slotAt('mOwner', 'sv1', -10, 30)
    const endAt = (expr: string): [string, unknown[]] => [
      `update public.events set end_at = ${expr} where id = $1`,
      [ev],
    ]
    const r1 = await at(
      'slot_blocked_by_event',
      '第 4 組 活動結束時間＝現在＋1 秒（還沒結束）',
      SUPER,
      [endAt("now() + interval '1 second'")],
      IS_BLOCKED,
      [s],
      'ok',
    )
    eq('第 4 組 活動結束時間＝現在＋1 秒：擋', r1[0]?.b, true)
    const r2 = await at(
      'slot_blocked_by_event',
      '第 4 組 活動結束時間＝現在（剛好結束）',
      SUPER,
      [endAt('now()')],
      IS_BLOCKED,
      [s],
      'ok',
    )
    eq('第 4 組 活動結束時間＝現在：不擋', r2[0]?.b, false)
    const [ins, insP] = rawInsert(s, 'E', 'sv1', 'confirmed')
    await at(
      'bookings',
      '第 4 組 活動差 1 秒才結束：直接新增預約被擋',
      SUPER,
      [endAt("now() + interval '1 second'")],
      ins,
      insP,
      BLOCKED,
    )
    await at(
      'bookings',
      '第 4 組 活動剛好結束：直接新增預約可以',
      SUPER,
      [endAt('now()')],
      ins,
      insP,
      'ok',
    )
  }

  // ---------- 第 6 組：團體課時段已有人，被擋之後不能再加人 ----------
  {
    const sG = await slotAt('mOwner', 'sv2', dayAt(25, 10, 30))
    await ok('book_with_purchase', '第 6 組 學員B 先報團體課', U('B'), FN.book, [sG, id.B])
    await ok('book_with_purchase', '第 6 組 學員C 先報團體課', U('C'), FN.book, [sG, id.C])
    eq('第 6 組 活動前：團體課時段公開列出', (await listed('tenant', 'sv2')).includes(sG), true)
    const before = await q(
      `select id, status from public.bookings where slot_id = $1 order by id`,
      [sG],
    )
    await createEvent(db, {
      tenantId: id.tenant!,
      hosts: [id.mOwner!],
      startMin: dayAt(25, 10),
      endMin: dayAt(25, 12),
    })
    eq(
      '第 6 組 活動開放後：團體課時段不再列出',
      (await listed('tenant', 'sv2')).includes(sG),
      false,
    )
    await err('book_with_purchase', '第 6 組 學員D 再報被擋', U('D'), FN.book, [sG, id.D], BLOCKED)
    eq(
      '第 6 組 已報的 2 人不動',
      await q(`select id, status from public.bookings where slot_id = $1 order by id`, [sG]),
      before,
    )
    eq('第 6 組 已佔名額仍是 2', (await slotRow(sG))?.taken, 2)
  }

  // ---------- 第 7 組：改活動時間、改帶活動的教練，擋的範圍跟著變 ----------
  {
    const ev = await createEvent(db, {
      tenantId: id.tenant!,
      hosts: [id.mOwner!],
      startMin: dayAt(26, 10),
      endMin: dayAt(26, 12),
    })
    const sa = await slotAt('mOwner', 'sv1', dayAt(26, 10, 30))
    const sb = await slotAt('mOwner', 'sv1', dayAt(27, 10, 30))
    const sc = await slotAt('mStaff', 'sv1', dayAt(26, 10, 30))
    eq(
      '第 7 組 改之前：只擋原時間、帶活動教練的時段',
      [await blocked(sa), await blocked(sb), await blocked(sc)],
      [true, false, false],
    )
    await ok(
      'events',
      '第 7 組 Owner 把活動改到隔天',
      U('owner'),
      `update public.events set start_at = start_at + interval '1 day', end_at = end_at + interval '1 day' where id = $1 returning id`,
      [ev],
    )
    eq(
      '第 7 組 改時間後：原時間不擋、新時間擋',
      [await blocked(sa), await blocked(sb), await blocked(sc)],
      [false, true, false],
    )
    eq(
      '第 7 組 改時間後：公開時段跟著變',
      [(await listed('tenant', 'sv1')).includes(sa), (await listed('tenant', 'sv1')).includes(sb)],
      [true, false],
    )
    await ok(
      'events',
      '第 7 組 Owner 改成由助教帶、時間改回原本那天',
      U('owner'),
      `update public.events set host_member_ids = $2::uuid[], start_at = start_at - interval '1 day', end_at = end_at - interval '1 day' where id = $1 returning id`,
      [ev, `{${id.mStaff}}`],
    )
    eq(
      '第 7 組 改帶活動的教練後：只擋助教的時段',
      [await blocked(sa), await blocked(sb), await blocked(sc)],
      [false, false, true],
    )
    await err(
      'book_with_purchase',
      '第 7 組 改帶活動的教練後：助教的時段預約被擋',
      U('A'),
      FN.book,
      [sc, id.A],
      BLOCKED,
    )
    await ok(
      'book_with_purchase',
      '第 7 組 改帶活動的教練後：Owner 的時段可以預約',
      U('A'),
      FN.book,
      [sa, id.A],
    )
  }

  // ---------- 第 8 組：後端身分、管理連線直接寫預約表也擋 ----------
  {
    // 第 1 組的活動（第 10 天 10:00～12:00，Owner 帶）範圍內另一個時段
    const sX = await slotAt('mOwner', 'sv2', dayAt(10, 11))
    for (const [who, whoLabel] of [
      [SERVICE, '後端身分'],
      [SUPER, '資料庫管理連線'],
    ] as [Who, string][]) {
      for (const st of ['pending', 'confirmed']) {
        const [sql, p] = rawInsert(sX, 'A', 'sv2', st)
        await err(
          'bookings',
          `第 8 組 ${whoLabel}直接新增「${st}」預約到被擋的時段`,
          who,
          sql,
          p,
          BLOCKED,
        )
      }
    }
    {
      const [sql, p] = rawInsert(sX, 'A', 'sv2', 'cancelled', true)
      await ok('bookings', '第 8 組 直接新增「已取消」的預約不擋', SERVICE, sql, p)
    }
    {
      const [sql, p] = rawInsert(sX, 'B', 'sv2', 'completed')
      await ok('bookings', '第 8 組 直接新增「已上課」的預約不擋（課後補資料）', SUPER, sql, p)
    }
    eq(
      '第 8 組 被擋的時段沒有任何待確認或已確認的預約',
      (
        await q(
          `select count(*)::int n from public.bookings where slot_id = $1 and status in ('pending','confirmed')`,
          [sX],
        )
      )[0].n,
      0,
    )
  }

  // ---------- 第 2 階段：請假「同意改期」到被擋的時段 ----------
  {
    const ev = await createEvent(db, {
      tenantId: id.tenant!,
      hosts: [id.mOwner!],
      startMin: dayAt(12, 10),
      endMin: dayAt(12, 12),
      status: 'draft',
    })
    const sL = await slotAt('mOwner', 'sv1', dayAt(12, 10, 30))
    const bB = await insertBooking('confirmed', await soon('mOwner', 'sv1'), 'B')
    const req = (
      await ok(
        'submit_leave_request',
        '請假 學員B 送請假、附想改去的時段（活動還是草稿）',
        U('B'),
        FN.submit,
        [bB, '臨時要出差', sL],
      )
    )[0]?.id
    await q(`update public.events set status = 'open' where id = $1`, [ev])
    const fp = await fingerprint()
    await err(
      'resolve_leave_request',
      '請假 活動開放後，教練同意改期到被擋的時段',
      U('owner'),
      FN.resolve,
      [req, 'approve_reschedule', null],
      BLOCKED,
    )
    eq('請假 同意改期被擋：整筆不變', await fingerprint(), fp)
    eq('請假 同意改期被擋：申請仍審核中', (await leave(req))?.status, 'pending')
    eq('請假 同意改期被擋：原預約仍是已確認', await status(bB), 'confirmed')

    // 送請假時附被擋的時段：送出當下就擋（20261203100300 的 check_leave_reschedule_target，#90）
    const bC = await insertBooking('confirmed', await soon('mOwner', 'sv1'), 'C')
    await err(
      'submit_leave_request',
      '請假 送請假時附被擋的時段，送出當下就擋',
      U('C'),
      FN.submit,
      [bC, '臨時要出差', sL],
      BLOCKED,
    )
  }

  // ---------- 權限與回傳 ----------
  {
    const [p] = await q(
      `select has_function_privilege('anon', 'public.slot_blocked_by_event(uuid)', 'execute') a,
              has_function_privilege('authenticated', 'public.slot_blocked_by_event(uuid)', 'execute') u,
              has_function_privilege('service_role', 'public.slot_blocked_by_event(uuid)', 'execute') s,
              has_function_privilege('anon', 'public.bookings_block_event_slots()', 'execute') ta,
              has_function_privilege('authenticated', 'public.bookings_block_event_slots()', 'execute') tu`,
    )
    eq(
      '權限 slot_blocked_by_event：沒登入、登入者、後端身分都可以',
      [p.a, p.u, p.s],
      [true, true, true],
    )
    eq('權限 trigger 函式：沒登入、登入者都沒有執行權限', [p.ta, p.tu], [false, false])
    const none = '00000000-0000-0000-0000-000000000000'
    for (const [who, label] of [
      [ANON, '沒登入'],
      [U('A'), '登入的學員'],
      [SERVICE, '後端身分'],
    ] as [Who, string][]) {
      const r = await ok('slot_blocked_by_event', `${label}問不存在的時段`, who, IS_BLOCKED, [none])
      eq(`slot_blocked_by_event ${label}問不存在的時段：回 false`, r[0]?.b, false)
    }
    const r = await ok('slot_blocked_by_event', '沒登入的人問被擋的時段', ANON, IS_BLOCKED, [
      blockedSlot,
    ])
    eq('slot_blocked_by_event 沒登入的人問被擋的時段：回 true（只有是／否，不帶活動資料）', r[0], {
      b: true,
    })
    await err(
      'bookings_block_event_slots',
      '登入者直接呼叫 trigger 函式',
      U('A'),
      'select public.bookings_block_event_slots()',
      [],
      'permission denied',
    )
    await err(
      'bookings_block_event_slots',
      '管理連線直接呼叫 trigger 函式',
      SUPER,
      'select public.bookings_block_event_slots()',
      [],
      'trigger',
    )
  }
  {
    const [t] = await q(
      `select count(*)::int n from pg_trigger where tgrelid = 'public.bookings'::regclass and tgname = 'bookings_block_event_slots'`,
    )
    eq('預約表有 bookings_block_event_slots', t.n, 1)
    const [d] = await q(
      `select pg_get_functiondef('public.public_bookable_slots(uuid,uuid,timestamptz,timestamptz)'::regprocedure) like '%slot_blocked_by_event%' x`,
    )
    eq('public_bookable_slots 已多了活動的條件', d.x, true)
  }
})

// =============================================================================
// 2. 不載入第 2 階段 5 個檔：第 1 階段的預約、改期函式也擋得到
// =============================================================================
const p1 = await bootP2({ skip: P2_ALL })

await p1.rec.run(async () => {
  const [x] = await p1.q(
    `select to_regclass('public.leave_requests') is null no_p2, to_regprocedure('public.reschedule_booking_core(uuid,uuid,text,text,boolean,text)') is null no_core`,
  )
  p1.eq('這個資料庫沒有第 2 階段的表與函式', [x.no_p2, x.no_core], [true, true])
  const fp = async (): Promise<string> =>
    JSON.stringify(
      (
        await p1.q(`select json_build_object(
          'bookings', (select json_agg(json_build_object('id', id, 's', status, 'c', cancel_category) order by id) from public.bookings),
          'purchases', (select json_agg(json_build_object('id', id, 'u', classes_used) order by id) from public.customer_purchases),
          'slots', (select json_agg(json_build_object('id', id, 's', status) order by id) from public.availability_slots),
          'log', (select count(*) from public.activity_log),
          'ledger', (select count(*) from public.class_ledger),
          'notes', (select count(*) from public.notification_log)) f`)
      )[0].f,
    )
  await coreScenarios(p1, '第 1 階段函式', fp)
})

// =============================================================================
// 3. 還原語法：照檔頭實際跑一次
// =============================================================================
const rs = await bootP2({ skip: [EVENT_SLOT_BLOCKING] })

await rs.rec.run(async () => {
  const { db, id, q, U, slotAt, ok, err, eq } = rs
  const { listed } = toolsOf(rs)
  // 比對時去掉 CR：Windows 的工作目錄裡舊的 migration 檔是 CRLF 換行，執行後函式內容會帶著 CR
  const FUNCDEF = `select replace(pg_get_functiondef('public.public_bookable_slots(uuid,uuid,timestamptz,timestamptz)'::regprocedure), chr(13), '') d`
  const PRIVS = `select has_function_privilege('anon', 'public.public_bookable_slots(uuid,uuid,timestamptz,timestamptz)', 'execute') a,
                        has_function_privilege('authenticated', 'public.public_bookable_slots(uuid,uuid,timestamptz,timestamptz)', 'execute') u`
  const objects = async () =>
    (
      await q(`select
        (select count(*)::int from pg_trigger where tgrelid = 'public.bookings'::regclass and tgname = 'bookings_block_event_slots') trg,
        to_regprocedure('public.slot_blocked_by_event(uuid)') is not null fn,
        to_regprocedure('public.bookings_block_event_slots()') is not null tfn,
        to_regclass('public.events_host_members_blocking_idx') is not null idx`)
    )[0]

  await createEvent(db, {
    tenantId: id.tenant!,
    hosts: [id.mOwner!],
    startMin: dayAt(10, 10),
    endMin: dayAt(10, 12),
  })
  const r1 = await slotAt('mOwner', 'sv1', dayAt(10, 10, 30))
  const r2 = await slotAt('mOwner', 'sv1', dayAt(10, 11))
  const r3 = await slotAt('mOwner', 'sv1', dayAt(10, 15))
  const f0 = (await q(FUNCDEF))[0].d
  const p0 = (await q(PRIVS))[0]
  const l0 = await listed('tenant', 'sv1')
  eq(
    '還原 加本檔之前：活動時間內的時段照常列出',
    [l0.includes(r1), l0.includes(r2), l0.includes(r3)],
    [true, true, true],
  )

  const m1 = await runMigrationFile(db, EVENT_SLOT_BLOCKING)
  eq('還原 第 1 次執行本檔成功', m1.ok, true)
  const f1 = (await q(FUNCDEF))[0].d
  eq('還原 執行本檔後：被擋的時段不列出', (await listed('tenant', 'sv1')).includes(r1), false)
  await err('book_with_purchase', '還原 執行本檔後：預約被擋', U('A'), FN.book, [r1, id.A], BLOCKED)

  const restored = await db.exec(restoreSqlOf(EVENT_SLOT_BLOCKING)).then(
    () => '',
    (e: unknown) => String((e as Error).message),
  )
  rs.rec.ok('還原 檔頭的還原語法執行成功', restored === '', restored)
  eq('還原 之後：trigger、兩支新函式、索引都不在了', await objects(), {
    trg: 0,
    fn: false,
    tfn: false,
    idx: false,
  })
  eq(
    '還原 之後：public_bookable_slots 與加本檔之前一字不差（換行字元不計）',
    (await q(FUNCDEF))[0].d,
    f0,
  )
  eq('還原 之後：public_bookable_slots 的權限與加本檔之前相同', (await q(PRIVS))[0], p0)
  eq('還原 之後：公開時段與加本檔之前相同', await listed('tenant', 'sv1'), l0)
  await ok('book_with_purchase', '還原 之後：原本被擋的時段可以預約', U('A'), FN.book, [r1, id.A])

  const m2 = await runMigrationFile(db, EVENT_SLOT_BLOCKING)
  const m3 = await runMigrationFile(db, EVENT_SLOT_BLOCKING)
  eq('還原 之後再執行本檔兩次都成功（可重複執行）', [m2.ok, m3.ok], [true, true])
  eq('還原 再執行後：trigger、兩支新函式、索引都在', await objects(), {
    trg: 1,
    fn: true,
    tfn: true,
    idx: true,
  })
  eq('還原 再執行後：public_bookable_slots 與第 1 次執行後相同', (await q(FUNCDEF))[0].d, f1)
  await err('book_with_purchase', '還原 再執行後：又擋得到', U('B'), FN.book, [r2, id.B], BLOCKED)
  eq('還原 再執行後：活動之後的時段照常列出', (await listed('tenant', 'sv1')).includes(r3), true)
})

describe('活動擋住時段：全部 migration（含第 2 階段）', () => {
  registerChecks(main.rec.results)
})
describe('活動擋住時段：不載入第 2 階段（第 1 階段的函式）', () => {
  registerChecks(p1.rec.results)
})
describe('活動擋住時段：檔頭的還原語法', () => {
  registerChecks(rs.rec.results)
})
