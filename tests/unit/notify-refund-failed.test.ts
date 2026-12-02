// 堂數退回失敗（堂數資料對不上，系統沒有退回）時的取消／退回通知文字。
// 每一則通知各測三種情形：沒退到、正常退回、補堂；另測「查不到有沒有退到」時不會寫出「已退回」。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({ createSupabaseAdminClient: vi.fn() }))
vi.mock('@/lib/push', () => ({ pushToUser: vi.fn() }))

import {
  buildCancelNotice,
  buildGroupAutoCancelNotice,
  buildSlotClosedOwnerNotice,
  notifyBookingChange,
  notifyGroupAutoCancel,
  notifySlotClosed,
  type CancelNoticeInput,
  type NoticeCopy,
} from '@/lib/notify-booking'
import { buildLeaveResolvedNotice, notifyLeaveResolved } from '@/lib/notify-leave'
import { FORBIDDEN_TERMS, REFUND_FAILED_TEXT } from '@/lib/booking-terms'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { pushToUser } from '@/lib/push'

const TIME = '2026/12/03（四）19:00'
const SLOT_START = '2026-12-03T11:00:00Z' // 台灣 2026/12/03（四）19:00
const CUSTOMER_TEXT = '這堂課的堂數沒有退回，請聯絡教練。'
const TENANT_TEXT = '堂數資料對不上，系統沒有退回堂數，請聯絡平台客服協助處理。'
const MAKEUP = { kind: 'makeup' as const, expiresAt: '2027-01-01T04:00:00Z' }

/** 沒退到時不可出現的說法：已退回、像是逾期或教練決定不退 */
function expectNotRefundedWording(text: string) {
  expect(text).not.toContain('已退回')
  expect(text).not.toContain('已過取消期限')
  expect(text).not.toContain('不退回')
}

function expectClean(copy: NoticeCopy | undefined) {
  expect(copy).toBeDefined()
  for (const text of [copy!.title, copy!.body]) {
    for (const term of FORBIDDEN_TERMS) expect(text).not.toContain(term)
    expect(text).not.toContain('退還')
    expect(text).not.toMatch(/[a-z]+_[a-z]+/)
  }
}

it('用語表：學員端與教練端的說法', () => {
  expect(REFUND_FAILED_TEXT).toEqual({ customer: CUSTOMER_TEXT, tenant: TENANT_TEXT })
})

// ---------------------------------------------------------------------------
// 文案（純函式）
// ---------------------------------------------------------------------------

