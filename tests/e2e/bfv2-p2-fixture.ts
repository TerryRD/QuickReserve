// 預約流程改版 v2 第 2 階段（請假與改期）e2e 專用測試資料。
//
// ★ 已寫好、尚未執行。會寫正式資料庫（用最高權限金鑰建立／刪除 bfv2e2e-p2- 開頭的測試團隊與帳號）。
//   要等第 2 階段的 SQL 在正式庫執行並部署後、向司令登記 e2e 席位並經 terry 同意才能跑
//   （terry 2026-12-03 同意上線當天建、跑完清掉、殘留查 0）。
//
// 設計（每個案例要建什麼、怎麼清、對真實使用者的影響）：
//   docs/superpowers/plans/2026-12-02-bfv2-pr3-pkg6-prep.md 第 3 節；最終版清單見
//   docs/superpowers/plans/2026-12-03-bfv2-pr3-rule-entry-check.md。
//
// 做法：
//   - service role 直接寫：團隊、帳號、成員、服務、購買、時段，以及兩個時間條件——
//     「已過取消期限」改預約上存的 cancel_deadline_at、「到期日早於上課」改購買的 expires_at。
//     不改系統時間、不改平台設定。
//   - 預約一律以學員身分呼叫 book_with_purchase（名額、成班、歷程、明細才會一致）；
//     學員登入走 generateLink＋verifyOtp（共 2 次：學員 A、B），不走密碼登入。
//   - 請假申請、臨時取消、代改期、關閉時段一律從畫面操作，這裡不預先做。
//   - 所有時段排在 7～18 天後、每天一個（台灣時間 10:00 開始、60 分鐘），排程（自動取消、簽到提醒、請假逾時）掃不到。
//   - slug 與 email 前綴 bfv2e2e-p2-（仍以 bfv2e2e- 開頭，清理沿用 bfv2-fixture.ts 的 cleanupBfv2E2e()）。
//
// service role 的 client、建帳號、學員登入、預約都沿用 bfv2-fixture.ts 匯出的函式（不另寫一份）。
// 那個檔一載入就讀 .env.local、缺設定就丟錯；為了讓 `playwright test --list` 在沒有 .env.local 時也解析得過，
// 這裡用動態 import，第一次真的要連資料庫時才載入。

/** 這一組測試資料的 slug 與 email 前綴（以 bfv2e2e- 開頭，既有清理函式涵蓋得到） */
export const P2_E2E_PREFIX = 'bfv2e2e-p2-'

/** 每個案例一個服務，畫面上用服務名稱找對應的卡片（同第 1 階段的做法） */
export const P2_SVC = {
  /** 案例 1：團班（名額 4、開班 2、取消期限 24 小時） */
  groupFormation: 'E2E 成班團班',
  /** 案例 2：一對一（名額 1、開班 1） */
  soloConfirm: 'E2E 一對一直接成立',
  /** 案例 3：一對一，預約上存的取消期限改成過去；另有一個同服務的空時段當改期目標 */
  leaveReschedule: 'E2E 請假改期',
  /** 案例 4：一對一，預約上存的取消期限改成過去 */
  leaveReject: 'E2E 請假不同意',
  /** 案例 5：一對一，預約上存的取消期限改成過去（落在臨時取消的時間窗） */
  lateCancel: 'E2E 學員臨時取消',
  /** 案例 6：一對一，Owner 的時段與助教的時段各一筆，取消期限都改成過去 */
  staffScope: 'E2E 助教操作範圍',
  /** 案例 7：一對一，原時段一筆預約＋同服務的空時段當改期目標 */
  coachReschedule: 'E2E 教練代改期',
  /** 案例 8：團班（名額 4、開班 2），兩位學員各一筆（已成班） */
  closeSlot: 'E2E 關閉時段',
  /** 案例 9：一對一，學員的購買到期日早於上課時間 */
  expiry: 'E2E 堂數快到期',
} as const

export type P2CaseKey = keyof typeof P2_SVC

export type P2Role = 'owner' | 'staff' | 'customerA' | 'customerB'

type Account = { email: string; name: string; userId: string }
type MemberAccount = Account & { memberId: string }

/** 時段的定位資訊（公開頁用 service＋date 帶網址；行事曆用 week 帶網址、用 data-slot-id 找方塊） */
export type SlotRef = {
  slotId: string
  startAt: string
  /**
   * 開始時間的台灣日期 yyyy-MM-dd。公開頁的 date（/api/public/slots 以台灣日界查）與
   * 行事曆的 week（calendarRange 以台灣日期取那一週）都用它。
   */
  dateKey: string
}

