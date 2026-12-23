// 預約流程 v2 第 2 階段：預約相關通知的文案與發送（成班、改期、臨時取消、請假退回、補堂、關閉時段）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({ createSupabaseAdminClient: vi.fn() }))
vi.mock('@/lib/push', () => ({ pushToUser: vi.fn() }))

import {
  buildBookingCreatedNotice,
  buildCancelNotice,
  buildRescheduledNotice,
  buildSlotClosedOwnerNotice,
  buildSlotFormedNotice,
  calendarWeekUrl,
  makeupSentence,
  notifyBookingChange,
  notifyPurchaseDecision,
  notifyRescheduled,
  notifySlotClosed,
  notifySlotFormed,
  type CancelNoticeInput,
  type NoticeCopy,
} from '@/lib/notify-booking'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { pushToUser } from '@/lib/push'
import { FORBIDDEN_TERMS, REASON_PREVIEW_MAX } from '@/lib/booking-terms'

const TIME = '2026/12/03（四）19:00'
const NEW_TIME = '2026/12/05（六）10:00'
const LONG = '這'.repeat(REASON_PREVIEW_MAX + 10)
const PREVIEW = `${'這'.repeat(REASON_PREVIEW_MAX)}…`

/** 文案共通檢查：不含禁用詞、不寫「退還」、不露出代碼或欄位名 */
function expectCleanCopy(copy: NoticeCopy) {
  for (const text of [copy.title, copy.body]) {
    for (const term of FORBIDDEN_TERMS) expect(text).not.toContain(term)
    expect(text).not.toContain('退還')
    expect(text).not.toMatch(/[a-z]+_[a-z]+/) // 例如 late_cancel、cancel_reason
  }
}

/** 學員收到的不出現 Owner、助教、負責人 */
function expectCustomerFacing(copy: NoticeCopy) {
  expectCleanCopy(copy)
  for (const text of [copy.title, copy.body]) {
    expect(text).not.toContain('Owner')
    expect(text).not.toContain('助教')
    expect(text).not.toContain('負責人')
  }
}

describe('文案：預約成立（取代「新預約申請」）', () => {
  it('含學員、服務、時間，寫明已成立', () => {
    const n = buildBookingCreatedNotice({
      customerName: '陳小明',
      serviceName: '一對一基礎課',
      startAt: TIME,
    })
    expect(n).toEqual({
      title: '新預約',
      body: `陳小明 預約了 一對一基礎課（${TIME}），已成立`,
    })
    expect(n.title).not.toContain('申請')
    expectCleanCopy(n)
  })

  it('沒有名稱時寫「學員」「課程」', () => {
    const n = buildBookingCreatedNotice({ customerName: null, serviceName: null, startAt: TIME })
    expect(n.body).toBe(`學員 預約了 課程（${TIME}），已成立`)
  })
})

describe('文案：成班', () => {
  const n = buildSlotFormedNotice({
    tenantName: '羽球王教練',
    serviceName: '團體班',
    startAt: TIME,
    activeCount: 3,
  })

  it('學員版：含教練名稱、服務、時間，確定開課', () => {
    expect(n.toCustomer).toEqual({
      title: '已成班，確定開課',
      body: `羽球王教練 的 團體班（${TIME}）已達開班人數，確定開課。`,
    })
    expectCustomerFacing(n.toCustomer)
  })

  it('教練版：含服務、時間與目前人數', () => {
    expect(n.toCoach.body).toBe(`團體班（${TIME}）已達開班人數（目前 3 人），確定開課。`)
    expectCleanCopy(n.toCoach)
  })

  it('沒有租戶名稱時學員看到「教練」', () => {
    const m = buildSlotFormedNotice({
      tenantName: null,
      serviceName: '團體班',
      startAt: TIME,
      activeCount: 2,
    })
    expect(m.toCustomer.body.startsWith('教練 的 團體班')).toBe(true)
  })
})

