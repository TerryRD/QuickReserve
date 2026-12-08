/**
 * 預約流程改版 v2 第 2 階段：既有資料轉換（規格 §16、§20 第 17 題；計畫任務 8）。
 *
 * 轉換分在兩個檔：
 *   - 20261203100200 最後一段：現存團班時段補成班時間（必須跟函式同一次執行）。
 *   - 20261203100400：第一段「未開課的待確認 → 已確認＋歷程＋站內通知」；第二段「已過上課時間的待確認 →
 *     人數不足（系統）取消、退回（過期則補堂）＋站內通知」。兩段各有自己的「只做一次」記號。
 * 底：全部 migration，但跳過 20261203100400（它在空資料庫上跑會先寫下記號）。先造幾種既有狀態的資料，
 * 再重跑 20261203100200（補成班時間）、跑 20261203100400，檢查結果；重跑不重複做。
 */
import { describe } from 'vitest'
import { bootP2, P2 } from './helpers/bfv2-p2'
import { registerChecks } from './helpers/harness'
import { runMigrationFile } from './helpers/pglite'

const c = await bootP2({ skip: [P2.dataConversion] })
const { id, eq, q } = c

await c.rec.run(async () => {
  const run = async (label: string, file: string) => {
    const r = await runMigrationFile(c.db, file)
    c.rec.ok(label, r.ok, JSON.stringify(r.error))
  }
  const formedLogs = async (slot: string) =>
    await q(
      `select actor_role, detail->>'trigger' tr from public.activity_log where subject_id = $1 and event = 'slot.formed'`,
      [slot],
    )
  const notes = async (b: string) =>
    await q(
      `select type, channel, status, title, body, url from public.notification_log where related_id = $1`,
      [b],
    )
  const taipei = async (slot: string, fmt: string) =>
    (
      await q(
        `select to_char(start_at at time zone 'Asia/Taipei', $2) t from public.availability_slots where id = $1`,
        [slot, fmt],
      )
    )[0].t

  // ---- 造「改版前」的資料（以管理者身分直接寫）
  const g1 = await c.far('mOwner', 'sv2') // 未來、待確認 2 筆（達開班人數）
  const bA = await c.insertBooking('pending', g1, 'A', 'sv2')
  const bB = await c.insertBooking('pending', g1, 'B', 'sv2')
  const g2 = await c.far('mOwner', 'sv2') // 未來、待確認 1 筆
  const bC = await c.insertBooking('pending', g2, 'C', 'sv2')
  const g3 = await c.past('mOwner', 'sv2') // 已過上課時間、待確認 2 筆（一筆原購買有效、一筆已過期）
  const bD = await c.insertBooking('pending', g3, 'D', 'sv2')
  const bE = await c.insertBooking('pending', g3, 'E', 'sv2')
  await q(
    `update public.customer_purchases set expires_at = now() - interval '1 day' where id = $1`,
    [id.p_E_sv2],
  )
  const lrD = (
    await q(
      `insert into public.leave_requests (tenant_id, booking_id, customer_id, reason) values ($1, $2, $3, '舊資料') returning id`,
      [id.tenant, bD, id.D],
    )
  )[0].id
  const g4 = await c.far('mOwner', 'sv2') // 已關閉的時段、2 筆已確認
  await c.insertBooking('confirmed', g4, 'F', 'sv2')
  await c.insertBooking('confirmed', g4, 'G', 'sv2')
  await q(`update public.availability_slots set status = 'cancelled' where id = $1`, [g4])
  const g5 = await c.far('mOwner', 'sv2') // 已有成班時間
  await c.insertBooking('confirmed', g5, 'H', 'sv2')
  await c.insertBooking('confirmed', g5, 'A', 'sv2')
  await q(
    `update public.availability_slots set formed_at = '2026-01-01 00:00:00+00' where id = $1`,
    [g5],
  )
  const g6 = await c.past('mOwner', 'sv2') // 已開課、2 筆已確認（補成班時間只看未開課的）
  await c.insertBooking('confirmed', g6, 'B', 'sv2')
  await c.insertBooking('confirmed', g6, 'C', 'sv2')
  const bF = await c.insertBooking('confirmed', await c.far('mOwner', 'sv1'), 'F') // 未來、已確認
  const bH = await c.insertBooking('completed', await c.past('mOwner', 'sv1'), 'H') // 已出席
  const sLegacy = await c.far('mOwner', 'sv1')
  const bL = (
    await q(
      `insert into public.bookings (tenant_id, slot_id, customer_id, service_id, status, purchase_id, cancel_category)
       values ($1, $2, $3, $4, 'cancelled', $5, 'legacy') returning id`,
      [id.tenant, sLegacy, id.G, id.sv1, id.p_G_sv1],
    )
  )[0].id
  const usedD = await c.used(id.p_D_sv2!)
  const usedE = await c.used(id.p_E_sv2!)

  // =========================================================================
  // 一、補成班時間（20261203100200 最後一段）
  // =========================================================================
  await run('重跑 20261203100200（有資料的狀態）執行成功', P2.bookingFunctions)
  c.rec.ok('補成班：g1（未來、待確認 2 筆）補上成班時間', (await c.slotRow(g1)).formed_at !== null)
  eq('補成班：g1 歷程 slot.formed 一筆（系統、trigger＝p2_conversion）', await formedLogs(g1), [
    { actor_role: 'system', tr: 'p2_conversion' },
  ])
  eq(
    '補成班：g2（1 筆）、g3（已過上課時間）、g4（已關閉）、g6（已開課）都不補',
    [
      (await c.slotRow(g2)).formed_at,
      (await c.slotRow(g3)).formed_at,
      (await c.slotRow(g4)).formed_at,
      (await c.slotRow(g6)).formed_at,
    ],
    [null, null, null, null],
  )
  eq(
    '補成班：g5 原本的成班時間不變、沒有新歷程',
    [
      (
        await q(
          `select formed_at = '2026-01-01 00:00:00+00' same from public.availability_slots where id = $1`,
          [g5],
        )
      )[0].same,
      (await formedLogs(g5)).length,
    ],
    [true, 0],
  )
  const formedAt1 = (await c.slotRow(g1)).formed_at
  await run('再重跑 20261203100200 一次', P2.bookingFunctions)
  eq(
    '補成班重跑：g1 成班時間不變、slot.formed 仍 1 筆',
    [(await c.slotRow(g1)).formed_at, (await formedLogs(g1)).length],
    [formedAt1, 1],
  )

  // =========================================================================
  // 二、資料轉換（20261203100400）
  // =========================================================================
  await run('20261203100400 第 1 次執行成功', P2.dataConversion)
  // 第一段：未開課的待確認 → 已確認
  for (const [n, b, slot] of [
    ['A', bA, g1],
    ['B', bB, g1],
    ['C', bC, g2],
  ] as const) {
    eq(`第一段：學員${n} 未來的待確認 → 已確認`, await c.status(b), 'confirmed')
    eq(
      `第一段：學員${n} 歷程 booking.confirmed（系統、trigger＝p2_conversion）`,
      await q(
        `select actor_role, detail->>'trigger' tr from public.activity_log where booking_id = $1 and event = 'booking.confirmed'`,
        [b],
      ),
      [{ actor_role: 'system', tr: 'p2_conversion' }],
    )
    eq(`第一段：學員${n} 站內通知一筆（未推播、連到預約明細）`, await notes(b), [
      {
        type: 'booking_confirmed',
        channel: 'in_app',
        status: 'sent',
        title: '預約已確認',
        body: `系統改版調整：您在 ${await taipei(slot, 'MM/DD HH24:MI')} 的「團班」預約已改為已確認。`,
        url: `/my-bookings/${b}`,
      },
    ])
  }
  eq(
    '第一段：學員A 的通知對象是學員A',
    (await q(`select user_id from public.notification_log where related_id = $1`, [bA]))[0]
      ?.user_id,
    id.A,
  )
  eq(
    '第一段：堂數不動（已確認不重扣）',
    [await c.ledgerOf(bA)],
    [[{ delta: -1, reason_code: 'booking' }]],
  )

  // 第二段：已過上課時間的待確認 → 人數不足（系統）取消、退回
  for (const [n, b] of [
    ['D', bD],
    ['E', bE],
  ] as const) {
    const r = await c.booking(b)
    eq(
      `第二段：學員${n} 已取消／人數不足／退回／系統、原因＝系統補取消`,
      [
        r.status,
        r.cancel_category,
        r.class_disposition,
        r.cancel_actor_role,
        r.cancelled_by,
        r.cancel_reason,
      ],
      [
        'cancelled',
        'under_min',
        'refunded',
        'system',
        null,
        '改版前未成班、當時未被自動取消，系統補取消',
      ],
    )
  }
  eq(
    '第二段：學員D（原購買有效）退回原購買：已用 −1、明細 +1 cancel_refund',
    [usedD! - (await c.used(id.p_D_sv2!))!, await c.ledgerOf(bD)],
    [
      1,
      [
        { delta: -1, reason_code: 'booking' },
        { delta: 1, reason_code: 'cancel_refund' },
      ],
    ],
  )
  eq(
    '第二段：學員E（原購買已過期）不退原購買、發 1 堂補堂',
    [
      await c.used(id.p_E_sv2!),
      usedE,
      await q(
        `select classes_total, origin from public.customer_purchases where source_booking_id = $1`,
        [bE],
      ),
    ],
    [usedE, usedE, [{ classes_total: 1, origin: 'makeup' }]],
  )
  const day = await taipei(g3, 'YYYY/MM/DD HH24:MI')
  eq(
    '第二段：學員D 站內通知（已退回 1 堂）',
    (await notes(bD)).map((x) => [x.type, x.title, x.body, x.url]),
    [
      [
        'booking_cancelled',
        '預約已取消',
        `系統改版調整：您在 ${day} 的「團班」當時人數不足沒有開課，已退回 1 堂。`,
        `/my-bookings/${bD}`,
      ],
    ],
  )
  eq(
    '第二段：學員E 站內通知（已改發補堂）',
    (await notes(bE)).map((x) => x.body),
    [
      `系統改版調整：您在 ${day} 的「團班」當時人數不足沒有開課，原本的堂數已過期，已改發補堂 1 堂。`,
    ],
  )
  eq('第二段：學員D 審核中的請假申請 → 已失效', (await c.leave(lrD))?.status, 'void')
  eq(
    '第二段：歷程 booking.cancelled（系統、trigger＝p2_stale_pending、previous_status＝pending）',
    await q(
      `select actor_role, detail->>'trigger' tr, detail->>'previous_status' prev, detail->>'refund_result' rr
         from public.activity_log where booking_id in ($1, $2) and event = 'booking.cancelled' order by rr desc`,
      [bD, bE],
    ),
    [
      { actor_role: 'system', tr: 'p2_stale_pending', prev: 'pending', rr: 'returned' },
      { actor_role: 'system', tr: 'p2_stale_pending', prev: 'pending', rr: 'makeup' },
    ],
  )
  eq('第二段：時段 g3 依剩下的預約重算（available）', (await c.slotRow(g3)).status, 'available')

  // 不該被動到的
  eq(
    '不動：未來已確認、已出席、舊的已取消',
    [await c.status(bF), await c.status(bH), rec(await c.booking(bL))],
    ['confirmed', 'completed', ['cancelled', 'legacy', null]],
  )
  eq(
    '不動：未來已確認、已出席沒有站內通知',
    [(await notes(bF)).length, (await notes(bH)).length],
    [0, 0],
  )
  eq(
    '站內通知總數＝被轉換的 3 筆＋被取消的 2 筆',
    Number((await q(`select count(*) n from public.notification_log`))[0].n),
    5,
  )
  eq(
    '兩個「只做一次」記號都寫了',
    (
      await q(`select key from public.platform_settings where key like 'bfv2_p2_%' order by key`)
    ).map((x) => x.key),
    ['bfv2_p2_converted_at', 'bfv2_p2_stale_pending_cleaned_at'],
  )

  // =========================================================================
  // 三、重跑不重複做
  // =========================================================================
  const before = await c.fingerprint()
  await run('20261203100400 第 2 次執行成功', P2.dataConversion)
  eq('第 2 次：整個資料庫不變（預約、歷程、明細、通知、購買）', await c.fingerprint(), before)
  // 轉換之後才出現的待確認（例如第 3 階段的單堂預約）：重跑也不會被改
  const bNewFuture = await c.insertBooking('pending', await c.far('mOwner', 'sv1'), 'H')
  const bNewPast = await c.insertBooking('pending', await c.past('mOwner', 'sv1'), 'H')
  const before2 = await c.fingerprint()
  await run('20261203100400 第 3 次執行成功（之後新增了待確認）', P2.dataConversion)
  eq(
    '第 3 次：之後新增的待確認（未來、已過）都不動',
    [await c.fingerprint(), await c.status(bNewFuture), await c.status(bNewPast)],
    [before2, 'pending', 'pending'],
  )
  // 兩段各自獨立：只拿掉第一段的記號 → 只重做第一段
  await q(`delete from public.platform_settings where key = 'bfv2_p2_converted_at'`)
  await run('20261203100400 第 4 次執行成功（只拿掉第一段記號）', P2.dataConversion)
  eq(
    '只拿掉第一段記號：未來的待確認被轉換、已過的待確認仍不動（第二段記號還在）',
    [await c.status(bNewFuture), await c.status(bNewPast)],
    ['confirmed', 'pending'],
  )

  eq('全部購買「已用堂數＝−明細加總」', await c.ledgerMismatches(), [])
})

function rec(
  b: { status: string; cancel_category: string | null; class_disposition: string | null } | null,
) {
  return b ? [b.status, b.cancel_category, b.class_disposition] : null
}

describe('bfv2 P2 既有資料轉換（規格 §16）', () => {
  registerChecks(c.rec.results)
})