export type Bfv2P2E2e = {
  ts: number
  tenantId: string
  tenantSlug: string
  tenantName: string
  owner: MemberAccount
  staff: MemberAccount
  /** 主要學員：案例 1～9 都有他的資料 */
  customerA: Account
  /** 第二位學員：案例 1（從畫面預約成班）、案例 8（同時段第二筆） */
  customerB: Account
  cases: {
    groupFormation: {
      serviceId: string
      slot: SlotRef
      bookingIdA: string
      purchaseIdA: string
      purchaseIdB: string
    }
    soloConfirm: { serviceId: string; slot: SlotRef; purchaseId: string }
    leaveReschedule: {
      serviceId: string
      slot: SlotRef
      bookingId: string
      target: SlotRef
      purchaseId: string
    }
    leaveReject: { serviceId: string; slot: SlotRef; bookingId: string }
    lateCancel: { serviceId: string; slot: SlotRef; bookingId: string; purchaseId: string }
    staffScope: {
      serviceId: string
      ownerSlot: SlotRef
      ownerSlotBookingId: string
      staffSlot: SlotRef
      staffSlotBookingId: string
    }
    coachReschedule: {
      serviceId: string
      slot: SlotRef
      bookingId: string
      target: SlotRef
      purchaseId: string
    }
    closeSlot: {
      serviceId: string
      slot: SlotRef
      bookingIdA: string
      bookingIdB: string
      purchaseIdA: string
      purchaseIdB: string
    }
    expiry: { serviceId: string; slot: SlotRef; purchaseId: string; purchaseExpiresAt: string }
  }
}

/** 直接讀資料庫的預約（驗證畫面操作真的寫進資料庫） */
export type P2BookingRow = {
  status: string
  slot_id: string
  cancel_category: string | null
  cancel_reason: string | null
  cancel_actor_role: string | null
  class_disposition: string | null
  rescheduled_from_booking_id: string | null
}

/** 直接讀資料庫的請假申請 */
export type P2LeaveRequestRow = {
  id: string
  status: string
  requested_slot_id: string | null
  handle_note: string | null
  handled_by_system: boolean
}

/** 清理後的殘留數（全部要是 0） */
export type P2Leftovers = { tenants: number; users: number; leaveRequests: number }

type Base = typeof import('./bfv2-fixture')
let basePromise: Promise<Base> | null = null
/** 第一次要連資料庫時才載入 bfv2-fixture.ts（它一載入就讀 .env.local） */
function base(): Promise<Base> {
  basePromise ??= import('./bfv2-fixture')
  return basePromise
}

const MIN = 60_000
const DAY = 24 * 60 * MIN
const HOUR = 60 * MIN

/** 台灣時間（UTC+8）的日期 yyyy-MM-dd */
function taipeiDateKey(ms: number): string {
  return new Date(ms + 8 * HOUR).toISOString().slice(0, 10)
}

/**
 * 距今 days 天的那一天、台灣時間 10:00 開始的時段時間。
 * 每個時段放在不同的日子，同一位教練的時段不會重疊（availability_slots 的不可重疊限制）。
 */
function slotTimes(days: number): { start: number; end: number; dateKey: string } {
  const dateKey = taipeiDateKey(Date.now() + days * DAY)
  // 台灣 10:00 ＝ UTC 02:00
  const start = Date.parse(`${dateKey}T02:00:00.000Z`)
  return { start, end: start + 60 * MIN, dateKey }
}

/** 先清掉前次中斷留下的 bfv2e2e- 資料，再建立全部資料；建到一半失敗要清掉再丟錯 */
export async function setupBfv2P2E2e(): Promise<Bfv2P2E2e> {
  const { cleanupBfv2E2e } = await base()
  await cleanupBfv2E2e()
  try {
    return await build()
  } catch (e) {
    await cleanupBfv2E2e()
    throw e
  }
}

