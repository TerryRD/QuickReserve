/**
 * 預約流程改版 v2 第 2 階段：預約、成班、名額（計畫任務 12；Review Focus 第 3 點的前半）。
 *
 * 規格 §4.2（用堂數預約直接成立）、§6.1（成班只判一次、有效人數＝待確認＋已確認）、
 * §20 補充（名額＝未取消＋學員臨時取消；有效人數不含已取消）。
 * 底：全部 migration（含第 2 階段 5 個檔）→ seedP2Rules。流程一路往下跑，每條檢查記下來再逐條變成測試。
 */
import { describe } from 'vitest'
import { bootP2, FN } from './helpers/bfv2-p2'
import { createCustomer, createPurchase, registerChecks, SERVICE } from './helpers/harness'

const c = await bootP2()
const { id, U, ok, err, eq, q } = c

await c.rec.run(async () => {
  const slotFormedLogs = async (slot: string) =>
    await q(
      `select actor_role, detail->>'active_count' active, detail->>'min_attendance' min
         from public.activity_log where subject_type = 'slot' and subject_id = $1 and event = 'slot.formed'`,
      [slot],
    )

  // ---- 1. 一對一預約
  const s1 = await c.far('mOwner', 'sv1')
  const r1 = await ok('book_with_purchase', '學員A 預約一對一', U('A'), FN.book, [s1, id.A])
  const b1 = r1[0]?.booking_id
  eq(
    '一對一：回傳 預約狀態＝已確認、這次成班＝否',
    r1.map((x) => [x.booking_status, x.slot_formed]),
    [['confirmed', false]],
  )
  eq('一對一：預約狀態已確認', await c.status(b1), 'confirmed')
  eq(
    '一對一：歷程只有 booking.created 一筆（detail.status＝confirmed、身分＝學員）',
    await q(
      `select event, detail->>'status' st, actor_role from public.activity_log where booking_id = $1`,
      [b1],
    ),
    [{ event: 'booking.created', st: 'confirmed', actor_role: 'customer' }],
  )
  eq('一對一：明細一筆 −1（booking）', await c.ledgerOf(b1), [
    { delta: -1, reason_code: 'booking' },
  ])
  eq('一對一：已用堂數 0 → 1', await c.used(id.p_A_sv1!), 1)
  {
    const s = await c.slotRow(s1)
    eq(
      '一對一：時段額滿（booked）、開班人數 1 不記成班時間',
      [s.status, s.formed_at],
      ['booked', null],
    )
  }

  // ---- 2～5. 團班（開班 2、上限 3）：成班只判一次
  const g = await c.far('mOwner', 'sv2')
  const rA = await ok('book_with_purchase', '學員A 團班第 1 位', U('A'), FN.book, [g, id.A])
  eq(
    '團班第 1 位：已確認、這次成班＝否',
    rA.map((x) => [x.booking_status, x.slot_formed]),
    [['confirmed', false]],
  )
  {
    const s = await c.slotRow(g)
    eq(
      '團班第 1 位：沒有成班時間、時段 pending（未滿）',
      [s.formed_at, s.status],
      [null, 'pending'],
    )
  }
  const rB = await ok('book_with_purchase', '學員B 團班第 2 位（達開班人數）', U('B'), FN.book, [
    g,
    id.B,
  ])
  const bB = rB[0]?.booking_id
  eq(
    '團班第 2 位：這次成班＝是',
    rB.map((x) => x.slot_formed),
    [true],
  )
  const formedAt = (await c.slotRow(g)).formed_at
  c.rec.ok('團班第 2 位：成班時間有值', formedAt !== null, String(formedAt))
  eq('團班第 2 位：歷程 slot.formed 一筆（系統、有效 2、開班 2）', await slotFormedLogs(g), [
    { actor_role: 'system', active: '2', min: '2' },
  ])
  const rC = await ok('book_with_purchase', '學員C 團班第 3 位', U('C'), FN.book, [g, id.C])
  const bC = rC[0]?.booking_id
  eq(
    '團班第 3 位：這次成班＝否',
    rC.map((x) => x.slot_formed),
    [false],
  )
  {
    const s = await c.slotRow(g)
    eq(
      '團班第 3 位：成班時間不變、時段額滿（booked）',
      [s.formed_at, s.status],
      [formedAt, 'booked'],
    )
  }
  await ok('cancel_booking', 'Owner 取消學員B（成班後）', U('owner'), FN.cancel, [bB, '教練有事'])
  await ok('cancel_booking', 'Owner 取消學員C（成班後，剩 1 人）', U('owner'), FN.cancel, [
    bC,
    '教練有事',
  ])
  {
    const s = await c.slotRow(g)
    eq('成班後掉到 1 人：成班時間不變（不撤銷）、有效 1', [s.formed_at, s.active], [formedAt, 1])
  }
  const rD = await ok('book_with_purchase', '學員D 補回第 2 人', U('D'), FN.book, [g, id.D])
  eq(
    '補回 2 人：這次成班＝否（只判一次）',
    rD.map((x) => x.slot_formed),
    [false],
  )
  eq('補回 2 人：成班時間仍是第一次的值', (await c.slotRow(g)).formed_at, formedAt)
  eq('補回 2 人：slot.formed 歷程仍只有 1 筆（不重複寫）', (await slotFormedLogs(g)).length, 1)

  // ---- 6. 改期進入新時段剛好達開班人數 → 新時段成班
  const g2 = await c.far('mOwner', 'sv2')
  const g3 = await c.far('mOwner', 'sv2')
  await c.book('E', g2, '預約團班 g2（第 1 位）')
  const bF = await c.book('F', g3, '預約團班 g3（第 1 位）')
  const rr = await ok('reschedule_booking', '學員F 自己改期 g3 → g2', U('F'), FN.reschedule, [
    bF,
    g2,
    null,
  ])
  eq(
    '改期進入 g2：新預約已確認、在 g2',
    rr.map((x) => [x.status, x.slot_id]),
    [['confirmed', g2]],
  )
  c.rec.ok('改期進入 g2 達開班人數：g2 有成班時間', (await c.slotRow(g2)).formed_at !== null)
  eq('改期進入 g2：slot.formed 一筆', (await slotFormedLogs(g2)).length, 1)
  {
    const s = await c.slotRow(g3)
    eq(
      '改期離開 g3：g3 沒有成班時間、有效 0、時段 available',
      [s.formed_at, s.active, s.status],
      [null, 0, 'available'],
    )
  }
  // 教練代改期進入新時段也會成班
  const g4 = await c.far('mOwner', 'sv2')
  const g5 = await c.far('mOwner', 'sv2')
  await c.book('G', g4, '預約團班 g4（第 1 位）')
  const bH = await c.book('H', g5, '預約團班 g5（第 1 位）')
  await ok('reschedule_booking', 'Owner 代改期學員H g5 → g4', U('owner'), FN.reschedule, [
    bH,
    g4,
    '併班',
  ])
  c.rec.ok('教練代改期進入 g4 達開班人數：g4 有成班時間', (await c.slotRow(g4)).formed_at !== null)

  // ---- 有效人數＝待確認＋已確認（§6.1）
  const g6 = await c.far('mOwner', 'sv2')
  await c.insertBooking('pending', g6, 'G', 'sv2')
  const r6 = await ok('book_with_purchase', '學員H 預約 g6（已有 1 筆待確認）', U('H'), FN.book, [
    g6,
    id.H,
  ])
  eq(
    '待確認＋已確認＝2：這次成班＝是',
    r6.map((x) => x.slot_formed),
    [true],
  )

  // ---- 學員臨時取消不算有效人數（但佔名額）
  const g7 = await c.soon('mOwner', 'sv2')
  const bA7 = await c.book('A', g7, '預約團班 g7（已過取消期限）')
  await ok('late_cancel_booking', 'Owner 代登學員A 臨時取消（g7）', U('owner'), FN.late, [
    bA7,
    '臨時有事',
  ])
  const r7 = await ok('book_with_purchase', '學員B 預約 g7（A 臨時取消後）', U('B'), FN.book, [
    g7,
    id.B,
  ])
  eq(
    '臨時取消不算有效人數：B 預約後這次成班＝否',
    r7.map((x) => x.slot_formed),
    [false],
  )
  {
    const s = await c.slotRow(g7)
    eq(
      'g7：佔用 2（臨時取消＋B）、有效 1、沒有成班時間',
      [s.taken, s.active, s.formed_at],
      [2, 1, null],
    )
  }
  const r7c = await ok('book_with_purchase', '學員C 預約 g7（有效第 2 人）', U('C'), FN.book, [
    g7,
    id.C,
  ])
  eq(
    'g7 有效達 2：這次成班＝是',
    r7c.map((x) => x.slot_formed),
    [true],
  )
  eq('g7 佔滿 3：時段 booked', (await c.slotRow(g7)).status, 'booked')

  // ---- 7、8. 預約被擋：同一學員重複、失敗不留任何紀錄
  const blocked = await createCustomer(c.db, '被封鎖的學員')
  await createPurchase(c.db, { tenantId: id.tenant!, customerId: blocked, serviceId: id.sv1! })
  await q(
    `insert into public.tenant_customers (tenant_id, customer_id, is_blocked) values ($1, $2, true)`,
    [id.tenant, blocked],
  )
  const noBalance = await createCustomer(c.db, '沒有堂數的學員')
  const sPast = await c.past('mOwner', 'sv1')
  const sFree = await c.far('mOwner', 'sv1')
  const before = await c.fingerprint()
  await err(
    'book_with_purchase',
    '學員A 重複預約團班 g',
    U('A'),
    FN.book,
    [g, id.A],
    'ALREADY_BOOKED',
  )
  await err(
    'book_with_purchase',
    '學員B 預約已額滿的一對一',
    U('B'),
    FN.book,
    [s1, id.B],
    'SLOT_UNAVAILABLE',
  )
  await err(
    'book_with_purchase',
    '學員B 預約已開課的時段',
    U('B'),
    FN.book,
    [sPast, id.B],
    'SLOT_PAST',
  )
  await err(
    'book_with_purchase',
    '被封鎖的學員預約',
    { role: 'authenticated', uid: blocked },
    FN.book,
    [sFree, blocked],
    'CUSTOMER_BLOCKED',
  )
  await err(
    'book_with_purchase',
    '沒有堂數的學員預約',
    { role: 'authenticated', uid: noBalance },
    FN.book,
    [sFree, noBalance],
    'NO_BALANCE',
  )
  await err(
    'book_with_purchase',
    '不存在的時段',
    U('B'),
    FN.book,
    ['00000000-0000-0000-0000-000000000000', id.B],
    'SLOT_NOT_FOUND',
  )
  eq('預約失敗的 6 種情況：預約、明細、歷程、購買、時段都不變', await c.fingerprint(), before)

  // ---- 後端身分（service_role）可替任一學員預約，歷程記為系統
  const sSvc = await c.far('mOwner', 'sv1')
  const rs = await ok('book_with_purchase', 'service_role 替學員E 預約', SERVICE, FN.book, [
    sSvc,
    id.E,
  ])
  eq(
    'service_role 預約：歷程身分＝系統、沒有操作人',
    await q(`select actor_role, actor_user_id from public.activity_log where booking_id = $1`, [
      rs[0]?.booking_id,
    ]),
    [{ actor_role: 'system', actor_user_id: null }],
  )

  // ---- slot_formation_info：只回給有關的人
  const info = async (label: string, who: Parameters<typeof ok>[2]) =>
    await ok('slot_formation_info', label, who, FN.formation, [g])
  eq(
    'slot_formation_info：學員A（有預約）拿到 有效 2／開班 2／有成班時間',
    (await info('學員A', U('A'))).map((x) => [
      x.active_count,
      x.min_attendance,
      x.formed_at !== null,
    ]),
    [[2, 2, true]],
  )
  eq('slot_formation_info：Owner 拿到 1 列', (await info('Owner', U('owner'))).length, 1)
  eq('slot_formation_info：助教（同租戶）拿到 1 列', (await info('助教', U('staff'))).length, 1)
  eq('slot_formation_info：平台管理員拿到 1 列', (await info('平台管理員', U('admin'))).length, 1)
  eq(
    'slot_formation_info：別的教練團隊的 Owner 拿到 0 列',
    (await info('別的教練 Owner', U('owner2'))).length,
    0,
  )
  eq(
    'slot_formation_info：沒預約這個時段的學員E 拿到 0 列',
    (await info('學員E', U('E'))).length,
    0,
  )

  eq('全部購買「已用堂數＝−明細加總」', await c.ledgerMismatches(), [])
})

describe('bfv2 P2 預約、成班、名額（計畫任務 12）', () => {
  registerChecks(c.rec.results)
})
