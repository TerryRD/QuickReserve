import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 儀表板（示意圖 M12、計畫 Task 29）：
 * - 「待處理的請假申請」一直都在，放在「待確認預約」上面；有申請／沒有申請／讀取失敗三種狀態
 * - 讀取失敗時不可以顯示 0 筆
 * - 助教只查自己時段的申請
 * - 今日預約的人數用已佔名額（含學員臨時取消）
 * 不連資料庫：連線與身分都換成假的。
 */
type QueryResult = { data: unknown; error: unknown; count?: number | null }
type Call = [string, ...unknown[]]

const h = vi.hoisted(() => ({
  role: 'tenant_owner' as 'tenant_owner' | 'tenant_staff',
  leave: { data: [], error: null, count: 0 } as QueryResult,
  todayBookings: [] as unknown[],
  leaveCalls: [] as Call[],
}))

function chain(result: QueryResult, log?: Call[]) {
  const b: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'neq', 'gte', 'lte', 'lt', 'in', 'order', 'limit']) {
    b[m] = (...args: unknown[]) => {
      log?.push([m, ...args])
      return b
    }
  }
  b.maybeSingle = () => Promise.resolve(result)
  b.then = (ok: (v: unknown) => unknown, ng: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, ng)
  return b
}

function fakeClient() {
  return {
    from: (table: string) => {
      // select 時才決定回什麼（bookings 有三支不同的查詢）
      const pick = (cols: string, opts?: { head?: boolean }): QueryResult => {
        if (table === 'leave_requests') return h.leave
        if (table === 'bookings') {
          if (opts?.head) return { data: null, error: null, count: 1 }
          if (cols.includes('created_at')) {
            return {
              data: [
                {
                  id: 'p1',
                  status: 'pending',
                  created_at: new Date().toISOString(),
                  customers: { display_name: '阿傑' },
                  services: { name: '一對一重訓' },
                  availability_slots: { start_at: '2026-12-08T11:00:00Z' },
                },
              ],
              error: null,
            }
          }
          return { data: h.todayBookings, error: null }
        }
        if (table === 'availability_slots') return { data: null, error: null, count: 3 }
        if (table === 'tenant_customers') return { data: null, error: null, count: 0 }
        if (table === 'tenants') return { data: { description: '介紹' }, error: null }
        throw new Error(`測試沒有準備資料表 ${table}`)
      }
      const log = table === 'leave_requests' ? h.leaveCalls : undefined
      return {
        select: (cols: string, opts?: { head?: boolean }) => {
          log?.push(['select', cols, opts])
          return chain(pick(cols, opts), log)
        },
      }
    },
  }
}

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => fakeClient(),
}))
vi.mock('@/lib/auth/get-session', () => ({
  requireTenantMember: async () => ({
    userId: 'u1',
    tenantId: 't1',
    memberId: 'member-self',
    role: h.role,
  }),
}))

import DashboardContent, { leaveRequestSubtitle } from '@/app/(tenant)/dashboard/dashboard-content'

const LEAVE_ROWS = [
  {
    id: 'lr1',
    booking_id: 'b1',
    created_at: '2026-12-02T01:00:00Z',
    requested_slot: { start_at: '2026-12-05T06:00:00Z' },
    bookings: {
      customers: { display_name: '張小安' },
      services: { name: '一對一重訓' },
      availability_slots: { start_at: '2026-12-03T11:00:00Z' },
    },
  },
  {
    id: 'lr2',
    booking_id: 'b2',
    created_at: '2026-12-02T00:00:00Z',
    requested_slot: null,
    bookings: {
      customers: { display_name: '小美' },
      services: { name: '核心團課' },
      availability_slots: { start_at: '2026-12-05T02:00:00Z' },
    },
  },
]

function todayRow(id: string, status: string, category: string | null, name: string) {
  return {
    id,
    status,
    cancel_category: category,
    customers: { display_name: name },
    services: { name: '核心團課', max_capacity: 4 },
    availability_slots: {
      start_at: new Date(Date.now() + 3600_000).toISOString(),
      end_at: new Date(Date.now() + 7200_000).toISOString(),
    },
  }
}

async function renderDashboard() {
  render(await DashboardContent({ tenantId: 't1', tenantSlug: 'demo' }))
  return screen.getByTestId('leave-requests-card')
}