async function build(): Promise<Bfv2P2E2e> {
  const { admin, check, createUser, signedInClient, bookWithPurchase } = await base()
  const ts = Date.now()
  const tenantSlug = `${P2_E2E_PREFIX}${ts}`
  const tenantName = `E2E 請假與改期 ${ts}`
  const tenant = check(
    await admin
      .from('tenants')
      .insert({ slug: tenantSlug, name: tenantName, status: 'active' })
      .select('id')
      .single(),
    'tenants p2',
  )

  const emailOf = (role: string) => `${P2_E2E_PREFIX}${role}-${ts}@example.com`
  const ownerName = 'E2E請假王教練'
  const staffName = 'E2E請假阿明助教'
  const nameA = 'E2E學員小安'
  const nameB = 'E2E學員小貝'

  const ownerUserId = await createUser(emailOf('owner'), ownerName)
  const staffUserId = await createUser(emailOf('staff'), staffName)
  const userIdA = await createUser(emailOf('student-a'), nameA)
  const userIdB = await createUser(emailOf('student-b'), nameB)

  const member = async (userId: string, role: 'owner' | 'staff', name: string) =>
    check(
      await admin
        .from('tenant_members')
        .insert({
          tenant_id: tenant.id,
          user_id: userId,
          role,
          status: 'active',
          display_name: name,
        })
        .select('id')
        .single(),
      `tenant_members ${role}`,
    ).id
  const ownerMemberId = await member(ownerUserId, 'owner', ownerName)
  const staffMemberId = await member(staffUserId, 'staff', staffName)
  for (const [id, name] of [
    [userIdA, nameA],
    [userIdB, nameB],
  ] as const) {
    const { error } = await admin.from('customers').insert({ id, display_name: name })
    if (error) throw new Error(`customers ${name}: ${error.message}`)
  }

  const service = async (key: P2CaseKey, group: boolean) =>
    check(
      await admin
        .from('services')
        .insert({
          tenant_id: tenant.id,
          name: P2_SVC[key],
          duration_minutes: 60,
          max_capacity: group ? 4 : 1,
          min_attendance: group ? 2 : 1,
          cancel_deadline_hours: 24,
        })
        .select('id')
        .single(),
      `services ${key}`,
    ).id

  const purchase = async (customerId: string, serviceId: string, expiresAt: number | null) =>
    check(
      await admin
        .from('customer_purchases')
        .insert({
          tenant_id: tenant.id,
          customer_id: customerId,
          service_id: serviceId,
          classes_total: 5,
          classes_used: 0,
          approval_status: 'confirmed',
          approved_at: new Date().toISOString(),
          payment_self_reported: 'claimed_paid',
          expires_at: expiresAt === null ? null : new Date(expiresAt).toISOString(),
        })
        .select('id')
        .single(),
      'customer_purchases',
    ).id

  const slot = async (serviceId: string, memberId: string, days: number): Promise<SlotRef> => {
    const t = slotTimes(days)
    const row = check(
      await admin
        .from('availability_slots')
        .insert({
          tenant_id: tenant.id,
          member_id: memberId,
          service_id: serviceId,
          start_at: new Date(t.start).toISOString(),
          end_at: new Date(t.end).toISOString(),
        })
        .select('id, start_at')
        .single(),
      `availability_slots +${days}d`,
    )
    return { slotId: row.id, startAt: row.start_at, dateKey: t.dateKey }
  }

  /** 把預約上存的取消期限改成「現在 − 1 小時」（已過取消期限、尚未開課） */
  const pastDeadline = async (bookingId: string) => {
    check(
      await admin
        .from('bookings')
        .update({ cancel_deadline_at: new Date(Date.now() - HOUR).toISOString() })
        .eq('id', bookingId)
        .select('id')
        .single(),
      'bookings 改成已過取消期限',
    )
  }

  // 學員以自己的身分預約（不走密碼登入）
  const clientA = await signedInClient(emailOf('student-a'))
  const clientB = await signedInClient(emailOf('student-b'))
  const bookA = async (slotId: string, what: string) =>
    (await bookWithPurchase(clientA, { slotId, customerId: userIdA }, what)).bookingId

  // 案例 1：團班，A 先預約（1/4，尚未成班）；B 從畫面預約
  const s1 = await service('groupFormation', true)
  const slot1 = await slot(s1, ownerMemberId, 8)
  const p1A = await purchase(userIdA, s1, null)
  const p1B = await purchase(userIdB, s1, null)
  const b1A = await bookWithPurchase(
    clientA,
    { slotId: slot1.slotId, customerId: userIdA },
    'groupFormation A',
  )
  if (b1A.slotFormed) throw new Error('案例 1：只有 1 人，不應成班')

  // 案例 2：一對一，沒有預約
  const s2 = await service('soloConfirm', false)
  const slot2 = await slot(s2, ownerMemberId, 7)
  const p2 = await purchase(userIdA, s2, null)

  // 案例 3：一對一，原時段已預約、已過取消期限；10 天後的空時段當改期目標
  const s3 = await service('leaveReschedule', false)
  const slot3 = await slot(s3, ownerMemberId, 9)
  const target3 = await slot(s3, ownerMemberId, 10)
  const p3 = await purchase(userIdA, s3, null)
  const b3 = await bookA(slot3.slotId, 'leaveReschedule')
  await pastDeadline(b3)

  // 案例 4：一對一，已預約、已過取消期限（同服務沒有別的時段 → 請假只能不附時段）
  const s4 = await service('leaveReject', false)
  const slot4 = await slot(s4, ownerMemberId, 11)
  await purchase(userIdA, s4, null)
  const b4 = await bookA(slot4.slotId, 'leaveReject')
  await pastDeadline(b4)

  // 案例 5：一對一，已預約、已過取消期限（臨時取消的時間窗）
  const s5 = await service('lateCancel', false)
  const slot5 = await slot(s5, ownerMemberId, 12)
  const p5 = await purchase(userIdA, s5, null)
  const b5 = await bookA(slot5.slotId, 'lateCancel')
  await pastDeadline(b5)

  // 案例 6：一對一，Owner 的時段與助教的時段各一筆，都已過取消期限（同一筆購買，5 堂用 2 堂）
  const s6 = await service('staffScope', false)
  const slot6Owner = await slot(s6, ownerMemberId, 13)
  const slot6Staff = await slot(s6, staffMemberId, 14)
  await purchase(userIdA, s6, null)
  const b6Owner = await bookA(slot6Owner.slotId, 'staffScope owner')
  const b6Staff = await bookA(slot6Staff.slotId, 'staffScope staff')
  await pastDeadline(b6Owner)
  await pastDeadline(b6Staff)

  // 案例 7：一對一，原時段已預約（還在取消期限內）；16 天後的空時段當改期目標
  const s7 = await service('coachReschedule', false)
  const slot7 = await slot(s7, ownerMemberId, 15)
  const target7 = await slot(s7, ownerMemberId, 16)
  const p7 = await purchase(userIdA, s7, null)
  const b7 = await bookA(slot7.slotId, 'coachReschedule')

  // 案例 8：團班，A、B 各一筆（2/4，第二筆讓它成班，不會被未成班自動取消挑到）
  const s8 = await service('closeSlot', true)
  const slot8 = await slot(s8, ownerMemberId, 17)
  const p8A = await purchase(userIdA, s8, null)
  const p8B = await purchase(userIdB, s8, null)
  const b8A = await bookA(slot8.slotId, 'closeSlot A')
  const b8B = await bookWithPurchase(
    clientB,
    { slotId: slot8.slotId, customerId: userIdB },
    'closeSlot B',
  )
  if (!b8B.slotFormed) throw new Error('案例 8：第 2 位預約後應成班')

  // 案例 9：一對一，唯一的購買到期日＝上課時間 − 1 天（還沒過期，但早於上課時間）
  const s9 = await service('expiry', false)
  const slot9 = await slot(s9, ownerMemberId, 18)
  const expiresAt9 = Date.parse(slot9.startAt) - DAY
  const p9 = await purchase(userIdA, s9, expiresAt9)

  return {
    ts,
    tenantId: tenant.id,
    tenantSlug,
    tenantName,
    owner: {
      email: emailOf('owner'),
      name: ownerName,
      userId: ownerUserId,
      memberId: ownerMemberId,
    },
    staff: {
      email: emailOf('staff'),
      name: staffName,
      userId: staffUserId,
      memberId: staffMemberId,
    },
    customerA: { email: emailOf('student-a'), name: nameA, userId: userIdA },
    customerB: { email: emailOf('student-b'), name: nameB, userId: userIdB },
    cases: {
      groupFormation: {
        serviceId: s1,
        slot: slot1,
        bookingIdA: b1A.bookingId,
        purchaseIdA: p1A,
        purchaseIdB: p1B,
      },
      soloConfirm: { serviceId: s2, slot: slot2, purchaseId: p2 },
      leaveReschedule: {
        serviceId: s3,
        slot: slot3,
        bookingId: b3,
        target: target3,
        purchaseId: p3,
      },
      leaveReject: { serviceId: s4, slot: slot4, bookingId: b4 },
      lateCancel: { serviceId: s5, slot: slot5, bookingId: b5, purchaseId: p5 },
      staffScope: {
        serviceId: s6,
        ownerSlot: slot6Owner,
        ownerSlotBookingId: b6Owner,
        staffSlot: slot6Staff,
        staffSlotBookingId: b6Staff,
      },
      coachReschedule: {
        serviceId: s7,
        slot: slot7,
        bookingId: b7,
        target: target7,
        purchaseId: p7,
      },
      closeSlot: {
        serviceId: s8,
        slot: slot8,
        bookingIdA: b8A,
        bookingIdB: b8B.bookingId,
        purchaseIdA: p8A,
        purchaseIdB: p8B,
      },
      expiry: {
        serviceId: s9,
        slot: slot9,
        purchaseId: p9,
        purchaseExpiresAt: new Date(expiresAt9).toISOString(),
      },
    },
  }
}

