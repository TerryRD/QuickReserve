/** 預約流程改版 v2 第 2 階段（bfv2 P2）的 migration 檔名與共用工具，給 bfv2-p2-*.test.ts 共用 */
import {
  createCustomer,
  createMember,
  createPlatformAdmin,
  createPurchase,
  createService,
  createSlot,
  createUser,
  Recorder,
  seedBookingBasics,
  user,
  type Row,
  type SetupSql,
  type Who,
} from './harness'
import { bootDatabase, type PGlite } from './pglite'

export const P2 = {
  tables: '20261203100000_bfv2_p2_tables.sql',
  cronGates: '20261203100100_bfv2_p2_cron_gates.sql',
  bookingFunctions: '20261203100200_bfv2_p2_booking_functions.sql',
  leaveFunctions: '20261203100300_bfv2_p2_leave_functions.sql',
  dataConversion: '20261203100400_bfv2_p2_data_conversion.sql',
} as const

/** 第 1～4 份（原 QR-A 腳本的 DRAFTS 順序：資料表、預約函式、請假函式、資料轉換） */
export const P2_DRAFTS = [
  P2.tables,
  P2.bookingFunctions,
  P2.leaveFunctions,
  P2.dataConversion,
] as const

/** 第 2 階段全部 5 個檔：以「現行版本」當底時要先跳過，由各測試自己挑時機跑 */
export const P2_ALL = [...P2_DRAFTS, P2.cronGates] as const

// ---------------------------------------------------------------------------
// 規則檢查（bfv2-p2-formation／cancel／leave／permissions／expiry-makeup／auto-cancel／conversion）共用
// ---------------------------------------------------------------------------

/** 各函式的呼叫句（參數順序照函式簽章） */
export const FN = {
  book: 'select * from public.book_with_purchase($1, $2, null, null)',
  bookWith: 'select * from public.book_with_purchase($1, $2, null, $3)',
  cancel: 'select * from public.cancel_booking($1, $2)',
  late: 'select * from public.late_cancel_booking($1, $2)',
  reschedule: 'select * from public.reschedule_booking($1, $2, $3)',
  close: 'select * from public.close_slot($1, $2)',
  confirm: 'select * from public.confirm_booking($1)',
  checkin: 'select * from public.checkin_booking($1)',
  submit: 'select * from public.submit_leave_request($1, $2, $3)',
  withdraw: 'select * from public.withdraw_leave_request($1)',
  resolve: 'select * from public.resolve_leave_request($1, $2, $3)',
  expire: 'select * from public.expire_leave_requests()',
  remind: 'select * from public.leave_requests_due_reminder()',
  autoUnformed: 'select * from public.auto_cancel_unformed_slots()',
  autoGroup: 'select * from public.auto_cancel_group_slot($1)',
  formation: 'select * from public.slot_formation_info($1)',
} as const

/**
 * 規則檢查用的資料（在 seedBookingBasics 之上再加）：
 *   admin：平台管理員；staff2／mStaff2：第二位助教；removed／mRemoved：已移除的助教；
 *   tenant2／owner2／mOwner2／t2sv1：另一個教練團隊（Owner 與一對一服務）；
 *   學員 E～H：各有一對一、團班 10 堂（p_E_sv1…），與 A～D 相同。
 */
export async function seedP2Rules(db: PGlite): Promise<Record<string, string>> {
  const id = await seedBookingBasics(db)
  id.admin = await createPlatformAdmin(db)
  id.staff2 = await createUser(db, 'staff2@example.test')
  id.mStaff2 = await createMember(db, id.tenant!, id.staff2, 'staff', 'active', id.mOwner)
  id.removed = await createUser(db, 'removed@example.test')
  id.mRemoved = await createMember(db, id.tenant!, id.removed, 'staff', 'removed', id.mOwner)
  id.owner2 = await createUser(db, 'owner2@example.test')
  id.tenant2 = (
    await db.query<Row>(
      `insert into public.tenants (slug, name) values ('t2', '另一位教練') returning id`,
    )
  ).rows[0].id
  id.mOwner2 = await createMember(db, id.tenant2!, id.owner2, 'owner')
  id.t2sv1 = await createService(db, id.tenant2!, {
    name: '另一位教練的一對一',
    maxCapacity: 1,
    minAttendance: 1,
    cancelDeadlineHours: 24,
  })
  for (const c of ['E', 'F', 'G', 'H']) {
    id[c] = await createCustomer(db, `學員${c}`)
    for (const sv of ['sv1', 'sv2']) {
      id[`p_${c}_${sv}`] = await createPurchase(db, {
        tenantId: id.tenant!,
        customerId: id[c]!,
        serviceId: id[sv]!,
      })
    }
  }
  return id
}

