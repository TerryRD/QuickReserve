// terry 2026-12-02 決定新增的兩則通知：
//   1. 助教處理請假後通知負責人（Owner）——notifyLeaveResolved 裡加發
//   2. 教練代改期到別的教練的時段，通知新時段的教練——notifyRescheduled(newBookingId, 'tenant') 裡加發
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({ createSupabaseAdminClient: vi.fn() }))
vi.mock('@/lib/push', () => ({ pushToUser: vi.fn() }))

import { buildLeaveResolvedOwnerNotice, notifyLeaveResolved } from '@/lib/notify-leave'
import { buildRescheduledNewCoachNotice, notifyRescheduled } from '@/lib/notify-booking'
import { FORBIDDEN_TERMS, REASON_PREVIEW_MAX, REFUND_FAILED_TEXT } from '@/lib/booking-terms'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { pushToUser } from '@/lib/push'

const push = vi.mocked(pushToUser)
const adminFactory = vi.mocked(createSupabaseAdminClient)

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

function useAdmin(tables: Record<string, Row[]>, failing: string[] = []) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  adminFactory.mockReturnValue(fakeAdmin(tables, failing) as any)
}

const recipients = () => push.mock.calls.map(([, d]) => d.userId)
const callTo = (userId: string) => push.mock.calls.find(([, d]) => d.userId === userId)?.[1]

