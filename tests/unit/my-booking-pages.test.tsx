// @vitest-environment node
// 學員端畫面（示意圖 M1、M2、M5、M6）：只吃 props 的畫面元件 × 每一種按鈕規則；
// 查資料的頁面在讀取失敗時不顯示成空的、不顯示按鈕。不連任何資料庫（後端連線換成假的）。
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

type Result = { data: unknown; error: { message: string } | null }

const h = vi.hoisted(() => ({
  queues: {} as Record<string, Result[]>,
  rpc: {} as Record<string, Result>,
}))

function fakeQuery(result: Result) {
  const builder: Record<string | symbol, unknown> = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then')
          return (ok: (v: Result) => unknown, fail: (e: unknown) => unknown) =>
            Promise.resolve(result).then(ok, fail)
        if (prop === 'maybeSingle') return async () => result
        return () => builder
      },
    },
  )
  return builder
}

const client = {
  from: (table: string) => {
    const next = h.queues[table]?.shift()
    if (!next) throw new Error(`測試沒有準備資料表 ${table} 的結果`)
    return fakeQuery(next)
  },
  rpc: async (name: string) => {
    const r = h.rpc[name]
    if (!r) throw new Error(`測試沒有準備 ${name} 的結果`)
    return r
  },
}

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => client,
  createSupabaseAdminClient: vi.fn(),
}))
vi.mock('@/lib/platform-settings', () => ({
  getCustomerCancelReasons: async () => ['生病', '工作'],
}))
vi.mock('next-safe-action/hooks', () => ({
  useAction: () => ({ execute: vi.fn(), executeAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/app/(customer)/my-bookings/leave-actions', () => ({
  submitLeaveRequestAction: vi.fn(),
  withdrawLeaveRequestAction: vi.fn(),
  listLeaveSlotOptionsAction: vi.fn(),
}))
vi.mock('@/app/book/[slotId]/actions', () => ({
  createBookingAction: vi.fn(),
  cancelMyBookingAction: vi.fn(),
  checkinBookingAction: vi.fn(),
}))

import { BookingCard, type MyBookingCardData } from '@/app/(customer)/my-bookings/my-bookings-view'
import MyBookingsContent from '@/app/(customer)/my-bookings/my-bookings-content'
import BookingChangeActions from '@/app/(customer)/my-bookings/booking-change-actions'
import type { CustomerBookingActionView } from '@/app/(customer)/my-bookings/customer-booking-rules'
import { PurchasesView, makeupStatus } from '@/app/[tenantSlug]/purchases/purchases-view'
import { BookConfirmView } from '@/app/book/[slotId]/book-confirm-view'

const html = (el: ReactElement) => renderToStaticMarkup(el)
/** 去掉標籤後的文字 */
const text = (el: ReactElement) =>
  html(el)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

const START = '2026-12-05T02:00:00.000Z'
const card = (
  view: CustomerBookingActionView,
  extra: Partial<MyBookingCardData> = {},
): MyBookingCardData => ({
  id: 'b1',
  status: 'confirmed',
  customerNotes: null,
  checkedInAt: null,
  serviceId: 'svc',
  tenant: { name: '動能體適能', slug: 'dongneng' },
  service: { name: '核心團課', durationMinutes: 60 },
  slot: { startAt: START, endAt: '2026-12-05T03:00:00.000Z' },
  cancelSummary: null,
  cancelOutcome: null,
  view,
  notes: { formation: null, action: null },
  canCheckin: false,
  ...extra,
})

beforeEach(() => {
  h.queues = {}
  h.rpc = {}
})

describe('按鈕規則 × 畫面（卡片與明細頁同一段 BookingChangeActions）', () => {
  const props = {
    bookingId: 'b1',
    tenantSlug: 'dongneng',
    serviceId: 'svc',
    booking: { serviceName: '核心團課', startAt: START, endAt: START },
    cancelReasons: ['生病'],
  }
  it.each<[string, CustomerBookingActionView, string[], string[]]>([
    [
      '可以自己取消與改期',
      { kind: 'self', canReschedule: true },
      ['改期', '取消預約'],
      ['請假申請', '撤回'],
    ],
    [
      '待確認：只能取消',
      { kind: 'self', canReschedule: false },
      ['取消預約'],
      ['改期', '請假申請', '撤回'],
    ],
    [
      '只能送請假申請',
      { kind: 'leave', leaveReason: 'past_deadline' },
      ['請假申請'],
      ['改期', '取消預約', '撤回'],
    ],
    [
      '請假審核中：撤回',
      { kind: 'leave_pending', requestId: 'r1', leaveReason: 'past_deadline' },
      ['撤回'],
      ['改期', '取消預約', '請假申請'],
    ],
    [
      '被不同意：沒有按鈕',
      { kind: 'leave_rejected' },
      [],
      ['改期', '取消預約', '請假申請', '撤回'],
    ],
    [
      '讀不到判斷依據：沒有按鈕',
      { kind: 'unavailable' },
      [],
      ['改期', '取消預約', '請假申請', '撤回'],
    ],
    ['不能操作：沒有按鈕', { kind: 'none' }, [], ['改期', '取消預約', '請假申請', '撤回']],
  ])('%s', (_label, view, shown, hidden) => {
    const out = text(<BookingChangeActions view={view} {...props} />)
    for (const s of shown) expect(out).toContain(s)
    for (const s of hidden) expect(out).not.toContain(s)
  })
  it('明細頁的撤回放在請假申請區塊，不在下方重複', () => {
    const out = text(
      <BookingChangeActions
        view={{ kind: 'leave_pending', requestId: 'r1', leaveReason: null }}
        {...props}
        showWithdraw={false}
      />,
    )
    expect(out).not.toContain('撤回')
  })
  it('讀不到取消原因清單：不讓取消，寫目前無法取消', () => {
    const out = text(
      <BookingChangeActions
        view={{ kind: 'self', canReschedule: true }}
        {...props}
        cancelReasons={null}
      />,
    )
    expect(out).toContain('目前無法取消，請稍後再試')
    expect(out).not.toContain('取消預約')
  })
})

describe('我的預約卡片（M1）', () => {
  it('請假審核中：多一個「請假申請審核中」標記與說明', () => {
    const out = text(
      <BookingCard
        b={card(
          { kind: 'leave_pending', requestId: 'r1', leaveReason: 'past_deadline' },
          { notes: { formation: null, action: '已送出請假申請，等教練回覆。' } },
        )}
        cancelReasons={['生病']}
      />,
    )
    expect(out).toContain('請假申請審核中')
    expect(out).toContain('已送出請假申請，等教練回覆。')
  })
  it('成班說明與按鈕旁說明都顯示', () => {
    const out = text(
      <BookingCard
        b={card(
          { kind: 'leave', leaveReason: 'group_min' },
          {
            notes: {
              formation: '已成班。這堂課目前剛好達到開班人數，取消或改期需要教練同意。',
              action: null,
            },
          },
        )}
        cancelReasons={['生病']}
      />,
    )
    expect(out).toContain('剛好達到開班人數')
    expect(out).toContain('請假申請')
  })
  it('已取消：顯示堂數結果（退不了那一句）', () => {
    const out = text(
      <BookingCard
        b={card(
          { kind: 'none' },
          { status: 'cancelled', cancelOutcome: '這堂課的堂數沒有退回，請聯絡教練。' },
        )}
        cancelReasons={null}
      />,
    )
    expect(out).toContain('這堂課的堂數沒有退回，請聯絡教練。')
    expect(out).not.toContain('不退回')
  })
})

describe('我的預約清單的查詢（my-bookings-content）', () => {
  const groupBooking = {
    id: 'b1',
    status: 'confirmed',
    customer_notes: null,
    created_at: '2026-12-01T00:00:00Z',
    service_id: 'svc',
    slot_id: 'slot-1',
    checked_in_at: null,
    cancel_deadline_at: '2026-12-04T02:00:00.000Z',
    cancel_category: null,
    cancel_reason: null,
    cancel_actor_role: null,
    class_disposition: null,
    tenants: { name: '動能體適能', slug: 'dongneng' },
    services: {
      name: '核心團課',
      duration_minutes: 60,
      cancel_deadline_hours: 24,
      min_attendance: 2,
    },
    availability_slots: {
      start_at: '2099-12-05T02:00:00.000Z',
      end_at: '2099-12-05T03:00:00.000Z',
    },
  }
  const counts = () => {
    h.queues.bookings!.push(
      { data: null, count: 0, error: null } as never,
      { data: null, count: 0, error: null } as never,
      { data: null, count: 0, error: null } as never,
    )
  }

  it('團班讀不到人數 → 卡片寫「目前無法操作」，不顯示取消、改期、請假', async () => {
    h.queues.bookings = [
      { data: [{ ...groupBooking, cancel_deadline_at: '2099-12-04T02:00:00.000Z' }], error: null },
    ]
    counts()
    h.queues.leave_requests = [{ data: [], error: null }]
    h.rpc.slot_formation_info = { data: null, error: { message: 'boom' } }
    const out = text((await MyBookingsContent({ userId: 'u1' })) as ReactElement)
    expect(out).toContain('目前無法操作，請稍後再試')
    for (const s of ['取消預約', '改期', '請假申請']) expect(out).not.toContain(s)
  })

  it('請假申請讀不到 → 同樣不顯示按鈕', async () => {
    h.queues.bookings = [
      { data: [{ ...groupBooking, cancel_deadline_at: '2099-12-04T02:00:00.000Z' }], error: null },
    ]
    counts()
    h.queues.leave_requests = [{ data: null, error: { message: 'boom' } }]
    h.rpc.slot_formation_info = {
      data: [{ active_count: 1, min_attendance: 2, formed_at: null }],
      error: null,
    }
    const out = text((await MyBookingsContent({ userId: 'u1' })) as ReactElement)
    expect(out).toContain('目前無法操作，請稍後再試')
    expect(out).not.toContain('取消預約')
  })

  it('都讀到 → 成班說明（含時間點）與取消、改期', async () => {
    h.queues.bookings = [
      { data: [{ ...groupBooking, cancel_deadline_at: '2099-12-04T02:00:00.000Z' }], error: null },
    ]
    counts()
    h.queues.leave_requests = [{ data: [], error: null }]
    h.rpc.slot_formation_info = {
      data: [{ active_count: 1, min_attendance: 2, formed_at: null }],
      error: null,
    }
    const out = text((await MyBookingsContent({ userId: 'u1' })) as ReactElement)
    expect(out).toContain(
      '尚未成班（1/2）。12/4（五）10:00 前未達 2 人，這堂課會自動取消並退回 1 堂。',
    )
    expect(out).toContain('取消預約')
    expect(out).toContain('改期')
  })

  it('已取消、歷程讀不到 → 堂數寫無法確認，不寫已退回或不退回', async () => {
    h.queues.bookings = [
      {
        data: [
          {
            ...groupBooking,
            status: 'cancelled',
            cancel_category: 'customer',
            cancel_actor_role: 'customer',
            class_disposition: 'forfeited',
          },
        ],
        error: null,
      },
    ]
    counts()
    h.queues.leave_requests = [{ data: [], error: null }]
    h.queues.activity_log = [{ data: null, error: { message: 'boom' } }]
    const out = text((await MyBookingsContent({ userId: 'u1' })) as ReactElement)
    expect(out).toContain('目前無法確認堂數處理結果，請稍後再試')
    expect(out).not.toContain('不退回')
  })

  it('預約讀不到 → 整塊顯示讀取失敗，不顯示成沒有預約', async () => {
    h.queues.bookings = [{ data: null, error: { message: 'boom' } }]
    counts()
    const out = text((await MyBookingsContent({ userId: 'u1' })) as ReactElement)
    expect(out).toContain('目前無法取得預約，請稍後再試')
    expect(out).not.toContain('尚無預約紀錄')
  })
})

describe('預約確認頁（M5）', () => {
  const base = {
    slotId: 's1',
    tenant: { name: '動能體適能', slug: 'dongneng' },
    slot: { startAt: '2026-12-12T11:00:00.000Z', endAt: '2026-12-12T12:00:00.000Z' },
    service: { name: '一對一重訓', durationMinutes: 60, price: null, cancelDeadlineHours: 24 },
    rescheduleFrom: null,
  }
  const purchase = (id: string, usable: boolean) => ({
    id,
    name: `${id} 方案`,
    classes_total: 5,
    classes_used: 1,
    expires_at: '2026-12-10T00:00:00Z',
    usable,
  })
  it('一般：新文字、到期日早的那筆註明不能用', () => {
    const out = text(
      <BookConfirmView
        {...base}
        purchases={[purchase('a', false), purchase('b', true)]}
        defaultPurchaseId="b"
        expiredNotice={null}
      />,
    )
    expect(out).toContain('確認資訊後送出，預約立即成立。')
    expect(out).toContain('確認預約')
    expect(out).toContain('送出後預約立即成立。')
    expect(out).toContain('到期日早於上課時間，這堂課不能用')
    expect(out).toContain('以上可自己取消或改期，堂數退回；之後要送請假申請，由教練決定。')
    expect(out).not.toContain('待確認')
  })
  it('每一筆都不能用：不能送出，顯示說明與兩個連結', () => {
    const out = text(
      <BookConfirmView
        {...base}
        purchases={[purchase('a', false)]}
        defaultPurchaseId={null}
        expiredNotice={{
          hint: '可以改選 12/10 以前的時段，或先購買新的堂數。',
          otherSlotsHref: '/x',
          packagesHref: '/y',
        }}
      />,
    )
    expect(out).toContain('您的堂數在這堂課之前就到期了')
    expect(out).toContain('改選其他時段')
    expect(out).toContain('去購買堂數')
    expect(out).not.toContain('確認預約')
  })
  it('改期：新提示', () => {
    const out = text(
      <BookConfirmView
        {...base}
        rescheduleFrom="old"
        purchases={[]}
        defaultPurchaseId={null}
        expiredNotice={null}
      />,
    )
    expect(out).toContain('送出後原預約會取消，新預約立即成立。')
    expect(out).toContain('原預約會取消，新預約立即成立。')
    expect(out).toContain('確認改期')
    expect(out).not.toContain('待確認')
  })
})

describe('購課紀錄（M6）：補堂列', () => {
  const now = new Date('2026-12-02T00:00:00Z')
  const row = {
    id: 'p1',
    name: '補堂 1 堂',
    serviceName: '一對一重訓',
    approvalStatus: 'confirmed',
    classesTotal: 1,
    classesUsed: 0,
    expiresAt: '2026-12-30T00:00:00Z',
    rejectedReason: null,
    createdAt: '2026-11-30T02:12:00Z',
    makeup: {
      sourceBookingId: 'b9',
      source: { startAt: '2026-11-20T11:00:00Z', serviceName: '一對一重訓' },
    },
  }
  it('補堂 1 堂、到期日、來源連回原本那筆預約、發放於', () => {
    const markup = html(
      <PurchasesView
        tenant={{ name: '動能體適能', slug: 'dongneng' }}
        purchases={[row]}
        now={now}
      />,
    )
    const out = markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
    expect(out).toContain('補堂 1 堂')
    expect(out).toContain('可使用')
    expect(out).toContain('2026/12/30')
    expect(out).toContain('11/20（五）19:00 一對一重訓 的退回')
    expect(markup).toContain('href="/my-bookings/b9"')
    expect(out).toContain('發放於')
  })
  it('補堂的狀態：可使用／已用完／已過期', () => {
    expect(makeupStatus(row, now)).toBe('usable')
    expect(makeupStatus({ ...row, classesUsed: 1 }, now)).toBe('used')
    expect(makeupStatus(row, new Date('2026-12-30T00:00:00Z'))).toBe('expired')
  })
  it('讀取失敗：顯示失敗，不顯示成沒有紀錄', () => {
    const out = text(
      <PurchasesView tenant={{ name: 'x', slug: 'x' }} purchases="error" now={now} />,
    )
    expect(out).toContain('目前無法取得購課紀錄，請稍後再試')
    expect(out).not.toContain('尚無購買紀錄')
  })
})