describe('取消通知 buildCancelNotice', () => {
  const base: CancelNoticeInput = {
    tenantName: '羽球王教練',
    customerName: '陳小明',
    serviceName: '一對一基礎課',
    startAt: TIME,
    category: 'customer',
    reason: '工作',
    disposition: 'refunded',
    actorRole: 'customer',
  }

  describe('學員取消 → 給教練', () => {
    it('沒退到：要看得出得人工處理，不寫「已過取消期限」', () => {
      const n = buildCancelNotice({ ...base, disposition: 'forfeited', refundFailure: 'failed' })
      expect(n.toCoach?.body).toBe(`陳小明 取消了預約（${TIME}）。原因：工作。${TENANT_TEXT}`)
      expectNotRefundedWording(n.toCoach!.body)
      expectClean(n.toCoach)
    })
    it('查不到有沒有退到：不寫堂數結果', () => {
      const n = buildCancelNotice({ ...base, disposition: 'forfeited', refundFailure: 'unknown' })
      expect(n.toCoach?.body).toBe(`陳小明 取消了預約（${TIME}）。原因：工作。`)
    })
    it('不退回但不是退回失敗（舊資料的逾期取消）：照原本說法', () => {
      const n = buildCancelNotice({ ...base, disposition: 'forfeited', refundFailure: 'ok' })
      expect(n.toCoach?.body).toContain('已過取消期限，不退回。')
    })
    it('正常退回、補堂：照原本說法（已退回 1 堂）', () => {
      expect(buildCancelNotice(base).toCoach?.body).toContain('已退回 1 堂。')
      expect(buildCancelNotice({ ...base, refund: MAKEUP }).toCoach?.body).toContain(
        '已退回 1 堂。',
      )
    })
  })

  describe('教練取消 → 給學員（助教取消另給 Owner）', () => {
    const coach: CancelNoticeInput = {
      ...base,
      category: 'coach_cancelled',
      reason: '場地整修',
      actorRole: 'staff',
    }
    it('沒退到：學員收到「堂數沒有退回，請聯絡教練」；Owner 收到要人工處理', () => {
      const n = buildCancelNotice({ ...coach, disposition: 'forfeited', refundFailure: 'failed' })
      expect(n.toCustomer?.body).toBe(
        `羽球王教練 取消了您的預約（${TIME}）。原因：場地整修。${CUSTOMER_TEXT}`,
      )
      expectNotRefundedWording(n.toCustomer!.body)
      expect(n.toCustomer!.body).not.toContain('平台')
      expect(n.toOwners?.body).toBe(
        `陳小明 的 一對一基礎課（${TIME}）。原因：場地整修。${TENANT_TEXT}`,
      )
      expectClean(n.toCustomer)
      expectClean(n.toOwners)
    })
    it('教練拒絕待確認的預約、沒退到：同樣說法', () => {
      const n = buildCancelNotice({
        ...coach,
        category: 'coach_rejected',
        actorRole: 'owner',
        disposition: 'forfeited',
        refundFailure: 'failed',
      })
      expect(n.toCustomer?.body).toBe(
        `羽球王教練 未接受您的預約（${TIME}）。原因：場地整修。${CUSTOMER_TEXT}`,
      )
    })
    it('查不到有沒有退到：學員的通知不寫堂數結果；Owner 的通知照原本', () => {
      const n = buildCancelNotice({ ...coach, disposition: 'forfeited', refundFailure: 'unknown' })
      expect(n.toCustomer?.body).toBe(`羽球王教練 取消了您的預約（${TIME}）。原因：場地整修。`)
      expect(n.toOwners?.body).toBe(`陳小明 的 一對一基礎課（${TIME}）。原因：場地整修。`)
    })
    it('正常退回：已退回 1 堂；Owner 的通知照原本', () => {
      const n = buildCancelNotice(coach)
      expect(n.toCustomer?.body).toBe(
        `羽球王教練 取消了您的預約（${TIME}）。原因：場地整修。已退回 1 堂。`,
      )
      expect(n.toOwners?.body).toBe(`陳小明 的 一對一基礎課（${TIME}）。原因：場地整修。`)
    })
    it('補堂：寫補堂與到期日', () => {
      expect(buildCancelNotice({ ...coach, refund: MAKEUP }).toCustomer?.body).toContain(
        '原本的堂數已過期，改發補堂 1 堂，請在 2027/01/01 前使用。',
      )
    })
  })

  it('學員臨時取消（教練代登）不受影響：仍是「不退回」', () => {
    const n = buildCancelNotice({
      ...base,
      category: 'late_cancel',
      disposition: 'forfeited',
      actorRole: 'owner',
      refundFailure: 'failed',
    })
    expect(n.toCustomer?.title).toBe('預約已取消（不退回）')
  })
})

describe('助教關閉時段 → 給 Owner 的一則', () => {
  const base = { serviceName: '團體班', startAt: TIME, cancelledCount: 3, reason: '教練生病' }
  it('有退回失敗：寫出筆數與要人工處理', () => {
    const n = buildSlotClosedOwnerNotice({ ...base, refundFailedCount: 1 })
    expect(n.body).toBe(
      `團體班（${TIME}）已關閉，取消了 3 筆預約。原因：教練生病。其中 1 筆${TENANT_TEXT}`,
    )
    expectClean(n)
  })
  it('沒有退回失敗（正常退回、補堂）：照原本', () => {
    for (const n of [
      buildSlotClosedOwnerNotice(base),
      buildSlotClosedOwnerNotice({ ...base, refundFailedCount: 0 }),
    ]) {
      expect(n.body).toBe(`團體班（${TIME}）已關閉，取消了 3 筆預約。原因：教練生病。`)
    }
  })
})