beforeEach(() => {
  push.mockReset()
  push.mockResolvedValue({ sent: 0, failed: 0, removed: 0 })
  adminFactory.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

const TIME = '2026/12/03（四）19:00'
const NEW_TIME = '2026/12/06（日）14:00'
const PHONE = '0912345678'
const BANNED = [...FORBIDDEN_TERMS, '退還']

const member = (user_id: string, role: string, extra: Row = {}) => ({
  tenant_id: 't-1',
  user_id,
  role,
  status: 'active',
  display_name: null,
  invited_email: null,
  ...extra,
})

// ---------------------------------------------------------------------------
// 1. 助教處理請假 → 負責人
// ---------------------------------------------------------------------------

describe('buildLeaveResolvedOwnerNotice（文案）', () => {
  const base = {
    tenantName: '羽球王教練',
    customerName: '陳小明',
    serviceName: '一對一基礎課',
    startAt: TIME,
    reason: '家裡臨時有事',
    requestedStartAt: NEW_TIME,
    staffName: '林助教',
    handleNote: '可以',
  }

  it('同意改期：寫出哪位助教、哪位學員、哪堂課、改到哪個時間、處理說明', () => {
    const n = buildLeaveResolvedOwnerNotice({ ...base, status: 'approved_reschedule' })!
    expect(n.title).toBe('助教同意了請假申請（改期）')
    expect(n.body).toBe(
      `林助教（助教）處理了 陳小明 對 ${TIME} 的 一對一基礎課 的請假申請：同意改期到 ${NEW_TIME}。處理說明：可以。`,
    )
  })

  it('同意退回：寫「同意退回，這堂課已取消」；退回失敗時加教練端的那一句', () => {
    const n = buildLeaveResolvedOwnerNotice({ ...base, status: 'approved_refund' })!
    expect(n.title).toBe('助教同意了請假申請（退回）')
    expect(n.body).toBe(
      `林助教（助教）處理了 陳小明 對 ${TIME} 的 一對一基礎課 的請假申請：同意退回，這堂課已取消。處理說明：可以。`,
    )
    const failed = buildLeaveResolvedOwnerNotice({
      ...base,
      status: 'approved_refund',
      refundFailure: 'failed',
    })!
    expect(failed.body.endsWith(REFUND_FAILED_TEXT.tenant)).toBe(true)
    for (const check of ['ok', 'unknown'] as const)
      expect(
        buildLeaveResolvedOwnerNotice({ ...base, status: 'approved_refund', refundFailure: check })!
          .body,
      ).not.toContain(REFUND_FAILED_TEXT.tenant)
  })

  it('不同意：寫「不同意，預約維持不變」', () => {
    const n = buildLeaveResolvedOwnerNotice({ ...base, status: 'rejected', handleNote: null })!
    expect(n.title).toBe('助教不同意請假申請')
    expect(n.body).toBe(
      `林助教（助教）處理了 陳小明 對 ${TIME} 的 一對一基礎課 的請假申請：不同意，預約維持不變。`,
    )
  })

  it('其他狀態回 null', () => {
    for (const status of ['pending', 'withdrawn', 'void', 'weird'])
      expect(buildLeaveResolvedOwnerNotice({ ...base, status })).toBeNull()
  })

  it('名稱查不到時的寫法；處理說明過長會截斷', () => {
    const long = '很'.repeat(REASON_PREVIEW_MAX + 10)
    const n = buildLeaveResolvedOwnerNotice({
      ...base,
      status: 'approved_reschedule',
      staffName: null,
      customerName: null,
      serviceName: null,
      requestedStartAt: null,
      handleNote: long,
    })!
    expect(n.body).toContain('助教（助教）處理了 學員 對')
    expect(n.body).toContain('的 課程 的請假申請：同意改期到 新的時段。')
    expect(n.body).toContain(`處理說明：${'很'.repeat(REASON_PREVIEW_MAX)}…。`)
    expect(n.body).not.toContain(long)
  })

  it('不含禁用詞與「退還」、不含英文狀態值', () => {
    for (const status of ['approved_reschedule', 'approved_refund', 'rejected']) {
      const n = buildLeaveResolvedOwnerNotice({ ...base, status, refundFailure: 'failed' })!
      for (const text of [n.title, n.body]) {
        for (const term of BANNED) expect(text).not.toContain(term)
        expect(text).not.toMatch(/approved|rejected|refund|reschedule/)
      }
    }
  })
})

describe('notifyLeaveResolved：助教處理後通知負責人', () => {
  const REQUEST = {
    id: 'req-1',
    tenant_id: 't-1',
    booking_id: 'b-1',
    customer_id: 'u-student',
    reason: '家裡臨時有事',
    status: 'approved_refund',
    handle_note: '好的',
    handled_by: 'u-staff',
    handled_by_system: false,
    customers: { display_name: '陳小明', phone: PHONE },
    tenants: { name: '羽球王教練' },
    requested_slot: { start_at: '2026-12-06T06:00:00Z' },
    bookings: {
      class_disposition: 'refunded',
      services: { name: '一對一基礎課' },
      availability_slots: {
        start_at: '2026-12-03T11:00:00Z',
        tenant_members: { user_id: 'u-staff' },
      },
    },
  }
  const MEMBERS = [
    member('u-staff', 'staff', { display_name: '林助教' }),
    member('u-owner-1', 'owner'),
    member('u-owner-2', 'owner'),
    member('u-owner-left', 'owner', { status: 'removed' }),
    member('u-other-tenant', 'owner', { tenant_id: 't-2' }),
  ]

  it('助教同意退回 → 學員一則＋每位在職 Owner 一則，連到教練端預約明細', async () => {
    useAdmin({ leave_requests: [REQUEST], tenant_members: MEMBERS })
    await notifyLeaveResolved('req-1')

    expect(recipients()).toEqual(['u-student', 'u-owner-1', 'u-owner-2'])
    expect(callTo('u-owner-1')).toEqual({
      userId: 'u-owner-1',
      type: 'leave_request',
      payload: {
        title: '助教同意了請假申請（退回）',
        body: `林助教（助教）處理了 陳小明 對 ${TIME} 的 一對一基礎課 的請假申請：同意退回，這堂課已取消。處理說明：好的。`,
        url: '/bookings/b-1',
        tag: 'leave-req-1-owner',
      },
      relatedId: 'req-1',
    })
    // 學員那則不變，不出現助教／Owner／負責人
    const student = callTo('u-student')!
    for (const word of ['助教', 'Owner', '負責人']) {
      expect(student.payload.title).not.toContain(word)
      expect(student.payload.body).not.toContain(word)
    }
  })

  it('助教同意改期 → Owner 的連結是新預約', async () => {
    useAdmin({
      leave_requests: [{ ...REQUEST, status: 'approved_reschedule' }],
      tenant_members: MEMBERS,
      bookings: [{ id: 'b-new', rescheduled_from_booking_id: 'b-1' }],
    })
    await notifyLeaveResolved('req-1')
    expect(callTo('u-owner-1')!.payload).toMatchObject({
      title: '助教同意了請假申請（改期）',
      url: '/bookings/b-new',
    })
    expect(callTo('u-owner-1')!.payload.body).toContain(`同意改期到 ${NEW_TIME}`)
  })

  it('助教同意改期但找不到新預約 → Owner 的連結是原預約', async () => {
    useAdmin(
      {
        leave_requests: [{ ...REQUEST, status: 'approved_reschedule' }],
        tenant_members: MEMBERS,
      },
      ['bookings'],
    )
    await notifyLeaveResolved('req-1')
    expect(callTo('u-owner-1')!.payload.url).toBe('/bookings/b-1')
  })

  it('助教不同意 → Owner 收到不同意', async () => {
    useAdmin({ leave_requests: [{ ...REQUEST, status: 'rejected' }], tenant_members: MEMBERS })
    await notifyLeaveResolved('req-1')
    expect(callTo('u-owner-2')!.payload.title).toBe('助教不同意請假申請')
  })

  it('Owner 自己處理 → 不通知負責人（只發學員）', async () => {
    useAdmin({
      leave_requests: [{ ...REQUEST, handled_by: 'u-owner-1' }],
      tenant_members: MEMBERS,
    })
    await notifyLeaveResolved('req-1')
    expect(recipients()).toEqual(['u-student'])
  })

  it('系統自動不同意 → 不通知負責人', async () => {
    useAdmin({
      leave_requests: [
        { ...REQUEST, status: 'rejected', handled_by: null, handled_by_system: true },
      ],
      tenant_members: MEMBERS,
    })
    await notifyLeaveResolved('req-1')
    expect(recipients()).toEqual(['u-student'])
  })

  it('處理人是系統旗標但 handled_by 有值 → 仍不通知負責人', async () => {
    useAdmin({
      leave_requests: [{ ...REQUEST, status: 'rejected', handled_by_system: true }],
      tenant_members: MEMBERS,
    })
    await notifyLeaveResolved('req-1')
    expect(recipients()).toEqual(['u-student'])
  })

  it('沒有處理人、處理人不是這個團隊的成員 → 不通知負責人', async () => {
    useAdmin({ leave_requests: [{ ...REQUEST, handled_by: null }], tenant_members: MEMBERS })
    await notifyLeaveResolved('req-1')
    useAdmin({
      leave_requests: [{ ...REQUEST, handled_by: 'u-stranger' }],
      tenant_members: MEMBERS,
    })
    await notifyLeaveResolved('req-1')
    expect(recipients()).toEqual(['u-student', 'u-student'])
  })

  it('處理人本身也在 Owner 名單裡 → 不通知自己；同一位 Owner 只發一次', async () => {
    useAdmin({
      leave_requests: [REQUEST],
      tenant_members: [
        member('u-staff', 'staff', { display_name: '林助教' }),
        // 異常資料：同一人同時是 Owner（不通知自己）；同一位 Owner 出現兩列（只發一次）
        member('u-staff', 'owner'),
        member('u-owner-1', 'owner'),
        member('u-owner-1', 'owner'),
      ],
    })
    await notifyLeaveResolved('req-1')
    expect(recipients()).toEqual(['u-student', 'u-owner-1'])
  })

  it('查處理人身分失敗、查 Owner 名單失敗 → 不通知負責人，學員照發、不往外丟', async () => {
    useAdmin({ leave_requests: [REQUEST] }, ['tenant_members'])
    await expect(notifyLeaveResolved('req-1')).resolves.toBeUndefined()
    expect(recipients()).toEqual(['u-student'])
    expect(console.error).toHaveBeenCalled()
  })

  it('推播給 Owner 丟錯 → 不往外丟；紀錄不含電話與姓名', async () => {
    useAdmin({ leave_requests: [REQUEST], tenant_members: MEMBERS })
    push.mockImplementation(async (_admin, d) => {
      if (d.userId !== 'u-student') throw new Error('push down')
      return { sent: 1, failed: 0, removed: 0 }
    })
    await expect(notifyLeaveResolved('req-1')).resolves.toBeUndefined()
    expect(console.error).toHaveBeenCalled()
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls)
    for (const pii of [PHONE, '陳小明', '林助教']) expect(logged).not.toContain(pii)
  })
})

// ---------------------------------------------------------------------------
// 2. 教練代改期到別的教練的時段 → 新時段的教練
// ---------------------------------------------------------------------------

describe('buildRescheduledNewCoachNotice（文案）', () => {
  const base = {
    operatorName: '王教練',
    customerName: '陳小明',
    serviceName: '一對一基礎課',
    oldStartAt: TIME,
    newStartAt: NEW_TIME,
    reason: '原教練臨時要出賽',
  }

  it('寫出誰、哪位學員、哪堂課、從舊時間改到您的新時間、原因', () => {
    expect(buildRescheduledNewCoachNotice(base)).toEqual({
      title: '有預約改到您的時段',
      body: `王教練 把 陳小明 的 一對一基礎課 從 ${TIME} 改到您 ${NEW_TIME} 的時段。原因：原教練臨時要出賽。`,
    })
  })

  it('名稱查不到時的寫法；沒有原因不加原因句；原因過長截斷', () => {
    const n = buildRescheduledNewCoachNotice({
      ...base,
      operatorName: '  ',
      customerName: null,
      serviceName: null,
      reason: null,
    })
    expect(n.body).toBe(`其他教練 把 學員 的 課程 從 ${TIME} 改到您 ${NEW_TIME} 的時段。`)
    const long = '很'.repeat(REASON_PREVIEW_MAX + 5)
    expect(buildRescheduledNewCoachNotice({ ...base, reason: long }).body).toContain(
      `原因：${'很'.repeat(REASON_PREVIEW_MAX)}…。`,
    )
  })

  it('不含禁用詞與「退還」', () => {
    const n = buildRescheduledNewCoachNotice(base)
    for (const term of BANNED) {
      expect(n.title).not.toContain(term)
      expect(n.body).not.toContain(term)
    }
  })
})

describe('notifyRescheduled（教練代改期）：通知新時段的教練', () => {
  const SLOT_START = '2026-12-03T11:00:00Z'
  const NEW_SLOT_START = '2026-12-06T06:00:00Z'
  const oldBooking = (cancelled_by: string | null, oldCoach: string | null = 'u-coach-a') => ({
    id: 'b-old',
    cancel_reason: '原教練臨時要出賽',
    cancelled_by,
    availability_slots: { start_at: SLOT_START, tenant_members: { user_id: oldCoach } },
  })
  const newBooking = (newCoach: string | null = 'u-coach-b') => ({
    id: 'b-new',
    tenant_id: 't-1',
    customer_id: 'u-student',
    rescheduled_from_booking_id: 'b-old',
    customers: { display_name: '陳小明', phone: PHONE },
    services: { name: '一對一基礎課' },
    availability_slots: { start_at: NEW_SLOT_START, tenant_members: { user_id: newCoach } },
    tenants: { name: '羽球王教練' },
  })
  const MEMBERS = [member('u-owner', 'owner', { display_name: '王教練' })]

  it('Owner 把學員從 A 教練的時段改到 B 教練的時段 → 學員＋B 教練，B 連到教練端新預約', async () => {
    useAdmin({ bookings: [oldBooking('u-owner'), newBooking()], tenant_members: MEMBERS })
    await notifyRescheduled('b-new', 'tenant')

    expect(recipients()).toEqual(['u-student', 'u-coach-b'])
    expect(callTo('u-coach-b')).toEqual({
      userId: 'u-coach-b',
      type: 'booking_rescheduled',
      payload: {
        title: '有預約改到您的時段',
        body: `王教練 把 陳小明 的 一對一基礎課 從 ${TIME} 改到您 ${NEW_TIME} 的時段。原因：原教練臨時要出賽。`,
        url: '/bookings/b-new',
        tag: 'booking-b-new-new-coach',
      },
      relatedId: 'b-new',
    })
    // 學員那則不變
    expect(callTo('u-student')!.payload.title).toBe('教練幫您改期了')
  })

  it('A 教練把自己的學員改到 B 教練的時段 → B 教練收到（操作人是舊時段的教練）', async () => {
    useAdmin({
      bookings: [oldBooking('u-coach-a'), newBooking()],
      tenant_members: [member('u-coach-a', 'staff', { invited_email: 'coach.a@example.com' })],
    })
    await notifyRescheduled('b-new', 'tenant')
    expect(recipients()).toEqual(['u-student', 'u-coach-b'])
    expect(callTo('u-coach-b')!.payload.body.startsWith('coach.a 把 陳小明')).toBe(true)
  })

  it('新時段的教練就是操作人 → 不發給他', async () => {
    useAdmin({ bookings: [oldBooking('u-coach-b'), newBooking()], tenant_members: MEMBERS })
    await notifyRescheduled('b-new', 'tenant')
    expect(recipients()).toEqual(['u-student'])
  })

  it('新舊時段是同一位教練 → 不發（不論操作人是誰）', async () => {
    for (const operator of ['u-owner', null]) {
      useAdmin({
        bookings: [oldBooking(operator, 'u-coach-b'), newBooking('u-coach-b')],
        tenant_members: MEMBERS,
      })
      await notifyRescheduled('b-new', 'tenant')
    }
    expect(recipients()).toEqual(['u-student', 'u-student'])
  })

  it('讀不到操作人（舊預約沒有 cancelled_by）→ 新舊時段的教練不同就發，名稱寫「其他教練」', async () => {
    useAdmin({ bookings: [oldBooking(null), newBooking()], tenant_members: MEMBERS })
    await notifyRescheduled('b-new', 'tenant')
    expect(recipients()).toEqual(['u-student', 'u-coach-b'])
    expect(callTo('u-coach-b')!.payload.body.startsWith('其他教練 把 陳小明')).toBe(true)
  })

  it('原時段沒有綁定帳號的教練、讀不到操作人 → 視為不同教練，發給新時段的教練', async () => {
    useAdmin({ bookings: [oldBooking(null, null), newBooking()] })
    await notifyRescheduled('b-new', 'tenant')
    expect(recipients()).toEqual(['u-student', 'u-coach-b'])
  })

  it('新時段沒有綁定帳號的教練 → 只發學員', async () => {
    useAdmin({ bookings: [oldBooking('u-owner'), newBooking(null)], tenant_members: MEMBERS })
    await notifyRescheduled('b-new', 'tenant')
    expect(recipients()).toEqual(['u-student'])
  })

  it('查操作人名稱失敗 → 仍發，名稱寫「其他教練」', async () => {
    useAdmin({ bookings: [oldBooking('u-owner'), newBooking()] }, ['tenant_members'])
    await notifyRescheduled('b-new', 'tenant')
    expect(recipients()).toEqual(['u-student', 'u-coach-b'])
    expect(callTo('u-coach-b')!.payload.body.startsWith('其他教練 把')).toBe(true)
  })

  it('學員自己改期 → 照舊（原時段與新時段的教練各一次），不另發這則', async () => {
    useAdmin({ bookings: [oldBooking('u-student'), newBooking()], tenant_members: MEMBERS })
    await notifyRescheduled('b-new', 'customer')
    expect(recipients()).toEqual(['u-coach-a', 'u-coach-b'])
    for (const [, d] of push.mock.calls) expect(d.payload.title).toBe('預約已改期')
  })

  it('推播給新時段教練丟錯 → 不往外丟；紀錄不含電話與姓名', async () => {
    useAdmin({ bookings: [oldBooking('u-owner'), newBooking()], tenant_members: MEMBERS })
    push.mockImplementation(async (_admin, d) => {
      if (d.userId === 'u-coach-b') throw new Error('push down')
      return { sent: 1, failed: 0, removed: 0 }
    })
    await expect(notifyRescheduled('b-new', 'tenant')).resolves.toBeUndefined()
    expect(console.error).toHaveBeenCalled()
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls)
    for (const pii of [PHONE, '陳小明', '王教練']) expect(logged).not.toContain(pii)
  })
})

