/**
 * 堂數與出席的兩支底層函式（supabase/migrations/20261126100300_bfv2_p1_functions.sql）：
 *   1. apply_class_delta：調整已用堂數並寫一筆明細（扣一堂 −1、退一堂 +1），
 *      調整後超出 0～總堂數就不動、回 false。所有扣堂、退堂都經過它。
 *   2. mark_no_show_bookings：課程結束仍未簽到的已確認預約 → 未出席，寫一筆系統歷程，不動堂數。
 *
 * 原本只有整合測試（tests/integration/bfv2-p1-history-ledger.test.ts，要連真的資料庫，CI 不跑）呼叫過；
 * 這裡在本機模擬資料庫（PGlite）補行為測試，CI 的 npm run test:db 會跑到。
 * 重點：扣、退、上下限臨界值、不變式「已用堂數＝−明細加總」、未出席的時間邊界、權限。
 */
import { describe } from 'vitest'
import {
  ANON,
  createMember,
  createSlot,
  createUser,
  Recorder,
  registerChecks,
  SERVICE,
  seedBookingBasics,
  user,
  type Row,
  type SetupSql,
} from './helpers/harness'
import { bootDatabase } from './helpers/pglite'

const rec = new Recorder()
const { db } = await bootDatabase()
const q = async (sql: string, p: unknown[] = []): Promise<Row[]> =>
  (await db.query<Row>(sql, p)).rows

const DELTA = 'select public.apply_class_delta($1, $2, $3, $4, $5) as ok'
const NO_SHOW = 'select public.mark_no_show_bookings() as n'
const NO_SHOW_LB = 'select public.mark_no_show_bookings($1::interval) as n'