describe('人數不足自動取消 buildGroupAutoCancelNotice', () => {
  const base = { serviceName: '團體班', startAt: TIME }
  it('沒退到：學員收到「堂數沒有退回，請聯絡教練」；教練收到要人工處理', () => {
    const n = buildGroupAutoCancelNotice({ ...base, refundFailure: 'failed' })
    expect(n.toCustomer.body).toBe(`團體班 (${TIME}) 因人數不足取消，${CUSTOMER_TEXT}`)
    expect(n.toCoach.body).toBe(
      `團體班 (${TIME}) 因人數不足，系統已自動取消。有學員的${TENANT_TEXT}`,
    )
    expectNotRefundedWording(n.toCustomer.body)
    expect(n.toCoach.body).not.toContain('退回給學員')
    expectClean(n.toCustomer)
    expectClean(n.toCoach)
  })
  it('查不到有沒有退到：不提堂數', () => {
    const n = buildGroupAutoCancelNotice({ ...base, refundFailure: 'unknown' })
    expect(n.toCustomer.body).toBe(`團體班 (${TIME}) 因人數不足取消。`)
    expect(n.toCoach.body).toBe(`團體班 (${TIME}) 因人數不足，系統已自動取消。`)
  })
  it('正常退回（補堂也一樣，這則原本就不分）：照原本', () => {
    for (const refundFailure of ['ok', undefined] as const) {
      const n = buildGroupAutoCancelNotice({ ...base, refundFailure })
      expect(n.toCustomer).toEqual({
        title: '課程取消',
        body: `團體班 (${TIME}) 因人數不足取消，已退回 1 堂。`,
      })
      expect(n.toCoach).toEqual({
        title: '團班取消',
        body: `團體班 (${TIME}) 因人數不足，系統已自動取消，並把堂數退回給學員。`,
      })
    }
  })
})

describe('同意請假退回 buildLeaveResolvedNotice', () => {
  const base = {
    tenantName: '羽球王教練',
    customerName: '陳小明',
    serviceName: '一對一基礎課',
    startAt: TIME,
    reason: '家裡有事',
    requestedStartAt: null,
    status: 'approved_refund',
    handleNote: '好的',
  }
  it('沒退到：不寫已退回，請學員聯絡教練', () => {
    const n = buildLeaveResolvedNotice({ ...base, refundFailure: 'failed' })
    expect(n?.body).toBe(
      `羽球王教練 同意了您的請假申請，${TIME} 的 一對一基礎課 已取消。${CUSTOMER_TEXT}處理說明：好的。`,
    )
    expectNotRefundedWording(n!.body)
    expectClean(n!)
  })
  it('查不到有沒有退到（或記不退回卻沒有失敗紀錄）：不寫堂數結果', () => {
    for (const refundFailure of ['unknown', 'ok'] as const) {
      const n = buildLeaveResolvedNotice({ ...base, refundFailure })
      expect(n?.body).toBe(
        `羽球王教練 同意了您的請假申請，${TIME} 的 一對一基礎課 已取消。處理說明：好的。`,
      )
    }
  })
  it('正常退回：已退回 1 堂；補堂：補堂與到期日', () => {
    expect(buildLeaveResolvedNotice(base)?.body).toContain('已取消。已退回 1 堂。')
    expect(buildLeaveResolvedNotice({ ...base, refund: MAKEUP })?.body).toContain(
      '改發補堂 1 堂，請在 2027/01/01 前使用。',
    )
  })
})

// ---------------------------------------------------------------------------
// 發送函式：怎麼判斷「沒退到」
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>