describe('文案：改期', () => {
  const base = {
    tenantName: '羽球王教練',
    customerName: '陳小明',
    serviceName: '一對一基礎課',
    oldStartAt: TIME,
    newStartAt: NEW_TIME,
    reason: '教練臨時要出賽',
  }

  it('教練代改期 → 學員：含新舊時間與原因，稱「教練」名稱', () => {
    const n = buildRescheduledNotice({ ...base, by: 'tenant' })
    expect(n).toEqual({
      title: '教練幫您改期了',
      body: `羽球王教練 幫您把 一對一基礎課 從 ${TIME} 改到 ${NEW_TIME}。原因：教練臨時要出賽。`,
    })
    expectCustomerFacing(n)
  })

  it('學員自己改期 → 教練：含學員、新舊時間；沒填原因時不出現「原因：」', () => {
    const n = buildRescheduledNotice({ ...base, by: 'customer', reason: null })
    expect(n).toEqual({
      title: '預約已改期',
      body: `陳小明 把 一對一基礎課 從 ${TIME} 改到 ${NEW_TIME}。`,
    })
    expectCleanCopy(n)
  })

  it('原因過長時截斷', () => {
    const n = buildRescheduledNotice({ ...base, by: 'tenant', reason: LONG })
    expect(n.body).toContain(`原因：${PREVIEW}。`)
    expect(n.body).not.toContain(LONG)
  })
})

describe('文案：取消通知補上第 2 階段的類別', () => {
  const base: CancelNoticeInput = {
    tenantName: '羽球王教練',
    customerName: '陳小明',
    serviceName: '一對一基礎課',
    startAt: TIME,
    category: 'late_cancel',
    reason: '學員當天才說不能來',
    disposition: 'forfeited',
    actorRole: 'owner',
  }

  it('學員臨時取消（教練代登）→ 學員：不退回、原因、請聯絡教練；不通知教練與 Owner', () => {
    const n = buildCancelNotice(base)
    expect(n.toCustomer).toEqual({
      title: '預約已取消（不退回）',
      body: `羽球王教練 登記您臨時取消 ${TIME} 的課，這 1 堂不退回。原因：學員當天才說不能來。如有疑問請聯絡教練。`,
    })
    expect(n.toCoach).toBeUndefined()
    expect(n.toOwners).toBeUndefined()
    expectCustomerFacing(n.toCustomer!)
  })

  it('學員臨時取消：原因過長截斷；沒有租戶名稱寫「教練」', () => {
    const n = buildCancelNotice({ ...base, reason: LONG, tenantName: null })
    expect(n.toCustomer?.body).toContain(`原因：${PREVIEW}。`)
    expect(n.toCustomer?.body.startsWith('教練 登記您臨時取消')).toBe(true)
  })

  it('請假同意退回 → 這裡不發（由請假的通知發，內文帶處理說明）；助教處理也不另通知 Owner', () => {
    for (const actorRole of ['owner', 'staff']) {
      expect(
        buildCancelNotice({ ...base, category: 'leave', disposition: 'refunded', actorRole }),
      ).toEqual({})
    }
  })

  it('教練取消、原購買已過期改發補堂 → 學員的通知寫補堂與到期日，不寫「已退回 1 堂」', () => {
    const n = buildCancelNotice({
      ...base,
      category: 'coach_cancelled',
      disposition: 'refunded',
      reason: '場地整修',
      refund: { kind: 'makeup', expiresAt: '2027-01-01T15:30:00Z' }, // 台灣 2027/01/01 23:30
    })
    expect(n.toCustomer?.body).toBe(
      `羽球王教練 取消了您的預約（${TIME}）。原因：場地整修。原本的堂數已過期，改發補堂 1 堂，請在 2027/01/01 前使用。`,
    )
    expectCustomerFacing(n.toCustomer!)
  })

  it('補堂到期日以台灣日期顯示（UTC 晚上算台灣隔天）', () => {
    expect(makeupSentence('2026-12-31T16:30:00Z')).toBe(
      '原本的堂數已過期，改發補堂 1 堂，請在 2027/01/01 前使用。',
    )
  })

  it('補堂查不到結果 → 不寫堂數結果（不冒充「已退回 1 堂」）', () => {
    const n = buildCancelNotice({
      ...base,
      category: 'coach_cancelled',
      disposition: 'refunded',
      reason: '場地整修',
      refund: { kind: 'unknown' },
    })
    expect(n.toCustomer?.body).toBe(`羽球王教練 取消了您的預約（${TIME}）。原因：場地整修。`)
  })
})

