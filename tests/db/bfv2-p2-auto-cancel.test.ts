/**
 * 預約流程改版 v2 第 2 階段：人數不足自動取消（計畫任務 17；Review Focus 第 3 點的後半）。
 *
 * 規格 §6.3（到「開課時間 − 服務當下的取消期限時數」仍未成班 → 取消整堂、退回、時段關閉）、
 * §6.4（成過班的時段不論人數如何變化都不自動取消）、§3.7／§20（人數不足取消時，審核中的請假申請失效）、
 * §9.3（原購買已過期 → 發補堂）。
 * auto_cancel_unformed_slots 會掃整個資料庫，所以這個檔自己開一個資料庫，只放這裡造的時段。
 */
import { randomUUID } from 'node:crypto'
import { describe } from 'vitest'
import { bootP2, FN } from './helpers/bfv2-p2'
import { createPurchase, createService, registerChecks, SERVICE } from './helpers/harness'

const c = await bootP2()
const { id, U, ok, eq, q } = c

await c.rec.run(async () => {
  const gate = async () => (await q(`select public.group_auto_cancel_due() g`))[0].g

  // 1. 未成班（1/2）、已過取消期限：一筆已確認＋一筆待確認
  const u1 = await c.soon('mOwner', 'sv2')
  const bA = await c.book('A', u1, '預約團班 u1（未成班、已過取消期限）')
  const bB = await c.insertBooking('pending', u1, 'B', 'sv2')
  const lA = (
    await ok('submit_leave_request', '學員A 對 u1 送出請假（已過期限）', U('A'), FN.submit, [
      bA,
      '生病',
      null,
    ])
  )[0]?.id
  // 2. 成班後掉到 1 人、已過取消期限
  const f1 = await c.soon('mOwner', 'sv2')
  const bC = await c.book('C', f1, '預約團班 f1（第 1 位）')
  const bD = await c.book('D', f1, '預約團班 f1（第 2 位，成班）')
  await ok('cancel_booking', 'Owner 取消 f1 的學員D（剩 1 人）', U('owner'), FN.cancel, [
    bD,
    '教練有事',
  ])
  // 3. 還沒到取消期限的未成班
  const n1 = await c.far('mOwner', 'sv2')
  const bE = await c.book('E', n1, '預約團班 n1（還沒到取消期限）')
  // 4. 一對一、已過取消期限
  const o1 = await c.soon('mOwner', 'sv1')
  const bF = await c.book('F', o1, '預約一對一 o1（已過取消期限）')
  // 5. 取消期限 72 小時的服務、60 小時後開課（舊排程只看 48 小時會漏）
  id.sv72 = await createService(c.db, id.tenant!, {
    name: '團班（取消期限 72 小時）',
    maxCapacity: 3,
    minAttendance: 2,
    cancelDeadlineHours: 72,
  })
  id.p_G_sv72 = await createPurchase(c.db, {
    tenantId: id.tenant!,
    customerId: id.G!,
    serviceId: id.sv72,
  })
  const s72 = await c.slotAt('mOwner', 'sv72', 60 * 60)
  const bG = await c.book('G', s72, '預約 72 小時期限的團班（60 小時後開課）')
  // 6. 原購買已過期的未成班 → 補堂
  const x1 = await c.soon('mOwner', 'sv2')
  const bH = await c.book('H', x1, '預約團班 x1（之後原購買過期）')
  await q(
    `update public.customer_purchases set expires_at = now() - interval '1 day' where id = $1`,
    [id.p_H_sv2],
  )
  // 7. 已關閉的時段
  const cl = await c.soon('mOwner', 'sv2')
  await ok('close_slot', 'Owner 關閉空的團班時段', U('owner'), FN.close, [cl, null])

  eq('執行前：排程判斷 group_auto_cancel_due＝true（有該取消的時段）', await gate(), true)
  const rows = await ok(
    'auto_cancel_unformed_slots',
    'service_role 執行',
    SERVICE,
    FN.autoUnformed,
    [],
  )
  eq(
    '回傳：u1 的 A、B，72 小時服務的 G，x1 的 H（其他時段不處理）',
    rows.map((r) => `${r.slot_id}|${r.affected_customer_id}`).sort(),
    [`${u1}|${id.A}`, `${u1}|${id.B}`, `${s72}|${id.G}`, `${x1}|${id.H}`].sort(),
  )
  eq(
    '回傳：時段教練＝Owner、服務名稱＝團班',
    [
      ...new Set(
        rows
          .filter((r) => r.slot_id === u1)
          .map((r) => `${r.affected_member_user_id}|${r.service_name}`),
      ),
    ],
    [`${id.owner}|團班`],
  )
  for (const [n, b, p, prev] of [
    ['A（已確認）', bA, id.p_A_sv2, 'confirmed'],
    ['B（待確認）', bB, id.p_B_sv2, 'pending'],
  ] as const) {
    const r = await c.booking(b)
    eq(
      `u1 學員${n}：已取消／人數不足／退回／系統、沒有取消人`,
      [r.status, r.cancel_category, r.class_disposition, r.cancel_actor_role, r.cancelled_by],
      ['cancelled', 'under_min', 'refunded', 'system', null],
    )
    eq(
      `u1 學員${n}：明細 −1、+1 cancel_refund，已用堂數回到 0`,
      [await c.ledgerOf(b), await c.used(p!)],
      [
        [
          { delta: -1, reason_code: 'booking' },
          { delta: 1, reason_code: 'cancel_refund' },
        ],
        0,
      ],
    )
    eq(
      `u1 學員${n}：歷程 booking.cancelled（系統、previous_status＝${prev}、returned）`,
      await q(
        `select actor_role, detail->>'previous_status' prev, detail->>'refund_result' rr
           from public.activity_log where booking_id = $1 and event = 'booking.cancelled'`,
        [b],
      ),
      [{ actor_role: 'system', prev, rr: 'returned' }],
    )
  }
  {
    const l = await c.leave(lA)
    eq(
      'u1 學員A 審核中的請假 → 已失效、系統處理',
      [l?.status, l?.handled_by_system],
      ['void', true],
    )
  }
  eq('u1 時段 cancelled', (await c.slotRow(u1)).status, 'cancelled')
  eq(
    'u1 歷程 slot.closed（系統、cause＝under_min、取消 2 筆）',
    await q(
      `select actor_role, detail->>'cause' cause, detail->>'cancelled_bookings' n from public.activity_log
        where subject_id = $1 and event = 'slot.closed'`,
      [u1],
    ),
    [{ actor_role: 'system', cause: 'under_min', n: '2' }],
  )
  eq(
    '成班後掉到 1 人的 f1：不取消（學員C 仍已確認、時段沒關）',
    [await c.status(bC), (await c.slotRow(f1)).status !== 'cancelled'],
    ['confirmed', true],
  )
  eq('還沒到取消期限的 n1：不取消', await c.status(bE), 'confirmed')
  eq('一對一 o1：不處理', await c.status(bF), 'confirmed')
  eq('72 小時期限的團班：已取消（人數不足）', (await c.booking(bG)).cancel_category, 'under_min')
  {
    const usedH = await c.used(id.p_H_sv2!)
    const mk = await q(
      `select classes_total, classes_used, origin, service_id, expires_at - approved_at = interval '30 days' d30
         from public.customer_purchases where source_booking_id = $1`,
      [bH],
    )
    eq('原購買已過期的 x1：發 1 堂補堂（同服務、30 天）', mk, [
      { classes_total: 1, classes_used: 0, origin: 'makeup', service_id: id.sv2, d30: true },
    ])
    eq(
      '原購買已過期的 x1：原購買已用堂數仍是 1、沒有退回明細',
      [usedH, await c.ledgerOf(bH)],
      [1, [{ delta: -1, reason_code: 'booking' }]],
    )
  }
  eq('執行後：排程判斷 group_auto_cancel_due＝false', await gate(), false)
  const before = await c.fingerprint()
  const rows2 = await ok(
    'auto_cancel_unformed_slots',
    'service_role 重跑',
    SERVICE,
    FN.autoUnformed,
    [],
  )
  eq(
    '重跑：0 筆、整個資料庫不變（不重複取消、不重複寫歷程）',
    [rows2.length, await c.fingerprint()],
    [0, before],
  )

  // 直接對已成班的時段呼叫 auto_cancel_group_slot：不取消
  const r3 = await ok(
    'auto_cancel_group_slot',
    'service_role 對成過班的 f1',
    SERVICE,
    FN.autoGroup,
    [f1],
  )
  eq(
    'auto_cancel_group_slot 對成過班的時段：0 筆、學員C 仍已確認',
    [r3.length, await c.status(bC)],
    [0, 'confirmed'],
  )

  // 臨界值（同一個交易裡造時段，開課時間相對於 now()）
  const edge = async (label: string, member: string, startExpr: string, want: string) => {
    const sid = randomUUID()
    await c.at(
      'auto_cancel_unformed_slots',
      label,
      SERVICE,
      [
        [
          `insert into public.availability_slots (id, tenant_id, member_id, service_id, start_at, end_at)
         values ($1, $2, $3, $4, ${startExpr}, ${startExpr} + interval '30 minutes')`,
          [sid, id.tenant, id[member], id.sv2],
        ],
      ],
      FN.autoUnformed,
      [],
      'ok',
    )
    eq(`${label}：時段狀態`, (await c.slotRow(sid)).status, want)
  }
  await edge(
    '開課－取消期限＝現在（剛好到期限 → 取消）',
    'mStaff',
    "now() + interval '24 hours'",
    'cancelled',
  )
  await edge(
    '開課－取消期限＝現在 + 1 秒（還沒到 → 不取消）',
    'mStaff2',
    "now() + interval '24 hours 1 second'",
    'available',
  )
  await edge('開課時間＝現在（已開課 → 不處理）', 'mRemoved', 'now()', 'available')

  eq('全部購買「已用堂數＝−明細加總」', await c.ledgerMismatches(), [])
})

describe('bfv2 P2 人數不足自動取消（計畫任務 17）', () => {
  registerChecks(c.rec.results)
})