/**
 * 刪掉所有 bfv2e2e- 開頭的團隊（連帶刪掉時段、預約、購買、歷程、明細、請假申請）與帳號。
 * 直接沿用 bfv2-fixture.ts 的 cleanupBfv2E2e()（前綴 bfv2e2e-p2- 也以 bfv2e2e- 開頭）。
 */
export async function cleanupBfv2P2E2e(): Promise<void> {
  const { cleanupBfv2E2e } = await base()
  await cleanupBfv2E2e()
}

/**
 * 清理後的殘留數：bfv2e2e- 的團隊與帳號（沿用 countBfv2E2eLeftovers），
 * 以及這次建立的學員（customerIds）名下的請假申請——帳號刪掉後就無法用 email 對回，所以用這次記下的帳號 id 查。
 */
export async function countBfv2P2E2eLeftovers(
  customerIds: readonly string[],
): Promise<P2Leftovers> {
  const { admin, countBfv2E2eLeftovers } = await base()
  const { tenants, users } = await countBfv2E2eLeftovers()
  let leaveRequests = 0
  if (customerIds.length > 0) {
    const { count, error } = await admin
      .from('leave_requests')
      .select('id', { count: 'exact', head: true })
      .in('customer_id', [...customerIds])
    if (error || count === null)
      throw new Error(`查詢請假申請：${error?.message ?? '沒有回傳筆數'}`)
    leaveRequests = count
  }
  return { tenants, users, leaveRequests }
}

