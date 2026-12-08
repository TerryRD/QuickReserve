import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAdmin, fakeBuilder, type FakeBuilder } from '../helpers/fake-supabase'

// 第一次載入整個頁面模組比較慢；電腦同時在跑別的測試時會超過預設的 5 秒，所以放寬
vi.setConfig({ testTimeout: 20_000 })

/**
 * 學員頁的預約數、最後上課、近期預約改由資料庫函式加總（20261205100200_booking_aggregates.sql）：
 *   - 呼叫 tenant_customer_booking_stats、tenant_customer_recent_bookings（近期預約每人 10 筆），分頁讀到底
 *   - 畫面不變：預約數、最後上課（台灣日期的月/日）、近期預約的時間、狀態、服務名稱照舊
 *   - 任一函式讀取失敗（含資料庫還沒有函式）→ 整頁顯示讀取失敗，不顯示 0 筆
 * 不連資料庫：連線與身分都換成假的。
 */
const createSupabaseServerClient = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => createSupabaseServerClient(),
}))
vi.mock('@/lib/auth/get-session', () => ({
  requireTenantMember: async () => ({
    userId: 'u1',
    tenantId: 't1',
    memberId: 'm1',
    role: 'tenant_staff',
  }),
}))
vi.mock('@/app/(tenant)/customers/block-button', () => ({ default: () => null }))

import CustomersPage from '@/app/(tenant)/customers/page'

type Builder = FakeBuilder & Record<'order' | 'range', ReturnType<typeof vi.fn>>
const ok = (data: unknown) => ({ data, error: null })

/** 每次呼叫依序回 pages 的下一頁（用完回空頁）；記下每一次的 builder */
function paged(pages: unknown[], builders: Builder[]) {
  let n = 0
  return () => {
    const b = fakeBuilder(pages[n++] ?? ok([])) as Builder
    b.order = vi.fn(() => b)
    b.range = vi.fn(() => b)
    builders.push(b)
    return b
  }
}

const customerRow = (id: string, name: string) => ({
  customer_id: id,
  is_blocked: false,
  created_at: '2026-11-01T00:00:00Z',
  customers: { id, display_name: name, phone: null },
})

function setup(opts: { stats?: unknown[]; recent?: unknown[] }) {
  const statsB: Builder[] = []
  const recentB: Builder[] = []
  const admin = fakeAdmin(
    {
      tenant_customers: paged([ok([customerRow('c1', '張小安'), customerRow('c2', '李小明')])], []),
      customer_purchases: paged([ok([])], []),
    },
    {
      tenant_customer_booking_stats: paged(opts.stats ?? [], statsB),
      tenant_customer_recent_bookings: paged(opts.recent ?? [], recentB),
    },
  )
  createSupabaseServerClient.mockResolvedValue(admin)
  return { admin, statsB, recentB }
}

const recentRow = (
  customerId: string,
  rn: number,
  o: Partial<{ status: string; service_name: string | null; start_at: string | null }> = {},
) => ({
  customer_id: customerId,
  booking_id: `${customerId}-b${rn}`,
  status: o.status ?? 'confirmed',
  service_name: o.service_name === undefined ? '一對一重訓' : o.service_name,
  start_at: o.start_at === undefined ? '2026-11-20T11:00:00Z' : o.start_at,
  created_at: '2026-11-02T03:00:00Z',
  rn,
})

async function renderPage() {
  render(await CustomersPage({ searchParams: Promise.resolve({}) }))
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  createSupabaseServerClient.mockReset()
})

