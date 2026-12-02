/**
 * 預約流程改版 v2 第 2 階段：退回堂數失敗（2026-12-02 修正）。
 *
 * refund_class 回 'none' 的實際情形：預約掛著購買，但那筆購買的已用堂數已經是 0、扣不下去（堂數資料對不上）。
 * 修正後（refund_class_and_disposition）：取消照常成立，但堂數處理記「不退回」（forfeited）、
 * 歷程 booking.cancelled 的 disposition 也是 forfeited，另寫一筆 booking.refund_failed，並發出資料庫警告。
 *
 * 五條路各測三種情形：
 *   對不上（把已用堂數直接改成 0）／正常（退回原購買）／原購買已過期（改發補堂）。
 *   1. 取消 cancel_booking（學員取消、教練取消各一）
 *   2. 人數不足自動取消 auto_cancel_group_slot
 *   3. 關閉時段 close_slot
 *   4. 同意請假退回 resolve_leave_request（approve_refund）
 *   5. 資料轉換第二段（20261203100400：已過上課時間的待確認 → 系統取消＋站內通知）
 *
 * 底：全部 migration，但跳過 20261203100400（它在空資料庫上跑會先寫下記號），第 5 條路再自己跑。
 */
import { describe } from 'vitest'
import { bootP2, FN, P2 } from './helpers/bfv2-p2'
import { callAt, createPurchase, registerChecks, SERVICE, type Row } from './helpers/harness'
import { runMigrationFile } from './helpers/pglite'

const c = await bootP2({ skip: [P2.dataConversion] })
const { id, U, ok, eq, q } = c

type Kind = 'mismatch' | 'normal' | 'makeup'
const KINDS: readonly Kind[] = ['mismatch', 'normal', 'makeup']
const KIND_LABEL: Record<Kind, string> = {
  mismatch: '堂數資料對不上',
  normal: '正常退回',
  makeup: '原購買已過期',
}