export async function readBookingP2(bookingId: string): Promise<P2BookingRow> {
  const { admin, check } = await base()
  return check(
    await admin
      .from('bookings')
      .select(
        'status, slot_id, cancel_category, cancel_reason, cancel_actor_role, class_disposition, rescheduled_from_booking_id',
      )
      .eq('id', bookingId)
      .single(),
    `bookings ${bookingId}`,
  )
}

/** 某學員在某時段未取消的預約（改期後找新預約用）；找不到或不只一筆都丟錯 */
export async function findActiveBookingP2(
  slotId: string,
  customerId: string,
): Promise<P2BookingRow & { id: string }> {
  const { admin, check } = await base()
  return check(
    await admin
      .from('bookings')
      .select(
        'id, status, slot_id, cancel_category, cancel_reason, cancel_actor_role, class_disposition, rescheduled_from_booking_id',
      )
      .eq('slot_id', slotId)
      .eq('customer_id', customerId)
      .neq('status', 'cancelled')
      .single(),
    `bookings 時段 ${slotId} 的有效預約`,
  )
}

/** 某筆預約的請假申請，舊的在前 */
export async function readLeaveRequestsP2(bookingId: string): Promise<P2LeaveRequestRow[]> {
  const { admin, check } = await base()
  return check(
    await admin
      .from('leave_requests')
      .select('id, status, requested_slot_id, handle_note, handled_by_system')
      .eq('booking_id', bookingId)
      .order('created_at', { ascending: true }),
    `leave_requests ${bookingId}`,
  )
}

/** 時段的狀態與成班時間 */
export async function readSlotP2(
  slotId: string,
): Promise<{ status: string; formed_at: string | null }> {
  const { admin, check } = await base()
  return check(
    await admin.from('availability_slots').select('status, formed_at').eq('id', slotId).single(),
    `availability_slots ${slotId}`,
  )
}

/** 某時段未取消的預約筆數 */
export async function countActiveBookingsP2(slotId: string): Promise<number> {
  const { countActiveBookings } = await base()
  return countActiveBookings(slotId)
}

/** 購買的已用堂數與明細加總（驗證「已用堂數＝−明細加總」） */
export async function purchaseUsageP2(
  purchaseId: string,
): Promise<{ classesUsed: number; ledgerSum: number }> {
  const { admin, check } = await base()
  const p = check(
    await admin.from('customer_purchases').select('classes_used').eq('id', purchaseId).single(),
    `customer_purchases ${purchaseId}`,
  )
  const ledger = check(
    await admin.from('class_ledger').select('delta').eq('purchase_id', purchaseId),
    `class_ledger ${purchaseId}`,
  )
  return { classesUsed: p.classes_used, ledgerSum: ledger.reduce((s, r) => s + r.delta, 0) }
}