describe('文案：助教關閉時段（給 Owner 一則）', () => {
  it('含服務、時間、取消筆數與原因', () => {
    const n = buildSlotClosedOwnerNotice({
      serviceName: '團體班',
      startAt: TIME,
      cancelledCount: 2,
      reason: '教練生病',
    })
    expect(n).toEqual({
      title: '助教關閉了時段',
      body: `團體班（${TIME}）已關閉，取消了 2 筆預約。原因：教練生病。`,
    })
    expectCleanCopy(n)
  })

  it('原因過長截斷', () => {
    const n = buildSlotClosedOwnerNotice({
      serviceName: '團體班',
      startAt: TIME,
      cancelledCount: 1,
      reason: LONG,
    })
    expect(n.body).toContain(`原因：${PREVIEW}。`)
  })
})

describe('calendarWeekUrl', () => {
  it('連到時段所在的那一週（台灣日期）', () => {
    expect(calendarWeekUrl('2026-12-02T16:30:00Z')).toBe('/calendar?week=2026-12-03')
    expect(calendarWeekUrl(null)).toBe('/calendar')
  })
})

// ---------------------------------------------------------------------------
// 發送函式
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>

/** 假的後端連線：依 eq 條件過濾指定表的資料；failing 的表查詢回錯誤 */
function fakeAdmin(tables: Record<string, Row[]>, failing: string[] = []) {
  return {
    from(table: string) {
      const filters: [string, unknown][] = []
      const result = () => {
        if (failing.includes(table)) return { data: null, error: { message: 'boom' } }
        const rows = (tables[table] ?? []).filter((r) => filters.every(([c, v]) => r[c] === v))
        return { data: rows, error: null }
      }
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (col: string, val: unknown) => {
          filters.push([col, val])
          return builder
        },
        maybeSingle: () => {
          const r = result()
          return Promise.resolve({ data: r.data?.[0] ?? null, error: r.error })
        },
        then: (resolve: (v: unknown) => unknown) => Promise.resolve(result()).then(resolve),
      }
      return builder
    },
  }
}

const SLOT_START = '2026-12-03T11:00:00Z' // 台灣 2026/12/03（四）19:00
const NEW_SLOT_START = '2026-12-05T02:00:00Z' // 台灣 2026/12/05（六）10:00

const push = vi.mocked(pushToUser)
const adminFactory = vi.mocked(createSupabaseAdminClient)

function useAdmin(tables: Record<string, Row[]>, failing: string[] = []) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  adminFactory.mockReturnValue(fakeAdmin(tables, failing) as any)
}

const recipients = () => push.mock.calls.map(([, d]) => d.userId)