await c.rec.run(async () => {
  /** 新開一筆購買（10 堂、60 天後到期），只給這一筆預約用 */
  const newPurchase = (cust: string, sv: 'sv1' | 'sv2') =>
    createPurchase(c.db, { tenantId: id.tenant!, customerId: id[cust]!, serviceId: id[sv]! })

  /** 學員用指定的購買預約（記一條檢查），回傳預約 id */
  const bookWith = async (cust: string, slot: string, purchase: string, label: string) =>
    (
      await ok('book_with_purchase', `學員${cust} ${label}`, U(cust), FN.bookWith, [
        slot,
        id[cust],
        purchase,
      ])
    )[0]?.booking_id as string

  /** 依情形改購買：對不上 → 已用堂數改成 0；已過期 → 到期日改成昨天；正常 → 不動 */
  const prepare = async (kind: Kind, purchase: string) => {
    if (kind === 'mismatch') {
      await q(`update public.customer_purchases set classes_used = 0 where id = $1`, [purchase])
    } else if (kind === 'makeup') {
      await q(
        `update public.customer_purchases set expires_at = now() - interval '1 day' where id = $1`,
        [purchase],
      )
    }
  }

  const refundFailedLogs = async (bid: string) =>
    await q(
      `select subject_type, subject_id, booking_id, customer_id, actor_user_id, actor_role, reason,
              detail->>'reason' r, detail->>'purchase_id' purchase_id, detail->>'context' context
         from public.activity_log where booking_id = $1 and event = 'booking.refund_failed'`,
      [bid],
    )
  const cancelledLog = async (bid: string) =>
    (
      await q(
        `select detail->>'disposition' disposition, detail->>'refund_result' refund_result,
                (detail->>'class_returned')::boolean class_returned
           from public.activity_log where booking_id = $1 and event = 'booking.cancelled'`,
        [bid],
      )
    )[0] ?? null
  const makeupOf = async (bid: string) =>
    await q(
      `select classes_total, classes_used, origin from public.customer_purchases where source_booking_id = $1`,
      [bid],
    )

  type Snap = { used: number | null; ledger: Row[] }
  const snap = async (bid: string, purchase: string): Promise<Snap> => ({
    used: await c.used(purchase),
    ledger: await c.ledgerOf(bid),
  })

  /**
   * 取消之後的共同檢查。
   * actor：失敗歷程預期的操作人（user id 或 null）與角色；context：失敗歷程的 detail.context。
   */
  const verify = async (
    path: string,
    kind: Kind,
    bid: string,
    purchase: string,
    before: Snap,
    actor: { userId: string | null; role: string },
    context: string,
  ) => {
    const p = `${path}／${KIND_LABEL[kind]}`
    const b = await c.booking(bid)
    eq(
      `${p}：預約已取消、堂數處理＝${kind === 'mismatch' ? '不退回' : '退回'}`,
      [b?.status, b?.class_disposition],
      ['cancelled', kind === 'mismatch' ? 'forfeited' : 'refunded'],
    )
    const after = await snap(bid, purchase)
    const log = await cancelledLog(bid)
    if (kind === 'mismatch') {
      eq(`${p}：堂數明細沒有新增`, after.ledger, before.ledger)
      eq(`${p}：購買的已用堂數沒變（仍是 0）`, after.used, before.used)
      eq(`${p}：沒有發補堂`, await makeupOf(bid), [])
      eq(
        `${p}：歷程 booking.refund_failed 一筆（對象、學員、操作人、detail 正確）`,
        await refundFailedLogs(bid),
        [
          {
            subject_type: 'booking',
            subject_id: bid,
            booking_id: bid,
            customer_id: (
              await q(`select customer_id from public.bookings where id = $1`, [bid])
            )[0]?.customer_id,
            actor_user_id: actor.userId,
            actor_role: actor.role,
            reason: null,
            r: 'ledger_mismatch',
            purchase_id: purchase,
            context,
          },
        ],
      )
      eq(
        `${p}：歷程 booking.cancelled 的 disposition＝forfeited、refund_result＝none、沒退回`,
        log,
        {
          disposition: 'forfeited',
          refund_result: 'none',
          class_returned: false,
        },
      )
    } else if (kind === 'normal') {
      eq(
        `${p}：退回原購買：已用 −1、明細多一筆 +1 cancel_refund`,
        [before.used! - after.used!, after.ledger],
        [1, [...before.ledger, { delta: 1, reason_code: 'cancel_refund' }]],
      )
      eq(`${p}：沒有 booking.refund_failed`, (await refundFailedLogs(bid)).length, 0)
      eq(`${p}：歷程 booking.cancelled 的 disposition＝refunded、refund_result＝returned`, log, {
        disposition: 'refunded',
        refund_result: 'returned',
        class_returned: true,
      })
    } else {
      eq(`${p}：不退原購買（已用堂數、明細不變）`, after, before)
      eq(`${p}：發 1 堂補堂`, await makeupOf(bid), [
        { classes_total: 1, classes_used: 0, origin: 'makeup' },
      ])
      eq(`${p}：沒有 booking.refund_failed`, (await refundFailedLogs(bid)).length, 0)
      eq(`${p}：歷程 booking.cancelled 的 disposition＝refunded、refund_result＝makeup`, log, {
        disposition: 'refunded',
        refund_result: 'makeup',
        class_returned: false,
      })
    }
  }

  // =========================================================================
  // 1. 取消 cancel_booking：學員取消（學員A）、教練取消（學員B，Owner 操作）
  // =========================================================================
  for (const [cust, who, role, label] of [
    ['A', 'A', 'customer', '學員取消'],
    ['B', 'owner', 'owner', '教練取消'],
  ] as const) {
    for (const kind of KINDS) {
      const slot = await c.far('mOwner', 'sv1')
      const purchase = await newPurchase(cust, 'sv1')
      const bid = await bookWith(cust, slot, purchase, `預約（${label}／${KIND_LABEL[kind]}）`)
      await prepare(kind, purchase)
      const before = await snap(bid, purchase)
      await ok('cancel_booking', `${label}（${KIND_LABEL[kind]}）`, U(who), FN.cancel, [
        bid,
        '有事',
      ])
      await verify(
        `cancel_booking ${label}`,
        kind,
        bid,
        purchase,
        before,
        { userId: id[who]!, role },
        'cancel_booking',
      )
      eq(
        `cancel_booking ${label}／${KIND_LABEL[kind]}：時段照常重算（沒人了 → available）`,
        (await c.slotRow(slot))?.status,
        'available',
      )
    }
  }

  // =========================================================================
  // 2. 人數不足自動取消 auto_cancel_group_slot（學員C，團班只有 1 人、未成班）
  // =========================================================================
  for (const kind of KINDS) {
    const slot = await c.far('mOwner', 'sv2')
    const purchase = await newPurchase('C', 'sv2')
    const bid = await bookWith('C', slot, purchase, `預約團班（自動取消／${KIND_LABEL[kind]}）`)
    await prepare(kind, purchase)
    const before = await snap(bid, purchase)
    await ok(
      'auto_cancel_group_slot',
      `排程取消未成班時段（${KIND_LABEL[kind]}）`,
      SERVICE,
      FN.autoGroup,
      [slot],
    )
    await verify(
      'auto_cancel_group_slot',
      kind,
      bid,
      purchase,
      before,
      { userId: null, role: 'system' },
      'auto_cancel_group_slot',
    )
    eq(
      `auto_cancel_group_slot／${KIND_LABEL[kind]}：時段照常關閉`,
      (await c.slotRow(slot))?.status,
      'cancelled',
    )
  }

  // =========================================================================
  // 3. 關閉時段 close_slot（學員D，助教關閉自己的時段）
  // =========================================================================
  for (const kind of KINDS) {
    const slot = await c.far('mStaff', 'sv1')
    const purchase = await newPurchase('D', 'sv1')
    const bid = await bookWith('D', slot, purchase, `預約（關閉時段／${KIND_LABEL[kind]}）`)
    await prepare(kind, purchase)
    const before = await snap(bid, purchase)
    await ok('close_slot', `助教關閉時段（${KIND_LABEL[kind]}）`, U('staff'), FN.close, [
      slot,
      '場地維修',
    ])
    await verify(
      'close_slot',
      kind,
      bid,
      purchase,
      before,
      { userId: id.staff!, role: 'staff' },
      'close_slot',
    )
    eq(
      `close_slot／${KIND_LABEL[kind]}：時段照常關閉`,
      (await c.slotRow(slot))?.status,
      'cancelled',
    )
  }

  // =========================================================================
  // 4. 同意請假退回 resolve_leave_request（學員E，已過取消期限 → 送請假 → Owner 同意退回）
  // =========================================================================
  for (const kind of KINDS) {
    const slot = await c.soon('mOwner', 'sv1')
    const purchase = await newPurchase('E', 'sv1')
    const bid = await bookWith('E', slot, purchase, `預約（請假／${KIND_LABEL[kind]}）`)
    const lr = (
      await ok('submit_leave_request', `學員E 送出請假（${KIND_LABEL[kind]}）`, U('E'), FN.submit, [
        bid,
        '生病',
        null,
      ])
    )[0]?.id as string
    await prepare(kind, purchase)
    const before = await snap(bid, purchase)
    await ok(
      'resolve_leave_request',
      `Owner 同意退回（${KIND_LABEL[kind]}）`,
      U('owner'),
      FN.resolve,
      [lr, 'approve_refund', null],
    )
    await verify(
      'resolve_leave_request',
      kind,
      bid,
      purchase,
      before,
      { userId: id.owner!, role: 'owner' },
      'resolve_leave_request',
    )
    eq(
      `resolve_leave_request／${KIND_LABEL[kind]}：申請照常變成已同意退回`,
      (await c.leave(lr))?.status,
      'approved_refund',
    )
    eq(
      `resolve_leave_request／${KIND_LABEL[kind]}：時段照常重算（沒人了 → available）`,
      (await c.slotRow(slot))?.status,
      'available',
    )
  }

  // =========================================================================
  // 5. 資料轉換第二段（學員F，已過上課時間的待確認）
  // =========================================================================
  const conv: Array<{ kind: Kind; bid: string; purchase: string; slot: string; before: Snap }> = []
  for (const kind of KINDS) {
    const slot = await c.past('mOwner', 'sv2')
    const purchase = await newPurchase('F', 'sv2')
    // 照函式的做法扣 1 堂並寫明細（與 insertBooking 相同，只是用這一筆購買）
    const bid = (
      await q(
        `insert into public.bookings (tenant_id, slot_id, customer_id, service_id, status, purchase_id)
         values ($1, $2, $3, $4, 'pending', $5) returning id`,
        [id.tenant, slot, id.F, id.sv2, purchase],
      )
    )[0].id as string
    await q(`update public.customer_purchases set classes_used = classes_used + 1 where id = $1`, [
      purchase,
    ])
    await q(
      `insert into public.class_ledger (purchase_id, booking_id, delta, reason_code) values ($1, $2, -1, 'booking')`,
      [purchase, bid],
    )
    await prepare(kind, purchase)
    conv.push({ kind, bid, purchase, slot, before: await snap(bid, purchase) })
  }
  {
    const r = await runMigrationFile(c.db, P2.dataConversion)
    c.rec.ok('資料轉換 20261203100400 執行成功', r.ok, JSON.stringify(r.error))
  }
  for (const { kind, bid, purchase, slot, before } of conv) {
    await verify(
      '資料轉換第二段',
      kind,
      bid,
      purchase,
      before,
      { userId: null, role: 'system' },
      'p2_stale_pending',
    )
    eq(
      `資料轉換第二段／${KIND_LABEL[kind]}：時段照常重算（available）`,
      (await c.slotRow(slot))?.status,
      'available',
    )
    const body = (
      await q(`select body from public.notification_log where related_id = $1`, [bid])
    ).map((x) => x.body as string)
    eq(`資料轉換第二段／${KIND_LABEL[kind]}：站內通知一筆`, body.length, 1)
    if (kind === 'mismatch') {
      c.rec.ok(
        `資料轉換第二段／${KIND_LABEL[kind]}：通知文字不含「已退回」`,
        !body[0]?.includes('已退回'),
        body[0],
      )
      c.rec.ok(
        `資料轉換第二段／${KIND_LABEL[kind]}：通知文字說堂數沒有退回、請聯絡教練`,
        body[0]?.endsWith('這筆預約已取消，這堂課的堂數沒有退回，請聯絡教練。'),
        body[0],
      )
    } else {
      c.rec.ok(
        `資料轉換第二段／${KIND_LABEL[kind]}：通知文字照舊`,
        body[0]?.endsWith(
          kind === 'normal' ? '已退回 1 堂。' : '原本的堂數已過期，已改發補堂 1 堂。',
        ),
        body[0],
      )
    }
  }

  // =========================================================================
  // 6. 內部函式：登入者不可直接呼叫；退不回去時發出警告（英文代碼＋預約 id）
  // =========================================================================
  {
    const slot = await c.far('mOwner', 'sv1')
    const purchase = await newPurchase('G', 'sv1')
    const bid = await bookWith('G', slot, purchase, '預約（內部函式檢查用）')
    const sql = `select * from public.refund_class_and_disposition($1, 'cancel_refund', null, 'system', 'test')`
    const before = await c.fingerprint()
    for (const [w, label] of [
      ['G', '學員G'],
      ['owner', 'Owner'],
    ] as const) {
      const r = await callAt(c.db, U(w), [], sql, [bid])
      c.rec.ok(
        `refund_class_and_disposition：${label} 直接呼叫 → 沒有執行權限`,
        !r.ok && r.message.includes('permission denied'),
        JSON.stringify(r),
      )
    }
    eq('refund_class_and_disposition：直接呼叫被擋，整個資料庫不變', await c.fingerprint(), before)

    // 管理者身分在交易裡呼叫一次（對不上的情形），收集警告後整筆還原
    await prepare('mismatch', purchase)
    const notices: string[] = []
    let result: Row[] = []
    await c.db.transaction(async (tx) => {
      result = (
        await tx.query<Row>(sql, [bid], {
          onNotice: (n) => notices.push(`${n.severity} ${n.message}`),
        })
      ).rows
      await tx.rollback()
    })
    eq('refund_class_and_disposition：對不上 → 回傳 forfeited／none', result, [
      { disposition: 'forfeited', refund_result: 'none' },
    ])
    eq(
      'refund_class_and_disposition：發出警告 REFUND_FAILED_LEDGER_MISMATCH booking=<預約 id>',
      notices,
      [`WARNING REFUND_FAILED_LEDGER_MISMATCH booking=${bid}`],
    )
  }
})

describe('bfv2 P2 退回堂數失敗（2026-12-02）', () => {
  registerChecks(c.rec.results)
})
