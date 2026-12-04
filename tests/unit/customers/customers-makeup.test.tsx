import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 學員資料顯示補堂（示意圖 M6、計畫 Task 30）：
 * 補堂（customer_purchases.origin = 'makeup'）在剩餘堂數清單顯示「補堂 1 堂」＋服務・到期日＋來源。
 * 不連資料庫：連線與身分都換成假的。
 */
type QueryResult = { data: unknown; error: unknown }

const h = vi.hoisted(() => ({
  purchases: { data: [], error: null } as QueryResult,
  purchaseSelect: '' as string,
  /** 有值時學員清單那一查回這個結果（測讀取失敗用） */
  customers: null as QueryResult | null,
}))

function chain(result: QueryResult) {
  const b: Record<string, unknown> = {}
  for (const m of ['eq', 'order', 'range']) b[m] = () => b
  b.then = (ok: (v: unknown) => unknown, ng: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, ng)
  return b
}

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    from: (table: string) => ({
      select: (cols: string) => {
        if (table === 'tenant_customers') {
          if (h.customers) return chain(h.customers)
          return chain({
            data: [
              {
                customer_id: 'c1',
                is_blocked: false,
                created_at: '2026-11-01T00:00:00Z',
                customers: { id: 'c1', display_name: '張小安', phone: '0912000000' },
              },
            ],
            error: null,
          })
        }
        if (table === 'customer_purchases') {
          h.purchaseSelect = cols
          return chain(h.purchases)
        }
        throw new Error(`測試沒有準備資料表 ${table}`)
      },
    }),
    // 預約數與近期預約改由資料庫函式加總（本測試不看預約，回 0 筆）
    rpc: (name: string) => {
      if (name === 'tenant_customer_booking_stats' || name === 'tenant_customer_recent_bookings')
        return chain({ data: [], error: null })
      throw new Error(`測試沒有準備函式 ${name}`)
    },
  }),
}))
vi.mock('@/lib/auth/get-session', () => ({
  requireTenantMember: async () => ({
    userId: 'u1',
    tenantId: 't1',
    memberId: 'm1',
    role: 'tenant_owner',
  }),
}))
vi.mock('@/app/(tenant)/customers/block-button', () => ({ default: () => null }))

import CustomersPage from '@/app/(tenant)/customers/page'

async function openDrawer() {
  render(await CustomersPage({ searchParams: Promise.resolve({}) }))
  fireEvent.click(screen.getByRole('button', { name: /張小安/ }))
  return screen.getByRole('dialog')
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.customers = null
  h.purchases = {
    data: [
      {
        id: 'mk1',
        customer_id: 'c1',
        classes_total: 1,
        classes_used: 0,
        expires_at: '2026-12-30T15:00:00Z', // 台灣 12/30 23:00
        origin: 'makeup',
        service_packages: null,
        services: { name: '一對一重訓' },
        source_booking: { availability_slots: { start_at: '2026-11-20T11:00:00Z' } },
      },
      {
        id: 'p1',
        customer_id: 'c1',
        classes_total: 10,
        classes_used: 10,
        expires_at: '2026-11-25T15:00:00Z',
        origin: 'purchase',
        service_packages: null,
        services: { name: '一對一重訓' },
        source_booking: null,
      },
    ],
    error: null,
  }
})

describe('學員資料的剩餘堂數：補堂', () => {
  it('查詢多讀辨識補堂的欄位（來源、被退回的預約）', async () => {
    await openDrawer()
    expect(h.purchaseSelect).toContain('origin')
    expect(h.purchaseSelect).toContain('customer_purchases_source_booking_id_fkey')
  })

  it('補堂顯示「補堂 1 堂」、服務・到期日（台灣日期）與來源', async () => {
    const drawer = await openDrawer()
    const name = within(drawer).getByText('補堂 1 堂')
    const card = name.closest('div.rounded-xl')!
    expect(card).toHaveTextContent('一對一重訓 · EXP · 2026-12-30')
    expect(card).toHaveTextContent('來源：11/20 19:00 的退回')
    expect(card).toHaveTextContent('1/1')
  })

  it('一般購買的列不變', async () => {
    const drawer = await openDrawer()
    const card = within(drawer).getByText('一對一重訓 · 10 堂').closest('div.rounded-xl')!
    expect(card).toHaveTextContent('EXP · 2026-11-25')
    expect(card).not.toHaveTextContent('來源')
  })

  it('補堂讀不到來源（被退回的預約）時不顯示來源那一行', async () => {
    h.purchases = {
      data: [
        {
          id: 'mk2',
          customer_id: 'c1',
          classes_total: 1,
          classes_used: 0,
          expires_at: '2026-12-30T15:00:00Z',
          origin: 'makeup',
          service_packages: null,
          services: { name: '一對一重訓' },
          source_booking: null,
        },
      ],
      error: null,
    }
    const drawer = await openDrawer()
    const card = within(drawer).getByText('補堂 1 堂').closest('div.rounded-xl')!
    expect(card).not.toHaveTextContent('來源')
  })

  it('讀取堂數失敗：不當成沒有堂數，整頁顯示讀取失敗', async () => {
    h.purchases = { data: null, error: { message: 'column does not exist' } }
    await expect(CustomersPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      '讀取堂數失敗',
    )
  })

  it('讀取學員清單失敗：不當成沒有學員，整頁顯示讀取失敗', async () => {
    h.customers = { data: null, error: { message: 'boom' } }
    await expect(CustomersPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      '讀取學員失敗',
    )
  })
})
