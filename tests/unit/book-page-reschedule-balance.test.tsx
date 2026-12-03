// @vitest-environment node
// 預約確認頁（/book/[slotId]）：改期沿用原預約的堂數，剩餘堂數是 0 也不可以顯示「沒有可用的剩餘堂數」；
// 一般預約沒有堂數時仍然顯示。不連任何資料庫（後端連線換成假的）。
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

type Result = { data: unknown; error: { message: string } | null }

const h = vi.hoisted(() => ({
  queues: {} as Record<string, Result[]>,
  rpc: {} as Record<string, Result>,
  findActivePurchase: vi.fn(),
  guardView: vi.fn(),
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
vi.mock('@/lib/auth/get-session', () => ({
  getSession: async () => ({ userId: 'cust-1' }),
}))
vi.mock('@/lib/purchases-server', () => ({
  findActivePurchaseForBooking: h.findActivePurchase,
}))
vi.mock('@/app/(customer)/my-bookings/customer-booking-data', () => ({
  loadOwnBookingActionView: h.guardView,
}))
// 原預約可以改期（不擋）；這支的各種情況由 customer-booking-rules 自己的測試涵蓋
vi.mock('@/app/(customer)/my-bookings/customer-booking-rules', () => ({
  rescheduleGuardNotice: () => null,
}))
vi.mock('next-safe-action/hooks', () => ({
  useAction: () => ({ execute: vi.fn(), executeAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/app/book/[slotId]/actions', () => ({
  createBookingAction: vi.fn(),
}))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('notFound')
  },
  redirect: () => {
    throw new Error('redirect')
  },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))

import BookConfirmPage from '@/app/book/[slotId]/page'

const SLOT_ID = '11111111-1111-4111-8111-111111111111'
const OLD_BOOKING_ID = '22222222-2222-4222-8222-222222222222'

const text = (el: ReactElement) =>
  renderToStaticMarkup(el)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

function prepare(purchases: unknown[]) {
  const start = new Date(Date.now() + 3 * 24 * 3600 * 1000)
  const end = new Date(start.getTime() + 60 * 60 * 1000)
  h.queues = {
    availability_slots: [
      {
        data: {
          id: SLOT_ID,
          start_at: start.toISOString(),
          end_at: end.toISOString(),
          status: 'available',
          service_id: 'svc-1',
          tenants: { name: '示範桌球教室', slug: 'demo' },
          services: {
            name: '一對一',
            duration_minutes: 60,
            price: null,
            cancel_deadline_hours: 24,
            max_capacity: 1,
          },
        },
        error: null,
      },
    ],
    // 本人在這個時段還沒有預約
    bookings: [{ data: [], error: null }],
    customer_purchases: [{ data: purchases, error: null }],
  }
  h.rpc = {
    slot_taken_count: { data: 0, error: null },
    // 時段沒有被活動擋住（活動擋時段的檢查在名額之後）
    slot_blocked_by_event: { data: false, error: null },
  }
}

async function renderPage(reschedule?: string) {
  return (await BookConfirmPage({
    params: Promise.resolve({ slotId: SLOT_ID }),
    searchParams: Promise.resolve(reschedule ? { reschedule } : {}),
  })) as ReactElement
}

beforeEach(() => {
  h.findActivePurchase.mockReset()
  h.guardView.mockReset()
  h.guardView.mockResolvedValue({})
})

describe('預約確認頁：剩餘堂數是 0', () => {
  it('改期：不顯示「沒有可用的剩餘堂數」，顯示改期確認（沿用原預約的堂數）', async () => {
    h.findActivePurchase.mockResolvedValue(null)
    // 唯一的那筆購買已用完（原預約用掉的那一堂）
    prepare([
      {
        id: 'p1',
        origin: 'purchase',
        approval_status: 'confirmed',
        classes_total: 1,
        classes_used: 1,
        expires_at: null,
        service_packages: { name: '單堂' },
      },
    ])
    const out = text(await renderPage(OLD_BOOKING_ID))
    expect(out).not.toContain('沒有可用的剩餘堂數')
    expect(out).not.toContain('請先購買')
    expect(out).toContain('改期確認')
    // 改期不需要查「有沒有可用的堂數」
    expect(h.findActivePurchase).not.toHaveBeenCalled()
  })

  it('改期：完全沒有任何購買紀錄也一樣（堂數查詢回空）', async () => {
    h.findActivePurchase.mockResolvedValue(null)
    prepare([])
    const out = text(await renderPage(OLD_BOOKING_ID))
    expect(out).not.toContain('沒有可用的剩餘堂數')
    expect(out).toContain('改期確認')
  })

  it('一般預約：沒有可用的堂數時仍顯示「沒有可用的剩餘堂數」與去購買', async () => {
    h.findActivePurchase.mockResolvedValue(null)
    prepare([])
    const out = text(await renderPage())
    expect(out).toContain('沒有可用的剩餘堂數')
    expect(out).toContain('去購買堂數')
    expect(h.findActivePurchase).toHaveBeenCalledTimes(1)
  })

  it('一般預約：有可用的堂數時照常顯示預約確認', async () => {
    h.findActivePurchase.mockResolvedValue({
      id: 'p1',
      approval_status: 'confirmed',
      classes_total: 5,
      classes_used: 1,
      expires_at: null,
    })
    prepare([
      {
        id: 'p1',
        origin: 'purchase',
        approval_status: 'confirmed',
        classes_total: 5,
        classes_used: 1,
        expires_at: null,
        service_packages: { name: '五堂' },
      },
    ])
    const out = text(await renderPage())
    expect(out).not.toContain('沒有可用的剩餘堂數')
    expect(out).toContain('預約確認')
  })
})