beforeEach(() => {
  push.mockReset()
  push.mockResolvedValue({ sent: 0, failed: 0, removed: 0 })
  adminFactory.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('notifySlotFormed', () => {
  const slot = {
    id: 's-1',
    start_at: SLOT_START,
    formed_at: '2026-12-01T10:00:00Z',
    services: { name: '團體班' },
    tenants: { name: '羽球王教練' },
    tenant_members: { user_id: 'u-coach' },
  }
  const bookings = [
    { id: 'b-1', slot_id: 's-1', status: 'confirmed', customer_id: 'u-a' },
    { id: 'b-2', slot_id: 's-1', status: 'confirmed', customer_id: 'u-b' },
    { id: 'b-3', slot_id: 's-1', status: 'cancelled', customer_id: 'u-c' },
    { id: 'b-4', slot_id: 's-other', status: 'confirmed', customer_id: 'u-d' },
  ]

  it('通知這堂課所有已確認的學員與該時段教練；學員連到自己的預約明細', async () => {
    useAdmin({ availability_slots: [slot], bookings })
    await notifySlotFormed('s-1')

    expect(recipients()).toEqual(['u-a', 'u-b', 'u-coach'])
    expect(push.mock.calls[0]![1]).toMatchObject({
      type: 'booking_confirmed',
      payload: {
        title: '已成班，確定開課',
        body: `羽球王教練 的 團體班（${TIME}）已達開班人數，確定開課。`,
        url: '/my-bookings/b-1',
      },
      relatedId: 'b-1',
    })
    expect(push.mock.calls[2]![1]).toMatchObject({
      type: 'booking_confirmed',
      payload: {
        body: `團體班（${TIME}）已達開班人數（目前 2 人），確定開課。`,
        url: '/calendar?week=2026-12-03',
      },
      relatedId: 's-1',
    })
  })

  it('時段還沒有成班時間 → 不發', async () => {
    useAdmin({ availability_slots: [{ ...slot, formed_at: null }], bookings })
    await notifySlotFormed('s-1')
    expect(push).not.toHaveBeenCalled()
  })

  it('讀時段失敗、讀學員名單失敗 → 不發、不往外丟', async () => {
    useAdmin({ bookings }, ['availability_slots'])
    await expect(notifySlotFormed('s-1')).resolves.toBeUndefined()
    useAdmin({ availability_slots: [slot] }, ['bookings'])
    await expect(notifySlotFormed('s-1')).resolves.toBeUndefined()
    expect(push).not.toHaveBeenCalled()
  })

  it('時段沒有綁定帳號的教練 → 只通知學員', async () => {
    useAdmin({ availability_slots: [{ ...slot, tenant_members: null }], bookings })
    await notifySlotFormed('s-1')
    expect(recipients()).toEqual(['u-a', 'u-b'])
  })

  it('推播丟錯 → 不往外丟', async () => {
    useAdmin({ availability_slots: [slot], bookings })
    push.mockRejectedValue(new Error('push down'))
    await expect(notifySlotFormed('s-1')).resolves.toBeUndefined()
  })
})

describe('notifyRescheduled', () => {
  const oldBooking = {
    id: 'b-old',
    cancel_reason: '教練臨時要出賽',
    availability_slots: { start_at: SLOT_START, tenant_members: { user_id: 'u-coach-a' } },
  }
  const newBooking = {
    id: 'b-new',
    customer_id: 'u-student',
    rescheduled_from_booking_id: 'b-old',
    customers: { display_name: '陳小明' },
    services: { name: '一對一基礎課' },
    availability_slots: { start_at: NEW_SLOT_START, tenant_members: { user_id: 'u-coach-b' } },
    tenants: { name: '羽球王教練' },
  }

  // 2026-12-02 起：教練代改期到別的教練的時段時，也通知新時段的教練。
  // 這題的操作人（舊預約的 cancelled_by）就是新時段的教練，所以仍然只通知學員。
  it('教練代改期（操作人就是新時段的教練）→ 只通知學員，含新舊時間與原因，連到新預約', async () => {
    useAdmin({ bookings: [{ ...oldBooking, cancelled_by: 'u-coach-b' }, newBooking] })
    await notifyRescheduled('b-new', 'tenant')

    expect(recipients()).toEqual(['u-student'])
    expect(push.mock.calls[0]![1]).toEqual({
      userId: 'u-student',
      type: 'booking_rescheduled',
      payload: {
        title: '教練幫您改期了',
        body: `羽球王教練 幫您把 一對一基礎課 從 ${TIME} 改到 ${NEW_TIME}。原因：教練臨時要出賽。`,
        url: '/my-bookings/b-new',
        tag: 'booking-b-new',
      },
      relatedId: 'b-new',
    })
  })

  it('學員自己改期 → 通知原時段與新時段的教練，連到教練端新預約明細', async () => {
    useAdmin({ bookings: [{ ...oldBooking, cancel_reason: null }, newBooking] })
    await notifyRescheduled('b-new', 'customer')

    expect(recipients()).toEqual(['u-coach-a', 'u-coach-b'])
    for (const [, d] of push.mock.calls) {
      expect(d.type).toBe('booking_rescheduled')
      expect(d.payload.url).toBe('/bookings/b-new')
      expect(d.payload.body).toBe(`陳小明 把 一對一基礎課 從 ${TIME} 改到 ${NEW_TIME}。`)
    }
  })

  it('原時段與新時段是同一位教練 → 只發一次', async () => {
    useAdmin({
      bookings: [
        oldBooking,
        {
          ...newBooking,
          availability_slots: {
            start_at: NEW_SLOT_START,
            tenant_members: { user_id: 'u-coach-a' },
          },
        },
      ],
    })
    await notifyRescheduled('b-new', 'customer')
    expect(recipients()).toEqual(['u-coach-a'])
  })

  it('新預約沒有記錄從哪一筆改來、或讀不到 → 不發、不往外丟', async () => {
    useAdmin({ bookings: [{ ...newBooking, rescheduled_from_booking_id: null }] })
    await expect(notifyRescheduled('b-new', 'tenant')).resolves.toBeUndefined()
    useAdmin({}, ['bookings'])
    await expect(notifyRescheduled('b-new', 'tenant')).resolves.toBeUndefined()
    expect(push).not.toHaveBeenCalled()
  })
})

describe('notifyBookingChange（取消）：第 2 階段的情況', () => {
  const cancelled = {
    id: 'b-1',
    tenant_id: 't-1',
    customer_id: 'u-student',
    cancel_category: 'coach_cancelled',
    cancel_reason: '場地整修',
    class_disposition: 'refunded',
    cancel_actor_role: 'staff',
    customers: { display_name: '陳小明' },
    services: { name: '一對一基礎課' },
    availability_slots: { start_at: SLOT_START, tenant_members: { user_id: 'u-staff' } },
    tenants: { name: '羽球王教練', slug: 'badminton' },
  }
  const owners = [
    { tenant_id: 't-1', user_id: 'u-owner', role: 'owner', status: 'active' },
    { tenant_id: 't-1', user_id: 'u-staff', role: 'staff', status: 'active' },
  ]

  it('助教做教練取消 → 學員＋Owner', async () => {
    useAdmin({ bookings: [cancelled], tenant_members: owners })
    await notifyBookingChange('b-1', 'cancelled', 'u-staff')
    expect(recipients()).toEqual(['u-student', 'u-owner'])
    expect(push.mock.calls[1]![1].payload.title).toBe('助教取消了預約')
  })

  it('退回時改發了補堂 → 學員的通知加上補堂與到期日', async () => {
    useAdmin({
      bookings: [{ ...cancelled, cancel_actor_role: 'owner' }],
      customer_purchases: [
        { source_booking_id: 'b-1', origin: 'makeup', expires_at: '2027-01-01T04:00:00Z' },
      ],
    })
    await notifyBookingChange('b-1', 'cancelled', 'u-owner')
    const body = push.mock.calls[0]![1].payload.body
    expect(body).toContain('改發補堂 1 堂，請在 2027/01/01 前使用')
    expect(body).not.toContain('已退回 1 堂')
  })

  it('補堂查詢失敗 → 照發，但不寫「已退回 1 堂」', async () => {
    useAdmin({ bookings: [{ ...cancelled, cancel_actor_role: 'owner' }] }, ['customer_purchases'])
    await notifyBookingChange('b-1', 'cancelled', 'u-owner')
    expect(push).toHaveBeenCalledTimes(1)
    expect(push.mock.calls[0]![1].payload.body).not.toContain('退回')
  })

  it('學員臨時取消（教練代登）→ 學員收到「不退回」的通知，連到明細頁', async () => {
    useAdmin({
      bookings: [
        {
          ...cancelled,
          cancel_category: 'late_cancel',
          class_disposition: 'forfeited',
          cancel_actor_role: 'owner',
          cancel_reason: '當天才說不能來',
        },
      ],
    })
    await notifyBookingChange('b-1', 'cancelled', 'u-owner')
    expect(recipients()).toEqual(['u-student'])
    expect(push.mock.calls[0]![1]).toMatchObject({
      type: 'booking_cancelled',
      payload: { title: '預約已取消（不退回）', url: '/my-bookings/b-1' },
    })
  })

  it('請假同意退回 → 這裡不發（由請假通知發）', async () => {
    useAdmin({ bookings: [{ ...cancelled, cancel_category: 'leave' }], tenant_members: owners })
    await notifyBookingChange('b-1', 'cancelled', 'u-staff')
    expect(push).not.toHaveBeenCalled()
  })

  it('取消紀錄讀不到（沒有取消人身分）→ 不發', async () => {
    useAdmin({ bookings: [{ ...cancelled, cancel_actor_role: null }] })
    await notifyBookingChange('b-1', 'cancelled', 'u-staff')
    expect(push).not.toHaveBeenCalled()
  })

  it('Owner 名單讀取失敗 → 學員照發、Owner 不發、不往外丟', async () => {
    useAdmin({ bookings: [cancelled] }, ['tenant_members'])
    await expect(notifyBookingChange('b-1', 'cancelled', 'u-staff')).resolves.toBeUndefined()
    expect(recipients()).toEqual(['u-student'])
  })

  it('新預約 → 教練收到「新預約」，連到教練端預約明細', async () => {
    useAdmin({ bookings: [cancelled] })
    await notifyBookingChange('b-1', 'created', 'u-student')
    expect(push.mock.calls[0]![1]).toMatchObject({
      userId: 'u-staff',
      type: 'booking_created',
      payload: { title: '新預約', url: '/bookings/b-1' },
    })
  })
})

describe('notifySlotClosed', () => {
  const booking = (id: string, customerId: string, actorRole = 'staff') => ({
    id,
    tenant_id: 't-1',
    customer_id: customerId,
    cancel_category: 'coach_cancelled',
    cancel_reason: '教練生病',
    class_disposition: 'refunded',
    cancel_actor_role: actorRole,
    customers: { display_name: `學員${id}` },
    services: { name: '團體班' },
    availability_slots: { start_at: SLOT_START, tenant_members: { user_id: 'u-staff' } },
    tenants: { name: '羽球王教練', slug: 'badminton' },
  })
  const owners = [{ tenant_id: 't-1', user_id: 'u-owner', role: 'owner', status: 'active' }]

  it('助教關閉時段 → 每位學員各一則教練取消通知，Owner 只收到一則關閉時段通知', async () => {
    useAdmin({ bookings: [booking('b-1', 'u-a'), booking('b-2', 'u-b')], tenant_members: owners })
    await notifySlotClosed('s-1', ['b-1', 'b-2'])

    expect(recipients()).toEqual(['u-a', 'u-b', 'u-owner'])
    expect(push.mock.calls[0]![1].payload.body).toBe(
      `羽球王教練 取消了您的預約（${TIME}）。原因：教練生病。已退回 1 堂。`,
    )
    expect(push.mock.calls[2]![1]).toMatchObject({
      type: 'booking_cancelled',
      payload: {
        title: '助教關閉了時段',
        body: `團體班（${TIME}）已關閉，取消了 2 筆預約。原因：教練生病。`,
        url: '/calendar?week=2026-12-03',
      },
      relatedId: 's-1',
    })
  })

  it('Owner 關閉時段 → 只通知學員', async () => {
    useAdmin({ bookings: [booking('b-1', 'u-a', 'owner')], tenant_members: owners })
    await notifySlotClosed('s-1', ['b-1'])
    expect(recipients()).toEqual(['u-a'])
  })

  it('沒有被取消的預約 → 什麼都不發、不連資料庫', async () => {
    await notifySlotClosed('s-1', [])
    expect(adminFactory).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  it('讀不到某一筆預約 → 略過那一筆，其他照發', async () => {
    useAdmin({ bookings: [booking('b-2', 'u-b')], tenant_members: owners })
    await notifySlotClosed('s-1', ['b-missing', 'b-2'])
    expect(recipients()).toEqual(['u-b', 'u-owner'])
    expect(push.mock.calls[1]![1].payload.body).toContain('取消了 1 筆預約')
  })
})

describe('notifyPurchaseDecision：通知連結', () => {
  const purchase = {
    id: 'p-1',
    customer_id: 'cust-user',
    classes_total: 10,
    rejected_reason: null,
    services: { name: '一對一基礎課' },
    service_packages: { name: '十堂方案' },
    tenants: { name: '羽球王教練', slug: 'badminton-king' },
  }

  /** 這一則通知的內容（推播與站內通知共用） */
  const onlyDispatch = () => {
    expect(push).toHaveBeenCalledTimes(1)
    return push.mock.calls.map(([, d]) => d)[0]!
  }

  it('核准：連到該教練的購課紀錄，不連「我的預約」（推播與站內通知共用這個網址）', async () => {
    useAdmin({ customer_purchases: [purchase] })
    await notifyPurchaseDecision('p-1', 'approved', 'owner-user')
    const d = onlyDispatch()
    expect(d.userId).toBe('cust-user')
    expect(d.type).toBe('package_approved')
    expect(d.payload.url).toBe('/badminton-king/purchases')
  })

  it('拒絕：同樣連到該教練的購課紀錄', async () => {
    useAdmin({ customer_purchases: [{ ...purchase, rejected_reason: '金額不符' }] })
    await notifyPurchaseDecision('p-1', 'rejected', 'owner-user')
    expect(onlyDispatch().payload.url).toBe('/badminton-king/purchases')
  })

  it('查不到教練網址代號時退回「我的預約」', async () => {
    useAdmin({ customer_purchases: [{ ...purchase, tenants: null }] })
    await notifyPurchaseDecision('p-1', 'approved', 'owner-user')
    expect(onlyDispatch().payload.url).toBe('/my-bookings')
  })
})