beforeEach(() => {
  h.role = 'tenant_owner'
  h.leave = { data: LEAVE_ROWS, error: null, count: 2 }
  h.todayBookings = []
  h.leaveCalls = []
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('待處理的請假申請', () => {
  it('有申請：每筆顯示學員、服務・原時段・想改去的時段，右側「請假申請」，點了到明細頁', async () => {
    const card = await renderDashboard()
    expect(within(card).getByText('待處理的請假申請')).toBeInTheDocument()
    expect(within(card).getByText('2 筆')).toBeInTheDocument()

    const first = within(card).getByText('張小安').closest('a')!
    expect(first).toHaveAttribute('href', '/bookings/b1')
    expect(first).toHaveTextContent('一對一重訓 · 12/3 19:00 · 想改到 12/5 14:00')
    expect(within(first).getByText('請假申請')).toBeInTheDocument()

    const second = within(card).getByText('小美').closest('a')!
    expect(second).toHaveAttribute('href', '/bookings/b2')
    expect(second).toHaveTextContent('核心團課 · 12/5 10:00 · 沒有指定想改去的時段')

    expect(within(card).getByRole('link', { name: /查看全部請假申請/ })).toHaveAttribute(
      'href',
      '/bookings?status=leave',
    )
  })

  it('沒有申請：這一塊還在，顯示「目前沒有請假申請」與 0 筆', async () => {
    h.leave = { data: [], error: null, count: 0 }
    const card = await renderDashboard()
    expect(within(card).getByText('目前沒有請假申請')).toBeInTheDocument()
    expect(within(card).getByText('0 筆')).toBeInTheDocument()
    expect(within(card).queryByRole('link', { name: /查看全部請假申請/ })).not.toBeInTheDocument()
  })

  it('讀取失敗：顯示「目前無法取得請假申請，請稍後再試」，不顯示 0 筆', async () => {
    h.leave = { data: null, error: { message: 'boom' }, count: null }
    const card = await renderDashboard()
    expect(within(card).getByText('目前無法取得請假申請，請稍後再試')).toBeInTheDocument()
    expect(card).not.toHaveTextContent('0 筆')
    expect(card).not.toHaveTextContent('目前沒有請假申請')
  })

  it('放在右欄最上面，「待確認預約」之前', async () => {
    const card = await renderDashboard()
    const pending = screen.getByText('待確認預約')
    expect(card.compareDocumentPosition(pending) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('查詢：只查這個租戶審核中的申請；Owner 不限時段', async () => {
    await renderDashboard()
    expect(h.leaveCalls).toContainEqual(['eq', 'tenant_id', 't1'])
    expect(h.leaveCalls).toContainEqual(['eq', 'status', 'pending'])
    expect(h.leaveCalls.some((c) => c[1] === 'bookings.availability_slots.member_id')).toBe(false)
  })

  it('查詢：助教只查自己時段的申請', async () => {
    h.role = 'tenant_staff'
    await renderDashboard()
    expect(h.leaveCalls).toContainEqual([
      'eq',
      'bookings.availability_slots.member_id',
      'member-self',
    ])
  })

  it('一列的小字（純函式）', () => {
    expect(leaveRequestSubtitle(LEAVE_ROWS[0]!)).toBe('一對一重訓 · 12/3 19:00 · 想改到 12/5 14:00')
    expect(leaveRequestSubtitle(LEAVE_ROWS[1]!)).toBe(
      '核心團課 · 12/5 10:00 · 沒有指定想改去的時段',
    )
  })
})

describe('今日預約的人數用已佔名額', () => {
  it('學員臨時取消算進去並標出來，其他已取消的不算', async () => {
    h.todayBookings = [
      todayRow('t1', 'confirmed', null, '阿傑'),
      todayRow('t2', 'cancelled', 'late_cancel', '小安'),
      todayRow('t3', 'cancelled', 'customer', '已取消的人'),
      todayRow('t4', 'completed', null, '已出席的人'),
    ]
    await renderDashboard()
    // 「今日預約」那一塊的標題右側
    expect(screen.getByText('3 堂')).toBeInTheDocument()
    expect(screen.getByText('小安').parentElement!).toHaveTextContent('核心團課 · 學員臨時取消')
    expect(screen.queryByText('已取消的人')).not.toBeInTheDocument()
    expect(screen.getByText('已出席的人')).toBeInTheDocument()
  })
})

describe('待確認保留不變', () => {
  it('「本週待確認」統計與「待確認預約」清單仍在', async () => {
    await renderDashboard()
    expect(screen.getByText('本週待確認')).toBeInTheDocument()
    expect(screen.getByText('待確認預約')).toBeInTheDocument()
    expect(screen.getByText('阿傑')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /查看全部待確認/ })).toHaveAttribute(
      'href',
      '/bookings?status=pending',
    )
  })
})