/** 假的後端連線：依 eq 條件過濾指定表的資料；failing 的表查詢回錯誤；記下每張表被查了幾次 */
function fakeAdmin(tables: Record<string, Row[]>, failing: string[] = []) {
  const queried: string[] = []
  return {
    queried,
    from(table: string) {
      queried.push(table)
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

const push = vi.mocked(pushToUser)
const adminFactory = vi.mocked(createSupabaseAdminClient)

function useAdmin(tables: Record<string, Row[]>, failing: string[] = []) {
  const admin = fakeAdmin(tables, failing)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  adminFactory.mockReturnValue(admin as any)
  return admin
}

const bodies = () => push.mock.calls.map(([, d]) => d.payload.body as string)
const failedLog = (bookingId: string) => ({
  booking_id: bookingId,
  customer_id: 'u-student',
  event: 'booking.refund_failed',
})

beforeEach(() => {
  push.mockReset()
  push.mockResolvedValue({ sent: 0, failed: 0, removed: 0 })
  adminFactory.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

const booking = (over: Row = {}): Row => ({
  id: 'b-1',
  tenant_id: 't-1',
  customer_id: 'u-student',
  cancel_category: 'coach_cancelled',
  cancel_reason: '場地整修',
  class_disposition: 'forfeited',
  cancel_actor_role: 'owner',
  customers: { display_name: '陳小明' },
  services: { name: '一對一基礎課' },
  availability_slots: { start_at: SLOT_START, tenant_members: { user_id: 'u-coach' } },
  tenants: { name: '羽球王教練', slug: 'badminton' },
  ...over,
})

describe('notifyBookingChange（取消）', () => {
  it('教練取消、有退回失敗紀錄 → 學員收到「堂數沒有退回」', async () => {
    useAdmin({ bookings: [booking()], activity_log: [failedLog('b-1')] })
    await notifyBookingChange('b-1', 'cancelled', 'u-owner')
    expect(bodies()).toEqual([
      `羽球王教練 取消了您的預約（${TIME}）。原因：場地整修。${CUSTOMER_TEXT}`,
    ])
  })

  it('學員取消、有退回失敗紀錄 → 教練收到要人工處理，不寫「已過取消期限」', async () => {
    useAdmin({
      bookings: [booking({ cancel_category: 'customer', cancel_actor_role: 'customer' })],
      activity_log: [failedLog('b-1')],
    })
    await notifyBookingChange('b-1', 'cancelled', 'u-student')
    expect(push.mock.calls[0]![1].userId).toBe('u-coach')
    expect(bodies()[0]).toBe(`陳小明 取消了預約（${TIME}）。原因：場地整修。${TENANT_TEXT}`)
  })

  it('退回失敗紀錄查詢失敗 → 照發，但不寫「已退回」也不寫「不退回」', async () => {
    for (const over of [{}, { cancel_category: 'customer', cancel_actor_role: 'customer' }]) {
      push.mockClear()
      useAdmin({ bookings: [booking(over)] }, ['activity_log'])
      await notifyBookingChange('b-1', 'cancelled', 'u-x')
      expect(push).toHaveBeenCalledTimes(1)
      expectNotRefundedWording(bodies()[0]!)
    }
  })

  it('正常退回、補堂 → 不查退回失敗紀錄，文字照原本', async () => {
    const admin = useAdmin({ bookings: [booking({ class_disposition: 'refunded' })] })
    await notifyBookingChange('b-1', 'cancelled', 'u-owner')
    expect(bodies()[0]).toContain('已退回 1 堂。')
    expect(admin.queried).not.toContain('activity_log')

    push.mockClear()
    useAdmin({
      bookings: [booking({ class_disposition: 'refunded' })],
      customer_purchases: [
        { source_booking_id: 'b-1', origin: 'makeup', expires_at: '2027-01-01T04:00:00Z' },
      ],
    })
    await notifyBookingChange('b-1', 'cancelled', 'u-owner')
    expect(bodies()[0]).toContain('改發補堂 1 堂，請在 2027/01/01 前使用。')
  })

  it('學員臨時取消（本來就不退回）→ 不查退回失敗紀錄', async () => {
    const admin = useAdmin({ bookings: [booking({ cancel_category: 'late_cancel' })] })
    await notifyBookingChange('b-1', 'cancelled', 'u-owner')
    expect(admin.queried).not.toContain('activity_log')
    expect(push.mock.calls[0]![1].payload.title).toBe('預約已取消（不退回）')
  })
})

describe('notifySlotClosed（助教關閉時段）', () => {
  const b = (id: string, customer: string, disposition: string) =>
    booking({
      id,
      customer_id: customer,
      class_disposition: disposition,
      cancel_actor_role: 'staff',
      cancel_reason: '教練生病',
      services: { name: '團體班' },
    })

  it('一筆沒退到、一筆正常 → 學員各自的說法；Owner 那則寫出 1 筆要人工處理', async () => {
    useAdmin({
      bookings: [b('b-1', 'u-a', 'forfeited'), b('b-2', 'u-b', 'refunded')],
      activity_log: [failedLog('b-1')],
      tenant_members: [{ tenant_id: 't-1', user_id: 'u-owner', role: 'owner', status: 'active' }],
    })
    await notifySlotClosed('s-1', ['b-1', 'b-2'])
    const [a, bb, owner] = bodies()
    expect(a).toBe(`羽球王教練 取消了您的預約（${TIME}）。原因：教練生病。${CUSTOMER_TEXT}`)
    expect(bb).toBe(`羽球王教練 取消了您的預約（${TIME}）。原因：教練生病。已退回 1 堂。`)
    expect(owner).toBe(
      `團體班（${TIME}）已關閉，取消了 2 筆預約。原因：教練生病。其中 1 筆${TENANT_TEXT}`,
    )
  })

  it('退回失敗紀錄查詢失敗 → 學員不寫堂數結果，Owner 那則照原本', async () => {
    useAdmin(
      {
        bookings: [b('b-1', 'u-a', 'forfeited')],
        tenant_members: [{ tenant_id: 't-1', user_id: 'u-owner', role: 'owner', status: 'active' }],
      },
      ['activity_log'],
    )
    await notifySlotClosed('s-1', ['b-1'])
    expect(bodies()).toEqual([
      `羽球王教練 取消了您的預約（${TIME}）。原因：教練生病。`,
      `團體班（${TIME}）已關閉，取消了 1 筆預約。原因：教練生病。`,
    ])
  })
})

describe('notifyGroupAutoCancel（排程只給學員與上課時間）', () => {
  const autoLog = (startAt: string, category = 'under_min') => ({
    ...failedLog('b-1'),
    bookings: { cancel_category: category, availability_slots: { start_at: startAt } },
  })

  it('這位學員這堂（人數不足、同一上課時間）有退回失敗紀錄 → 沒退到的說法、教練那則另給 tag', async () => {
    // 資料庫回傳的時間格式與排程給的不同，也要對得上
    useAdmin({ activity_log: [autoLog('2026-12-03T11:00:00+00:00')] })
    await notifyGroupAutoCancel('u-student', 'u-coach', '團體班', SLOT_START)
    expect(bodies()).toEqual([
      `團體班 (${TIME}) 因人數不足取消，${CUSTOMER_TEXT}`,
      `團體班 (${TIME}) 因人數不足，系統已自動取消。有學員的${TENANT_TEXT}`,
    ])
    expect(push.mock.calls[1]![1].payload.tag).toBe(
      `auto-cancel-${SLOT_START}-refund-failed-u-student`,
    )
  })

  it('退回失敗紀錄是別堂課的（時間不同或不是人數不足）→ 照原本「已退回」', async () => {
    useAdmin({
      activity_log: [autoLog('2026-12-10T11:00:00Z'), autoLog(SLOT_START, 'coach_cancelled')],
    })
    await notifyGroupAutoCancel('u-student', 'u-coach', '團體班', SLOT_START)
    expect(bodies()[0]).toBe(`團體班 (${TIME}) 因人數不足取消，已退回 1 堂。`)
    expect(push.mock.calls[1]![1].payload.tag).toBe(`auto-cancel-${SLOT_START}`)
  })

  it('查詢失敗 → 不提堂數（不寫已退回）', async () => {
    useAdmin({}, ['activity_log'])
    await notifyGroupAutoCancel('u-student', 'u-coach', '團體班', SLOT_START)
    expect(bodies()).toEqual([
      `團體班 (${TIME}) 因人數不足取消。`,
      `團體班 (${TIME}) 因人數不足，系統已自動取消。`,
    ])
  })
})

describe('notifyLeaveResolved（同意退回）', () => {
  const request = (disposition: string | null) => ({
    id: 'req-1',
    booking_id: 'b-1',
    customer_id: 'u-student',
    reason: '家裡有事',
    status: 'approved_refund',
    handle_note: null,
    handled_by_system: false,
    customers: { display_name: '陳小明' },
    tenants: { name: '羽球王教練' },
    requested_slot: null,
    bookings: {
      class_disposition: disposition,
      services: { name: '一對一基礎課' },
      availability_slots: { start_at: SLOT_START, tenant_members: { user_id: 'u-coach' } },
    },
  })
  const head = `羽球王教練 同意了您的請假申請，${TIME} 的 一對一基礎課 已取消。`

  it('記不退回、有退回失敗紀錄 → 堂數沒有退回，請聯絡教練', async () => {
    useAdmin({ leave_requests: [request('forfeited')], activity_log: [failedLog('b-1')] })
    await notifyLeaveResolved('req-1')
    expect(bodies()).toEqual([`${head}${CUSTOMER_TEXT}`])
  })

  it('記不退回、退回失敗紀錄查詢失敗 → 不寫堂數結果（不寫已退回）', async () => {
    useAdmin({ leave_requests: [request('forfeited')] }, ['activity_log'])
    await notifyLeaveResolved('req-1')
    expect(bodies()).toEqual([head])
  })

  it('正常退回 → 已退回 1 堂，不查退回失敗紀錄；補堂 → 補堂與到期日', async () => {
    const admin = useAdmin({ leave_requests: [request('refunded')] })
    await notifyLeaveResolved('req-1')
    expect(bodies()).toEqual([`${head}已退回 1 堂。`])
    expect(admin.queried).not.toContain('activity_log')

    push.mockClear()
    useAdmin({
      leave_requests: [request('refunded')],
      customer_purchases: [
        { source_booking_id: 'b-1', origin: 'makeup', expires_at: '2027-01-01T04:00:00Z' },
      ],
    })
    await notifyLeaveResolved('req-1')
    expect(bodies()[0]).toContain('改發補堂 1 堂，請在 2027/01/01 前使用。')
  })
})