await rec.run(async () => {
  const id = await seedBookingBasics(db)
  const T = id.tenant!

  /** 某筆購買目前的已用堂數、總堂數、明細筆數與明細加總 */
  async function state(purchaseId: string) {
    const p = (
      await q(`select classes_used, classes_total from public.customer_purchases where id = $1`, [
        purchaseId,
      ])
    )[0]
    const l = (
      await q(
        `select count(*)::int n, coalesce(sum(delta), 0)::int s from public.class_ledger where purchase_id = $1`,
        [purchaseId],
      )
    )[0]
    return { used: p.classes_used, total: p.classes_total, rows: l.n, sum: l.s }
  }

  /** 新增一筆預約（每筆一個時段，避免名額與同一學員同時段的限制） */
  async function addBooking(
    customer: 'A' | 'B' | 'C' | 'D',
    slotId: string,
    status: 'confirmed' | 'pending' | 'cancelled' | 'no_show' = 'confirmed',
  ): Promise<string> {
    return (
      await q(
        `insert into public.bookings (tenant_id, slot_id, customer_id, service_id, status, purchase_id, cancel_category)
         values ($1, $2, $3, $4, $5, $6, case when $5 = 'cancelled' then 'legacy' end) returning id`,
        [T, slotId, id[customer], id.sv1, status, id[`p_${customer}_sv1`]],
      )
    )[0].id
  }

  /** 每個時段給一位新教練，時間怎麼搬都不會撞到「同一位教練時段不能重疊」 */
  async function slotOfNewMember(): Promise<string> {
    const u = await createUser(db)
    const m = await createMember(db, T, u, 'staff', 'active', id.mOwner)
    return createSlot(db, T, m, id.sv1!, 24 * 60)
  }

  /** 前置句子：把時段搬成「在 now() + endExpr 結束、長 30 分鐘」（endExpr 是測試自己寫的 SQL 片段） */
  const moveEnd = (slotId: string, endExpr: string): SetupSql => [
    `update public.availability_slots
        set start_at = now() + (${endExpr}) - interval '30 minutes', end_at = now() + (${endExpr})
      where id = $1`,
    [slotId],
  ]

  // =========================================================================
  // 1. apply_class_delta
  // =========================================================================
  const F = 'apply_class_delta'
  const pA = id.p_A_sv1!
  const slotA = await createSlot(db, T, id.mOwner!, id.sv1!, 60)
  const bA = await addBooking('A', slotA)

  // ---------- 不動的情況 ----------
  let r = await rec.check(
    db,
    F,
    '沒有購買（null）→ false',
    SERVICE,
    DELTA,
    [null, bA, -1, 'booking', id.owner],
    'ok',
  )
  rec.eq(`${F} | 沒有購買 → 回 false`, r.ok && r.rows[0].ok, false)
  r = await rec.check(
    db,
    F,
    '變化量 0 → false',
    SERVICE,
    DELTA,
    [pA, bA, 0, 'booking', id.owner],
    'ok',
  )
  rec.eq(`${F} | 變化量 0 → 回 false`, r.ok && r.rows[0].ok, false)
  r = await rec.check(
    db,
    F,
    '購買不存在 → false',
    SERVICE,
    DELTA,
    ['00000000-0000-0000-0000-000000000000', bA, -1, 'booking', id.owner],
    'ok',
  )
  rec.eq(`${F} | 購買不存在 → 回 false`, r.ok && r.rows[0].ok, false)
  rec.eq(`${F} | 以上三種都不動堂數、不寫明細`, await state(pA), {
    used: 0,
    total: 10,
    rows: 0,
    sum: 0,
  })

  // ---------- 扣一堂 ----------
  r = await rec.check(
    db,
    F,
    '扣一堂（−1）',
    SERVICE,
    DELTA,
    [pA, bA, -1, 'booking', id.owner],
    'ok',
  )
  rec.eq(`${F} | 扣一堂 → 回 true`, r.ok && r.rows[0].ok, true)
  rec.eq(`${F} | 扣一堂 → 已用 1、明細 1 筆、加總 −1`, await state(pA), {
    used: 1,
    total: 10,
    rows: 1,
    sum: -1,
  })
  const led = (
    await q(
      `select booking_id, delta, reason_code, actor_user_id from public.class_ledger where purchase_id = $1`,
      [pA],
    )
  )[0]
  rec.eq(`${F} | 明細內容：預約、變化量、原因、操作人照傳入值`, led, {
    booking_id: bA,
    delta: -1,
    reason_code: 'booking',
    actor_user_id: id.owner,
  })

  // ---------- 退一堂 ----------
  r = await rec.check(
    db,
    F,
    '退一堂（+1）、系統操作（操作人 null）',
    SERVICE,
    DELTA,
    [pA, bA, 1, 'cancel_refund', null],
    'ok',
  )
  rec.eq(`${F} | 退一堂 → 回 true`, r.ok && r.rows[0].ok, true)
  rec.eq(`${F} | 退一堂 → 已用 0、明細 2 筆、加總 0`, await state(pA), {
    used: 0,
    total: 10,
    rows: 2,
    sum: 0,
  })
  rec.eq(
    `${F} | 系統操作的明細操作人是 null`,
    (
      await q(
        `select actor_user_id from public.class_ledger where purchase_id = $1 and delta = 1`,
        [pA],
      )
    )[0].actor_user_id,
    null,
  )

  // ---------- 下限：已用 0 再退 ----------
  r = await rec.check(
    db,
    F,
    '已用 0 再退一堂',
    SERVICE,
    DELTA,
    [pA, bA, 1, 'cancel_refund', null],
    'ok',
  )
  rec.eq(`${F} | 已用 0 再退 → 回 false（不會變成 −1）`, r.ok && r.rows[0].ok, false)
  rec.eq(`${F} | 已用 0 再退 → 不動、不寫明細`, await state(pA), {
    used: 0,
    total: 10,
    rows: 2,
    sum: 0,
  })

  // ---------- 上限：總堂數 2 ----------
  const pSmall = (
    await q(
      `insert into public.customer_purchases (tenant_id, customer_id, service_id, classes_total, classes_used,
         expires_at, payment_self_reported, approval_status, approved_at)
       values ($1, $2, $3, 2, 0, now() + interval '60 days', 'claimed_paid', 'confirmed', now()) returning id`,
      [T, id.B, id.sv1],
    )
  )[0].id
  r = await rec.check(
    db,
    F,
    '總堂數 2：扣到剩 1（已用 0→1）',
    SERVICE,
    DELTA,
    [pSmall, null, -1, 'booking', id.B],
    'ok',
  )
  rec.eq(`${F} | 已用 0→1 → 回 true`, r.ok && r.rows[0].ok, true)
  r = await rec.check(
    db,
    F,
    '總堂數 2：扣最後一堂（已用 1→2，剛好等於總堂數）',
    SERVICE,
    DELTA,
    [pSmall, null, -1, 'booking', id.B],
    'ok',
  )
  rec.eq(`${F} | 已用 1→2（剛好用完）→ 回 true`, r.ok && r.rows[0].ok, true)
  r = await rec.check(
    db,
    F,
    '總堂數 2：用完再扣（已用 2→3）',
    SERVICE,
    DELTA,
    [pSmall, null, -1, 'booking', id.B],
    'ok',
  )
  rec.eq(`${F} | 用完再扣 → 回 false`, r.ok && r.rows[0].ok, false)
  rec.eq(`${F} | 用完再扣 → 已用仍 2、明細仍 2 筆`, await state(pSmall), {
    used: 2,
    total: 2,
    rows: 2,
    sum: -2,
  })

  // ---------- 一次變化超過 1 ----------
  r = await rec.check(
    db,
    F,
    '已用 2 一次退 3（會變 −1）',
    SERVICE,
    DELTA,
    [pSmall, null, 3, 'admin_adjust', id.owner],
    'ok',
  )
  rec.eq(`${F} | 一次退 3 超過下限 → 回 false`, r.ok && r.rows[0].ok, false)
  r = await rec.check(
    db,
    F,
    '已用 2 一次退 2（剛好回到 0）',
    SERVICE,
    DELTA,
    [pSmall, null, 2, 'admin_adjust', id.owner],
    'ok',
  )
  rec.eq(`${F} | 一次退 2 剛好回到 0 → 回 true`, r.ok && r.rows[0].ok, true)
  r = await rec.check(
    db,
    F,
    '已用 0 一次扣 3（超過總堂數 2）',
    SERVICE,
    DELTA,
    [pSmall, null, -3, 'admin_adjust', id.owner],
    'ok',
  )
  rec.eq(`${F} | 一次扣 3 超過上限 → 回 false`, r.ok && r.rows[0].ok, false)
  rec.eq(`${F} | 一次多堂 → 已用 0、明細 3 筆、加總 0`, await state(pSmall), {
    used: 0,
    total: 2,
    rows: 3,
    sum: 0,
  })

  // ---------- 不變式：已用堂數＝−明細加總（一連串扣退後） ----------
  const pC = id.p_C_sv1!
  for (const d of [-1, -1, -1, 1, -1, 1, 1, -1]) {
    await q(DELTA, [pC, null, d, d < 0 ? 'booking' : 'cancel_refund', null])
  }
  const sC = await state(pC)
  rec.ok(
    `${F} | 不變式：一連串扣退後，已用（${sC.used}）＝−明細加總（${-sC.sum}）`,
    sC.used === -sC.sum && sC.used === 2,
    JSON.stringify(sC),
  )
  const bad = await q(
    `select p.id from public.customer_purchases p
       left join public.class_ledger l on l.purchase_id = p.id
      where p.id = any($1::uuid[])
      group by p.id, p.classes_used
     having p.classes_used <> -coalesce(sum(l.delta), 0)`,
    [[pA, pSmall, pC]],
  )
  rec.eq(`${F} | 不變式：本檔用過的三筆購買全部對得上`, bad, [])

  // ---------- 權限 ----------
  await rec.check(
    db,
    F,
    '學員（登入者）不能直接呼叫',
    user(id.A!),
    DELTA,
    [pA, bA, 1, 'cancel_refund', id.A],
    'permission denied',
  )
  await rec.check(
    db,
    F,
    '沒登入不能呼叫',
    ANON,
    DELTA,
    [pA, bA, 1, 'cancel_refund', null],
    'permission denied',
  )
  rec.eq(`${F} | 被擋的呼叫沒有動到堂數`, await state(pA), { used: 0, total: 10, rows: 2, sum: 0 })

  // =========================================================================
  // 2. mark_no_show_bookings
  // =========================================================================
  const G = 'mark_no_show_bookings'
  const pD = id.p_D_sv1!
  // 用學員 D 的購買先扣 3 堂（模擬預約時已扣），之後確認標未出席不動堂數
  for (let i = 0; i < 3; i++) await q(DELTA, [pD, null, -1, 'booking', null])
  const dBefore = await state(pD)

  // 每一種情況一個時段、一筆預約；時間在同一個交易裡用同一個 now() 設定，邊界可以精確重現
  const cases = {
    endedJustNow: { cust: 'D', status: 'confirmed', end: "- interval '1 second'", want: 'no_show' },
    endsExactlyNow: { cust: 'D', status: 'confirmed', end: "interval '0'", want: 'confirmed' },
    notEnded: { cust: 'D', status: 'confirmed', end: "interval '1 second'", want: 'confirmed' },
    atLookback: { cust: 'D', status: 'confirmed', end: "- interval '30 days'", want: 'no_show' },
    beforeLookback: {
      cust: 'D',
      status: 'confirmed',
      end: "- interval '30 days 1 second'",
      want: 'confirmed',
    },
    checkedIn: {
      cust: 'D',
      status: 'confirmed',
      end: "- interval '1 hour'",
      want: 'confirmed',
      checkedIn: true,
    },
    pending: { cust: 'D', status: 'pending', end: "- interval '1 hour'", want: 'pending' },
    cancelled: { cust: 'D', status: 'cancelled', end: "- interval '1 hour'", want: 'cancelled' },
    alreadyNoShow: { cust: 'D', status: 'no_show', end: "- interval '1 hour'", want: 'no_show' },
  } as const
  type Key = keyof typeof cases
  const slotOf = {} as Record<Key, string>
  const bookingOf = {} as Record<Key, string>
  for (const k of Object.keys(cases) as Key[]) {
    const c = cases[k]
    slotOf[k] = await slotOfNewMember()
    bookingOf[k] = await addBooking(c.cust, slotOf[k], c.status)
    if ('checkedIn' in c) {
      await q(`update public.bookings set checked_in_at = now() where id = $1`, [bookingOf[k]])
    }
  }
  const setup = (Object.keys(cases) as Key[]).map((k) => moveEnd(slotOf[k], cases[k].end))

  r = await rec.checkAt(db, G, '預設回溯 30 天，九種情況一起跑', SERVICE, setup, NO_SHOW, [], 'ok')
  rec.eq(`${G} | 回傳筆數 2（剛結束 1 秒、剛好 30 天前結束）`, r.ok && r.rows[0].n, 2)

  const statusOf = async (k: Key) =>
    (await q(`select status from public.bookings where id = $1`, [bookingOf[k]]))[0].status
  const label: Record<Key, string> = {
    endedJustNow: '下課 1 秒前 → 未出席',
    endsExactlyNow: '剛好現在下課（還沒「結束之後」）→ 不動',
    notEnded: '1 秒後才下課 → 不動',
    atLookback: '剛好 30 天前下課（回溯邊界含）→ 未出席',
    beforeLookback: '30 天又 1 秒前下課（超出回溯）→ 不動',
    checkedIn: '已簽到 → 不動',
    pending: '待確認 → 不動',
    cancelled: '已取消 → 不動',
    alreadyNoShow: '已經是未出席 → 不重複處理',
  }
  for (const k of Object.keys(cases) as Key[]) {
    rec.eq(`${G} | ${label[k]}`, await statusOf(k), cases[k].want)
  }

  // ---------- 歷程 ----------
  const logs = await q(
    `select booking_id, subject_type, subject_id, customer_id, tenant_id, actor_user_id, actor_role, detail
       from public.activity_log where event = 'booking.no_show' order by booking_id`,
  )
  rec.eq(
    `${G} | 歷程：只有被標記的 2 筆各一筆 booking.no_show`,
    logs.map((x: Row) => x.booking_id).sort(),
    [bookingOf.endedJustNow, bookingOf.atLookback].sort(),
  )
  rec.ok(
    `${G} | 歷程內容：系統操作（操作人 null）、主體是預約、學員與團隊正確、detail.source＝system`,
    logs.length === 2 &&
      logs.every(
        (x: Row) =>
          x.actor_role === 'system' &&
          x.actor_user_id === null &&
          x.subject_type === 'booking' &&
          x.subject_id === x.booking_id &&
          x.customer_id === id.D &&
          x.tenant_id === T &&
          x.detail?.source === 'system',
      ),
    JSON.stringify(logs),
  )

  // ---------- 不動堂數 ----------
  rec.eq(`${G} | 標未出席不動堂數、不寫明細`, await state(pD), dBefore)

  // ---------- 重跑 ----------
  // 「剛好現在下課」「1 秒後才下課」兩筆到這時已經下課了；先搬到 1 小時後，重跑只看已處理過的會不會重複
  const later = (k: Key) => moveEnd(slotOf[k], "interval '1 hour'")
  r = await rec.checkAt(
    db,
    G,
    '重跑一次（未下課的兩筆先搬到 1 小時後）',
    SERVICE,
    [later('endsExactlyNow'), later('notEnded')],
    NO_SHOW,
    [],
    'ok',
  )
  rec.eq(`${G} | 重跑回傳 0`, r.ok && r.rows[0].n, 0)
  rec.eq(
    `${G} | 重跑後歷程仍只有 2 筆`,
    (await q(`select count(*)::int n from public.activity_log where event = 'booking.no_show'`))[0]
      .n,
    2,
  )

  // ---------- 自訂回溯區間 ----------
  // 30 天又 1 秒前下課的那筆，回溯改成 31 天就抓得到
  r = await rec.check(db, G, '回溯 31 天', SERVICE, NO_SHOW_LB, ['31 days'], 'ok')
  rec.eq(`${G} | 回溯 31 天 → 抓到超出 30 天的那 1 筆`, r.ok && r.rows[0].n, 1)
  rec.eq(`${G} | 回溯 31 天 → 該筆變未出席`, await statusOf('beforeLookback'), 'no_show')

  // 回溯 1 小時：之前「1 秒後才下課」的那筆現在已經下課（測試跑了一段時間），但它離現在不到 1 小時才會被抓；
  // 為了不依賴測試速度，把它搬到 2 小時前 → 超出 1 小時回溯，不動
  r = await rec.checkAt(
    db,
    G,
    '回溯 1 小時、課在 2 小時前結束',
    SERVICE,
    [moveEnd(slotOf.notEnded, "- interval '2 hours'")],
    NO_SHOW_LB,
    ['1 hour'],
    'ok',
  )
  rec.eq(`${G} | 回溯 1 小時、2 小時前下課 → 回傳 0`, r.ok && r.rows[0].n, 0)
  rec.eq(`${G} | 回溯 1 小時、2 小時前下課 → 不動`, await statusOf('notEnded'), 'confirmed')

  // ---------- 權限 ----------
  await rec.check(db, G, '學員（登入者）不能呼叫', user(id.A!), NO_SHOW, [], 'permission denied')
  await rec.check(db, G, '沒登入不能呼叫', ANON, NO_SHOW, [], 'permission denied')
  const acl = await q(
    `select has_function_privilege('service_role', 'public.mark_no_show_bookings(interval)', 'execute') s,
            has_function_privilege('authenticated', 'public.apply_class_delta(uuid, uuid, int, text, uuid)', 'execute') a,
            has_function_privilege('anon', 'public.apply_class_delta(uuid, uuid, int, text, uuid)', 'execute') n`,
  )
  rec.eq('權限：排程（service_role）可執行標未出席；登入者與沒登入都不能直接調整堂數', acl[0], {
    s: true,
    a: false,
    n: false,
  })
})

describe('堂數調整（apply_class_delta）與標未出席（mark_no_show_bookings）', () => {
  registerChecks(rec.results)
})