describe('學員頁：預約數與近期預約由資料庫加總', () => {
  it('呼叫兩支函式：帶團隊 id、近期預約每人 10 筆；依學員（與名次）排序、從第 0 筆分頁', async () => {
    const { admin, statsB, recentB } = setup({})
    await renderPage()
    expect(admin.rpc).toHaveBeenCalledWith('tenant_customer_booking_stats', { p_tenant_id: 't1' })
    expect(admin.rpc).toHaveBeenCalledWith('tenant_customer_recent_bookings', {
      p_tenant_id: 't1',
      p_limit: 10,
    })
    expect(statsB[0]!.order.mock.calls).toEqual([['customer_id']])
    expect(recentB[0]!.order.mock.calls).toEqual([['customer_id'], ['rn']])
    expect(statsB[0]!.range).toHaveBeenCalledWith(0, 999)
    expect(recentB[0]!.range).toHaveBeenCalledWith(0, 999)
    // 不再把整個團隊的預約讀回來
    expect(admin.from).not.toHaveBeenCalledWith('bookings')
  })

  it('預約數、最後上課（台灣日期 月/日）照函式結果；沒有預約的學員是 0 與「—」', async () => {
    setup({
      // 2026-12-31T17:00Z ＝ 台灣 2027/01/01 01:00
      stats: [ok([{ customer_id: 'c1', total_bookings: 7, last_seen_at: '2026-12-31T17:00:00Z' }])],
    })
    await renderPage()
    const row1 = screen.getByRole('button', { name: /張小安/ })
    expect(row1).toHaveTextContent('7')
    expect(row1).toHaveTextContent('01/01')
    const row2 = screen.getByRole('button', { name: /李小明/ })
    expect(row2).toHaveTextContent('0')
    expect(row2).toHaveTextContent('—')
  })

  it('學員超過 1000 位：統計讀到第二頁，第 1001 位的數字也有', async () => {
    const many = Array.from({ length: 1000 }, (_, i) => ({
      customer_id: `x${i}`,
      total_bookings: 1,
      last_seen_at: '2026-11-01T00:00:00Z',
    }))
    const { statsB } = setup({
      stats: [
        ok(many),
        ok([{ customer_id: 'c2', total_bookings: 3, last_seen_at: '2026-11-05T00:00:00Z' }]),
      ],
    })
    await renderPage()
    expect(statsB).toHaveLength(2)
    expect(statsB[1]!.range).toHaveBeenCalledWith(1000, 1999)
    expect(screen.getByRole('button', { name: /李小明/ })).toHaveTextContent('3')
  })

  it('近期預約：照函式排好的順序；沒有時段用建立時間；狀態不在五種內顯示待確認；沒有服務名稱顯示「—」', async () => {
    setup({
      stats: [ok([{ customer_id: 'c1', total_bookings: 3, last_seen_at: '2026-11-20T11:00:00Z' }])],
      recent: [
        ok([
          recentRow('c1', 1),
          recentRow('c1', 2, { start_at: null, status: 'weird', service_name: null }),
          recentRow('c1', 3, { status: 'cancelled' }),
        ]),
      ],
    })
    await renderPage()
    fireEvent.click(screen.getByRole('button', { name: /張小安/ }))
    const drawer = screen.getByRole('dialog')
    // 三筆的狀態依序：已確認、（不在五種內 → 待確認）、已取消
    const badges = ['已確認', '待確認', '已取消'].map((label) =>
      drawer.textContent!.indexOf(within(drawer).getByText(label).textContent!),
    )
    expect(badges.every((i) => i >= 0)).toBe(true)
    expect([...badges].sort((a, b) => a - b)).toEqual(badges)
    // 第 2 筆沒有服務名稱 → 「—」
    expect(within(drawer).getAllByText('一對一重訓')).toHaveLength(2)
    const second = within(drawer).getByText('11/02 11:00').parentElement!.parentElement!
    expect(second).toHaveTextContent('—')
    expect(second).toHaveTextContent('待確認')
    // 第 1 筆：11/20 19:00（台灣）；第 2 筆沒有時段，用建立時間 11/02 11:00
    expect(drawer).toHaveTextContent('11/20 19:00')
    expect(drawer).toHaveTextContent('11/02 11:00')
    expect(drawer.textContent!.indexOf('11/20 19:00')).toBeLessThan(
      drawer.textContent!.indexOf('11/02 11:00'),
    )
  })

  it.each([
    ['預約數那支失敗', { stats: [{ data: null, error: { message: 'boom' } }] }],
    [
      '近期預約那支失敗（資料庫還沒有函式）',
      { recent: [{ data: null, error: { code: 'PGRST202', message: 'not found' } }] },
    ],
    [
      '預約數第二頁失敗',
      {
        stats: [
          ok(
            Array.from({ length: 1000 }, (_, i) => ({
              customer_id: `x${i}`,
              total_bookings: 1,
              last_seen_at: '2026-11-01T00:00:00Z',
            })),
          ),
          { data: null, error: { message: 'boom' } },
        ],
      },
    ],
  ])('%s → 整頁顯示讀取失敗，不顯示 0 筆', async (_name, opts) => {
    setup(opts)
    await expect(CustomersPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      '讀取預約失敗',
    )
  })
})
