/**
 * 預約流程改版 v2 第 2 階段：到期與補堂（計畫任務 16；Review Focus 第 7、8 點）。
 *
 * 規格 §4.3 第 3 點、§9.2（上課時間 ≤ 購買到期日；沒有到期日不檢查）、§7.1（改期同樣檢查）、
 * §9.3（退回時原購買已過期 → 發 1 堂補堂，到期日＝當下＋平台設定的補堂寬限天數）、§13（數值取自平台設定）、
 * §20 補充（補堂被拿去預約、補堂過期後退回，會再發一筆補堂）。
 */
import { describe } from 'vitest'
import { bootP2, FN } from './helpers/bfv2-p2'
import { createCustomer, createPurchase, registerChecks, type Who } from './helpers/harness'

const c = await bootP2()
const { id, U, ok, err, at, eq, q } = c

await c.rec.run(async () => {
  const D = 24 * 60
  const newCustomer = async (name: string) => {
    id[name] = await createCustomer(c.db, `學員${name}`)
    return id[name]!
  }
  const W = (name: string): Who => U(name)
  const purchase = (cust: string, expiresSql: string, serviceKey = 'sv1', total = 10) =>
    createPurchase(c.db, {
      tenantId: id.tenant!,
      customerId: id[cust]!,
      serviceId: id[serviceKey]!,
      total,
      expiresSql,
    })
  /** 把購買的到期日設成「某個時段的開課時間 ＋ 秒數」 */
  const expireAtSlot = (p: string, slot: string, plusSeconds = 0) =>
    q(
      `update public.customer_purchases
          set expires_at = (select start_at from public.availability_slots where id = $2) + make_interval(secs => $3)
        where id = $1`,
      [p, slot, plusSeconds],
    )

  // =========================================================================
  // 一、Review Focus 8：到期日與上課時間
  // =========================================================================
  await newCustomer('X')
  {
    const p = await purchase('X', "now() + interval '60 days'")
    const s1 = await c.far('mOwner', 'sv1')
    await expireAtSlot(p, s1, 0)
    await ok(
      'book_with_purchase',
      '學員X 指定購買：到期日＝上課時間（剛好等於 → 可以）',
      W('X'),
      FN.bookWith,
      [s1, id.X, p],
    )
    const s2 = await c.far('mOwner', 'sv1')
    await expireAtSlot(p, s2, -1)
    await err(
      'book_with_purchase',
      '學員X 指定購買：到期日＝上課時間 − 1 秒（早 1 秒 → 擋）',
      W('X'),
      FN.bookWith,
      [s2, id.X, p],
      'PURCHASE_EXPIRES_BEFORE_CLASS',
    )
    await err(
      'book_with_purchase',
      '學員X 自動選購買：唯一的購買早 1 秒到期',
      W('X'),
      FN.book,
      [s2, id.X],
      'PURCHASE_EXPIRES_BEFORE_CLASS',
    )
    await expireAtSlot(p, s2, 0)
    await ok(
      'book_with_purchase',
      '學員X 自動選購買：到期日＝上課時間（剛好等於 → 可以）',
      W('X'),
      FN.book,
      [s2, id.X],
    )
  }
  // 自動選購買
  await newCustomer('Y')
  {
    await purchase('Y', "now() + interval '1 day'")
    const pLong = await purchase('Y', "now() + interval '60 days'")
    const r = await ok(
      'book_with_purchase',
      '學員Y 自動選購買（1 天後到期、60 天後到期，課在 3 天後）',
      W('Y'),
      FN.book,
      [await c.far('mOwner', 'sv1'), id.Y],
    )
    eq(
      '自動選購買：跳過到期日不夠的那筆、用 60 天的',
      (await c.booking(r[0]?.booking_id))?.purchase_id,
      pLong,
    )
  }
  await newCustomer('Y2')
  {
    const p30 = await purchase('Y2', "now() + interval '30 days'")
    await purchase('Y2', "now() + interval '60 days'")
    await purchase('Y2', 'null')
    const r = await ok(
      'book_with_purchase',
      '學員Y2 自動選購買（30 天、60 天、沒有到期日）',
      W('Y2'),
      FN.book,
      [await c.far('mOwner', 'sv1'), id.Y2],
    )
    eq('自動選購買：都夠時用最早到期的那筆', (await c.booking(r[0]?.booking_id))?.purchase_id, p30)
  }
  await newCustomer('Z')
  {
    await purchase('Z', "now() + interval '1 day'")
    await err(
      'book_with_purchase',
      '學員Z 只有 1 天後到期的購買、課在 3 天後',
      W('Z'),
      FN.book,
      [await c.far('mOwner', 'sv1'), id.Z],
      'PURCHASE_EXPIRES_BEFORE_CLASS',
    )
  }
  await newCustomer('N')
  {
    await purchase('N', "now() + interval '60 days'", 'sv1', 1)
    await ok('book_with_purchase', '學員N 用掉唯一的 1 堂', W('N'), FN.book, [
      await c.far('mOwner', 'sv1'),
      id.N,
    ])
    await err(
      'book_with_purchase',
      '學員N 堂數用完再預約',
      W('N'),
      FN.book,
      [await c.far('mOwner', 'sv1'), id.N],
      'NO_BALANCE',
    )
    const pExp = await purchase('N', "now() - interval '1 day'")
    await err(
      'book_with_purchase',
      '學員N 只剩已過期的購買',
      W('N'),
      FN.book,
      [await c.far('mOwner', 'sv1'), id.N],
      'NO_BALANCE',
    )
    await err(
      'book_with_purchase',
      '學員N 指定已過期的購買',
      W('N'),
      FN.bookWith,
      [await c.far('mOwner', 'sv1'), id.N, pExp],
      'PURCHASE_INVALID',
    )
    await err(
      'book_with_purchase',
      '學員N 指定學員A 的購買',
      W('N'),
      FN.bookWith,
      [await c.far('mOwner', 'sv1'), id.N, id.p_A_sv1],
      'PURCHASE_INVALID',
    )
    await err(
      'book_with_purchase',
      '學員A 指定團班的購買預約一對一',
      U('A'),
      FN.bookWith,
      [await c.far('mOwner', 'sv1'), id.A, id.p_A_sv2],
      'PURCHASE_INVALID',
    )
    const pReview = (
      await q(
        `insert into public.customer_purchases (tenant_id, customer_id, service_id, classes_total, classes_used, expires_at,
           payment_self_reported, approval_status) values ($1, $2, $3, 10, 0, now() + interval '60 days', 'claimed_paid', 'pending_review') returning id`,
        [id.tenant, id.N, id.sv1],
      )
    )[0].id
    await err(
      'book_with_purchase',
      '學員N 指定還在審核中的購買',
      W('N'),
      FN.bookWith,
      [await c.far('mOwner', 'sv1'), id.N, pReview],
      'PURCHASE_INVALID',
    )
  }
  // 沒有到期日的購買不受限
  await newCustomer('V')
  {
    await purchase('V', 'null')
    await ok('book_with_purchase', '學員V 沒有到期日的購買、預約 400 天後的課', W('V'), FN.book, [
      await c.slotAt('mOwner', 'sv1', 400 * D),
      id.V,
    ])
  }
  // 改期到晚於到期日的時段
  await newCustomer('R')
  {
    const p = await purchase('R', "now() + interval '60 days'")
    const b = await c.book('R', await c.far('mOwner', 'sv1'), '預約（改期到期日用）')
    const tLate = await c.far('mOwner', 'sv1')
    await expireAtSlot(p, tLate, -1)
    const before = await c.fingerprint()
    await err(
      'reschedule_booking',
      '學員R 改期到到期日之後 1 秒的時段',
      W('R'),
      FN.reschedule,
      [b, tLate, null],
      'PURCHASE_EXPIRES_BEFORE_CLASS',
    )
    await err(
      'reschedule_booking',
      'Owner 代改期到到期日之後 1 秒的時段',
      U('owner'),
      FN.reschedule,
      [b, tLate, '調課'],
      'PURCHASE_EXPIRES_BEFORE_CLASS',
    )
    eq('改期被到期日擋：整個資料庫不變', await c.fingerprint(), before)
    await expireAtSlot(p, tLate, 0)
    await ok(
      'reschedule_booking',
      '學員R 改期到開課時間＝到期日的時段（剛好等於 → 可以）',
      W('R'),
      FN.reschedule,
      [b, tLate, null],
    )
  }

  // =========================================================================
  // 二、Review Focus 7：補堂
  // =========================================================================
  const makeups = async (b: string) =>
    await q(
      `select tenant_id, customer_id, service_id, package_id, classes_total, classes_used, origin, approval_status,
              expires_at - approved_at = interval '30 days' d30
         from public.customer_purchases where source_booking_id = $1`,
      [b],
    )
  await newCustomer('M')
  const pM = await purchase('M', "now() + interval '60 days'")
  const bM = await c.book('M', await c.far('mOwner', 'sv1'), '預約（補堂用）')
  await q(
    `update public.customer_purchases set expires_at = now() - interval '1 minute' where id = $1`,
    [pM],
  )
  const ledgerM = await c.ledgerOf(bM)
  await ok('cancel_booking', '學員M 取消（原購買已過期 → 補堂）', W('M'), FN.cancel, [bM, '生病'])
  eq(
    '補堂：1 堂、未用、同教練同學員同服務、沒有商品、來源＝makeup、已核准、到期日＝當下 + 30 天',
    await makeups(bM),
    [
      {
        tenant_id: id.tenant,
        customer_id: id.M,
        service_id: id.sv1,
        package_id: null,
        classes_total: 1,
        classes_used: 0,
        origin: 'makeup',
        approval_status: 'confirmed',
        d30: true,
      },
    ],
  )
  eq(
    '補堂：到期日＝取消當下 + 30 天（與取消時間同一個 now()）',
    (
      await q(
        `select cp.expires_at = b.cancelled_at + interval '30 days' ok
           from public.customer_purchases cp join public.bookings b on b.id = cp.source_booking_id where b.id = $1`,
        [bM],
      )
    )[0]?.ok,
    true,
  )
  eq(
    '補堂：原購買已用堂數不變（1）、原預約沒有新明細',
    [await c.used(pM), await c.ledgerOf(bM)],
    [1, ledgerM],
  )
  eq('補堂：預約仍記為退回', (await c.booking(bM)).class_disposition, 'refunded')
  eq(
    '補堂：歷程 purchase.makeup_issued（系統、來源購買與來源預約正確）',
    await q(
      `select actor_role, detail->>'source_purchase_id' sp, detail->>'source_booking_id' sb
         from public.activity_log where booking_id = $1 and event = 'purchase.makeup_issued'`,
      [bM],
    ),
    [{ actor_role: 'system', sp: pM, sb: bM }],
  )
  eq(
    '補堂：取消歷程 refund_result＝makeup、class_returned＝false',
    await q(
      `select detail->>'refund_result' rr, detail->>'class_returned' cr from public.activity_log where booking_id = $1 and event = 'booking.cancelled'`,
      [bM],
    ),
    [{ rr: 'makeup', cr: 'false' }],
  )
  // 補堂拿來預約；之後補堂也過期、再取消 → 再發一筆補堂
  const mk1 = (
    await q(`select id from public.customer_purchases where source_booking_id = $1`, [bM])
  )[0]?.id
  const bM2 = await c.book('M', await c.far('mOwner', 'sv1'), '用補堂預約')
  eq(
    '用補堂預約：預約用的是補堂、補堂已用 1、明細 −1',
    [(await c.booking(bM2))?.purchase_id, await c.used(mk1), await c.ledgerOf(bM2)],
    [mk1, 1, [{ delta: -1, reason_code: 'booking' }]],
  )
  await q(
    `update public.customer_purchases set expires_at = now() - interval '1 minute' where id = $1`,
    [mk1],
  )
  await ok('cancel_booking', '學員M 取消用補堂的預約（補堂也過期了）', W('M'), FN.cancel, [
    bM2,
    '生病',
  ])
  eq(
    '補堂過期後退回：再發一筆補堂、舊補堂已用仍 1',
    [(await makeups(bM2)).length, await c.used(mk1)],
    [1, 1],
  )

  // 臨界值：原購買到期日＝現在 → 算已過期（發補堂）；＝現在 + 1 秒 → 退回原購買
  await newCustomer('K')
  {
    const p = await purchase('K', "now() + interval '60 days'")
    const b1 = await c.book('K', await c.far('mOwner', 'sv1'), '預約（到期臨界值：等於）')
    await at(
      'cancel_booking',
      '學員K 取消：原購買到期日＝現在（剛好到期 → 補堂）',
      W('K'),
      [[`update public.customer_purchases set expires_at = now() where id = $1`, [p]]],
      FN.cancel,
      [b1, '生病'],
      'ok',
    )
    eq(
      '到期日＝現在：發補堂、原購買不退',
      [(await makeups(b1)).length, (await c.ledgerOf(b1)).length],
      [1, 1],
    )
    await q(
      `update public.customer_purchases set expires_at = now() + interval '60 days' where id = $1`,
      [p],
    )
    const b2 = await c.book('K', await c.far('mOwner', 'sv1'), '預約（到期臨界值：多 1 秒）')
    await at(
      'cancel_booking',
      '學員K 取消：原購買到期日＝現在 + 1 秒（還沒到期 → 退回原購買）',
      W('K'),
      [
        [
          `update public.customer_purchases set expires_at = now() + interval '1 second' where id = $1`,
          [p],
        ],
      ],
      FN.cancel,
      [b2, '生病'],
      'ok',
    )
    eq(
      '到期日＝現在 + 1 秒：沒有補堂、原購買退回（明細 +1）',
      [(await makeups(b2)).length, await c.ledgerOf(b2)],
      [
        0,
        [
          { delta: -1, reason_code: 'booking' },
          { delta: 1, reason_code: 'cancel_refund' },
        ],
      ],
    )
  }

  // 平台設定讀不到 → 擋下，不用預設值頂替（在同一個交易裡刪設定，失敗時一起還原，不影響別的測試）
  await newCustomer('S')
  {
    const p = await purchase('S', "now() + interval '60 days'")
    const b = await c.book('S', await c.far('mOwner', 'sv1'), '預約（設定缺漏用）')
    const before = await c.fingerprint()
    await at(
      'cancel_booking',
      '學員S 取消：補堂寬限天數的設定不見（原購買已過期）',
      W('S'),
      [
        `delete from public.platform_settings where key = 'makeup_grace_days'`,
        [
          `update public.customer_purchases set expires_at = now() - interval '1 minute' where id = $1`,
          [p],
        ],
      ],
      FN.cancel,
      [b, '生病'],
      'SETTING_MISSING',
    )
    eq(
      '設定缺漏：整筆不變（預約仍已確認、沒有補堂、歷程明細不變）',
      [await c.fingerprint(), await c.status(b)],
      [before, 'confirmed'],
    )
    eq(
      '設定缺漏：設定仍在（交易還原）',
      (await q(`select value from public.platform_settings where key = 'makeup_grace_days'`))
        .length,
      1,
    )
  }

  // 其他會退回的路徑，原購買已過期時一樣發補堂；臨時取消不退回、不發補堂
  await newCustomer('P')
  {
    const p = await purchase('P', "now() + interval '60 days'")
    const bOwner = await c.book('P', await c.far('mOwner', 'sv1'), '預約（Owner 取消 + 過期）')
    const sClose = await c.far('mOwner', 'sv1')
    const bClose = await c.book('P', sClose, '預約（關閉時段 + 過期）')
    const bLeave = await c.book('P', await c.soon('mOwner', 'sv1'), '預約（同意退回 + 過期）')
    const lLeave = (
      await ok('submit_leave_request', '學員P 送出請假', W('P'), FN.submit, [bLeave, '生病', null])
    )[0]?.id
    const bLate = await c.book('P', await c.soon('mOwner', 'sv1'), '預約（臨時取消 + 過期）')
    await q(
      `update public.customer_purchases set expires_at = now() - interval '1 minute' where id = $1`,
      [p],
    )
    await ok('cancel_booking', 'Owner 取消（原購買已過期）', U('owner'), FN.cancel, [
      bOwner,
      '教練有事',
    ])
    await ok('close_slot', 'Owner 關閉時段（原購買已過期）', U('owner'), FN.close, [sClose, '場地'])
    await ok('resolve_leave_request', 'Owner 同意退回（原購買已過期）', U('owner'), FN.resolve, [
      lLeave,
      'approve_refund',
      null,
    ])
    await ok('late_cancel_booking', 'Owner 代登臨時取消（原購買已過期）', U('owner'), FN.late, [
      bLate,
      '沒來',
    ])
    eq(
      '原購買已過期：Owner 取消、關閉時段、同意退回各發 1 筆補堂；臨時取消不發',
      [
        (await makeups(bOwner)).length,
        (await makeups(bClose)).length,
        (await makeups(bLeave)).length,
        (await makeups(bLate)).length,
      ],
      [1, 1, 1, 0],
    )
    eq('原購買已過期：原購買已用堂數維持 4（4 筆預約都沒有退回原購買）', await c.used(p), 4)
  }

  eq('全部購買（含補堂）「已用堂數＝−明細加總」', await c.ledgerMismatches(), [])
})

describe('bfv2 P2 到期與補堂（計畫任務 16）', () => {
  registerChecks(c.rec.results)
})