export type P2Ctx = Awaited<ReturnType<typeof bootP2>>

/**
 * 開一個資料庫（全部 migration；skip 的檔不跑）、造 seedP2Rules 的資料，回傳規則檢查用的工具。
 * 時段時間由分配器給，同一位成員的時段不會重疊（時段表有「同一成員時間不可重疊」的限制）。
 */
export async function bootP2(
  opts: { skip?: readonly string[]; knownIssues?: Record<string, string> } = {},
) {
  const { db } = await bootDatabase({ skip: opts.skip ?? [] })
  const id = await seedP2Rules(db)
  const rec = new Recorder(opts.knownIssues ?? {})
  const q = async (sql: string, p: unknown[] = []): Promise<Row[]> =>
    (await db.query<Row>(sql, p)).rows
  const U = (name: string): Who => user(id[name]!)
  const D = 24 * 60
  const n = { far: 0, soon: 0, past: 0, checkin: 0 }

  /** 指定分鐘數的時段（呼叫端自己確保不重疊） */
  const slotAt = (member: string, sv: string, offMin: number, dur = 30) =>
    createSlot(db, id.tenant!, id[member]!, id[sv]!, offMin, dur)
  /** 3 天後起、每次往後 1 小時：還沒到取消期限（24 小時） */
  const far = (member: string, sv: string) => slotAt(member, sv, 3 * D + n.far++ * 60)
  /** 2 小時後起、每次往後 35 分：已過取消期限（24 小時）、還沒開課 */
  const soon = (member: string, sv: string) => slotAt(member, sv, 120 + n.soon++ * 35)
  /** 已開課：1 小時前起、每次往前 35 分（只能直接造預約） */
  const past = (member: string, sv: string) => slotAt(member, sv, -(60 + n.past++ * 35))
  /** 5 分鐘後起、每次往後 6 分、長 5 分：已進入簽到時間（開課前 30 分鐘起） */
  const checkinSlot = (member: string, sv: string) => slotAt(member, sv, 5 + n.checkin++ * 6, 5)

  // ---- 檢查（記到 rec）
  const rowsOf = (r: { ok: boolean; rows?: Row[] }) => (r.ok ? (r.rows ?? []) : [])
  const ok = async (fn: string, label: string, who: Who, sql: string, params: unknown[]) =>
    rowsOf(await rec.check(db, fn, label, who, sql, params, 'ok'))
  const err = async (
    fn: string,
    label: string,
    who: Who,
    sql: string,
    params: unknown[],
    code: string,
  ) => {
    await rec.check(db, fn, label, who, sql, params, code)
  }
  const at = async (
    fn: string,
    label: string,
    who: Who,
    setup: readonly SetupSql[],
    sql: string,
    params: unknown[],
    expected: string,
  ) => rowsOf(await rec.checkAt(db, fn, label, who, setup, sql, params, expected))
  const eq = (label: string, actual: unknown, expected: unknown) => rec.eq(label, actual, expected)

  /** 學員用堂數預約（記一條檢查），回傳預約 id */
  const book = async (cust: string, slot: string, label = '預約'): Promise<string> =>
    (await ok('book_with_purchase', `學員${cust} ${label}`, U(cust), FN.book, [slot, id[cust]]))[0]
      ?.booking_id

  /**
   * 以管理者身分直接造一筆預約（用在函式做不到的前置：已開課的時段、待確認）。
   * 待確認／已確認會照函式的做法扣 1 堂並寫明細，讓「已用堂數＝−明細加總」維持成立。
   */
  const insertBooking = async (
    status: 'pending' | 'confirmed' | 'completed' | 'no_show',
    slot: string,
    cust: string,
    sv: 'sv1' | 'sv2' = 'sv1',
  ): Promise<string> => {
    const purchase = id[`p_${cust}_${sv}`]
    const b = (
      await q(
        `insert into public.bookings (tenant_id, slot_id, customer_id, service_id, status, purchase_id)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [id.tenant, slot, id[cust], id[sv], status, purchase],
      )
    )[0].id
    await q(`update public.customer_purchases set classes_used = classes_used + 1 where id = $1`, [
      purchase,
    ])
    await q(
      `insert into public.class_ledger (purchase_id, booking_id, delta, reason_code) values ($1, $2, -1, 'booking')`,
      [purchase, b],
    )
    return b
  }

  // ---- 讀取
  const booking = async (bid: string) =>
    (
      await q(
        `select status, cancel_category, class_disposition, cancel_actor_role, leave_source, cancel_reason,
                cancelled_by, slot_id, purchase_id, rescheduled_from_booking_id
           from public.bookings where id = $1`,
        [bid],
      )
    )[0] ?? null
  const status = async (bid: string) => (await booking(bid))?.status ?? null
  const used = async (purchaseId: string): Promise<number | null> =>
    (await q(`select classes_used from public.customer_purchases where id = $1`, [purchaseId]))[0]
      ?.classes_used ?? null
  /** 某筆預約的堂數明細（delta、原因），依時間與 delta 排序 */
  const ledgerOf = async (bid: string) =>
    await q(
      `select delta, reason_code from public.class_ledger where booking_id = $1 order by created_at, delta`,
      [bid],
    )
  /** 某筆預約的歷程事件（依事件名稱排序，同一交易內的先後不比） */
  const eventsOf = async (bid: string): Promise<string[]> =>
    (
      await q(`select event from public.activity_log where booking_id = $1 order by event`, [bid])
    ).map((r) => r.event)
  const slotRow = async (sid: string) =>
    (
      await q(
        `select status, formed_at::text formed_at, public.slot_taken_count(id) taken, public.slot_active_count(id) active
           from public.availability_slots where id = $1`,
        [sid],
      )
    )[0] ?? null
  const leave = async (lid: string) =>
    (
      await q(
        `select status, handled_by, handled_by_system, handle_note, handled_at is not null handled
           from public.leave_requests where id = $1`,
        [lid],
      )
    )[0] ?? null
  /** 整個資料庫的指紋：預約、請假、購買、時段的狀態，以及歷程、明細、通知的筆數（比對「整筆不變」用） */
  const fingerprint = async (): Promise<string> =>
    JSON.stringify(
      (
        await q(`select json_build_object(
        'bookings', (select json_agg(json_build_object('id', id, 's', status, 'c', cancel_category, 'd', class_disposition) order by id) from public.bookings),
        'leaves', (select json_agg(json_build_object('id', id, 's', status) order by id) from public.leave_requests),
        'purchases', (select json_agg(json_build_object('id', id, 'u', classes_used) order by id) from public.customer_purchases),
        'slots', (select json_agg(json_build_object('id', id, 's', status, 'f', formed_at) order by id) from public.availability_slots),
        'log', (select count(*) from public.activity_log),
        'ledger', (select count(*) from public.class_ledger),
        'notes', (select count(*) from public.notification_log)) f`)
      )[0].f,
    )
  /** 「已用堂數＝−明細加總」不成立的購買（應為空） */
  const ledgerMismatches = async () =>
    await q(
      `select cp.id, cp.classes_used, coalesce(-sum(l.delta), 0)::int ledger
         from public.customer_purchases cp
         left join public.class_ledger l on l.purchase_id = cp.id
        group by cp.id, cp.classes_used
       having cp.classes_used <> coalesce(-sum(l.delta), 0)`,
    )

  return {
    db,
    id,
    rec,
    q,
    U,
    slotAt,
    far,
    soon,
    past,
    checkinSlot,
    ok,
    err,
    at,
    eq,
    book,
    insertBooking,
    booking,
    status,
    used,
    ledgerOf,
    eventsOf,
    slotRow,
    leave,
    fingerprint,
    ledgerMismatches,
  }
}