// ---------------------------------------------------------------------------
// 3. 同意請假改期到別的教練的時段 → 新時段的教練（系統檢視資安報告第 12 條）
// ---------------------------------------------------------------------------

describe('notifyLeaveResolved（同意改期）：通知新時段的教練', () => {
  const REQUEST = {
    id: 'req-1',
    tenant_id: 't-1',
    booking_id: 'b-1',
    customer_id: 'u-student',
    reason: '家裡臨時有事',
    status: 'approved_reschedule',
    handle_note: null,
    handled_by: 'u-owner',
    handled_by_system: false,
    customers: { display_name: '陳小明', phone: PHONE },
    tenants: { name: '羽球王教練' },
    requested_slot: { start_at: '2026-12-06T06:00:00Z' },
    bookings: {
      class_disposition: null,
      services: { name: '一對一基礎課' },
      availability_slots: {
        start_at: '2026-12-03T11:00:00Z',
        tenant_members: { user_id: 'u-coach-a' },
      },
    },
  }
  const newBooking = (newCoach: string | null = 'u-coach-b') => ({
    id: 'b-new',
    rescheduled_from_booking_id: 'b-1',
    availability_slots: {
      start_at: '2026-12-06T06:00:00Z',
      tenant_members: { user_id: newCoach },
    },
  })
  const MEMBERS = [
    member('u-owner', 'owner', { display_name: '王教練' }),
    member('u-coach-a', 'staff', { display_name: '林助教' }),
  ]

  it('Owner 同意改到 B 教練的時段 → 學員＋B 教練；沿用改期通知文字、不寫原因，連到教練端新預約', async () => {
    useAdmin({ leave_requests: [REQUEST], bookings: [newBooking()], tenant_members: MEMBERS })
    await notifyLeaveResolved('req-1')

    expect(recipients()).toEqual(['u-student', 'u-coach-b'])
    expect(callTo('u-coach-b')).toEqual({
      userId: 'u-coach-b',
      type: 'booking_rescheduled',
      payload: {
        title: '有預約改到您的時段',
        body: `王教練 把 陳小明 的 一對一基礎課 從 ${TIME} 改到您 ${NEW_TIME} 的時段。`,
        url: '/bookings/b-new',
        tag: 'booking-b-new-new-coach',
      },
      relatedId: 'b-new',
    })
    // 學員那則不變：連到學員端的新預約
    expect(callTo('u-student')!.payload.url).toBe('/my-bookings/b-new')
  })

  it('助教（原時段的教練）同意改到 B 教練的時段 → 學員、Owner、B 教練各一則', async () => {
    useAdmin({
      leave_requests: [{ ...REQUEST, handled_by: 'u-coach-a' }],
      bookings: [newBooking()],
      tenant_members: MEMBERS,
    })
    await notifyLeaveResolved('req-1')
    expect(recipients()).toEqual(['u-student', 'u-owner', 'u-coach-b'])
    expect(callTo('u-coach-b')!.payload.body.startsWith('林助教 把 陳小明')).toBe(true)
  })

  it('助教同意改到 Owner 的時段 → Owner 只收「助教同意了請假申請（改期）」一則，不另收改期通知', async () => {
    useAdmin({
      leave_requests: [{ ...REQUEST, handled_by: 'u-coach-a' }],
      bookings: [newBooking('u-owner')],
      tenant_members: MEMBERS,
    })
    await notifyLeaveResolved('req-1')
    expect(recipients()).toEqual(['u-student', 'u-owner'])
    expect(callTo('u-owner')!.payload).toMatchObject({
      title: '助教同意了請假申請（改期）',
      url: '/bookings/b-new',
    })
    for (const [, d] of push.mock.calls) expect(d.payload.title).not.toBe('有預約改到您的時段')
  })

  it('助教同意改到 Owner 的時段、但查不到成員資料（Owner 沒收到負責人那則）→ Owner 改收改期通知，仍只有一則', async () => {
    useAdmin(
      {
        leave_requests: [{ ...REQUEST, handled_by: 'u-coach-a' }],
        bookings: [newBooking('u-owner')],
      },
      ['tenant_members'],
    )
    await notifyLeaveResolved('req-1')
    expect(recipients()).toEqual(['u-student', 'u-owner'])
    expect(callTo('u-owner')!.payload.title).toBe('有預約改到您的時段')
  })

  it('Owner 同意改到另一位 Owner 的時段 → 那位 Owner 收到改期通知（Owner 處理不發負責人那則）', async () => {
    useAdmin({
      leave_requests: [REQUEST],
      bookings: [newBooking('u-owner-2')],
      tenant_members: [...MEMBERS, member('u-owner-2', 'owner')],
    })
    await notifyLeaveResolved('req-1')
    expect(recipients()).toEqual(['u-student', 'u-owner-2'])
    expect(callTo('u-owner-2')!.payload.title).toBe('有預約改到您的時段')
  })

  it('新時段的教練就是處理的人 → 不發給他', async () => {
    useAdmin({
      leave_requests: [REQUEST],
      bookings: [newBooking('u-owner')],
      tenant_members: MEMBERS,
    })
    await notifyLeaveResolved('req-1')
    expect(recipients()).toEqual(['u-student'])
  })

  it('改到同一位教練的其他時段 → 不發', async () => {
    useAdmin({
      leave_requests: [REQUEST],
      bookings: [newBooking('u-coach-a')],
      tenant_members: MEMBERS,
    })
    await notifyLeaveResolved('req-1')
    expect(recipients()).toEqual(['u-student'])
  })

  it('新時段沒有綁定帳號的教練 → 只發學員', async () => {
    useAdmin({ leave_requests: [REQUEST], bookings: [newBooking(null)], tenant_members: MEMBERS })
    await notifyLeaveResolved('req-1')
    expect(recipients()).toEqual(['u-student'])
  })

  it('找不到新預約、讀新預約失敗 → 不發給新教練，學員照發（連原預約）', async () => {
    useAdmin({ leave_requests: [REQUEST], tenant_members: MEMBERS })
    await notifyLeaveResolved('req-1')
    useAdmin({ leave_requests: [REQUEST], tenant_members: MEMBERS }, ['bookings'])
    await notifyLeaveResolved('req-1')
    expect(recipients()).toEqual(['u-student', 'u-student'])
    expect(callTo('u-student')!.payload.url).toBe('/my-bookings/b-1')
  })

  it('同意退回、不同意 → 不發給新教練（即使查得到改期而來的預約）', async () => {
    for (const status of ['approved_refund', 'rejected']) {
      useAdmin({
        leave_requests: [{ ...REQUEST, status, handle_note: '好的' }],
        bookings: [newBooking()],
        tenant_members: MEMBERS,
      })
      await notifyLeaveResolved('req-1')
    }
    expect(recipients()).not.toContain('u-coach-b')
  })

  it('推播給新時段教練丟錯 → 不往外丟；紀錄不含電話與姓名', async () => {
    useAdmin({ leave_requests: [REQUEST], bookings: [newBooking()], tenant_members: MEMBERS })
    push.mockImplementation(async (_admin, d) => {
      if (d.userId === 'u-coach-b') throw new Error('push down')
      return { sent: 1, failed: 0, removed: 0 }
    })
    await expect(notifyLeaveResolved('req-1')).resolves.toBeUndefined()
    expect(console.error).toHaveBeenCalled()
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls)
    for (const pii of [PHONE, '陳小明', '王教練']) expect(logged).not.toContain(pii)
  })
})
