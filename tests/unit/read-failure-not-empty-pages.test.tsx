import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAdmin, fakeBuilder, type FakeBuilder } from './helpers/fake-supabase'

// 第一次載入整個頁面模組比較慢；電腦同時在跑別的測試時會超過預設的 5 秒，所以放寬
vi.setConfig({ testTimeout: 20_000 })

/**
 * 資料庫查詢失敗時不可當成「沒有資料」（全域規則 B6.9）：頁面要丟錯（顯示載入失敗），
 * 不可顯示 0 筆、空清單或「沒有負責人」。
 *   - 學員頁：讀預約失敗
 *   - 固定課規則頁：讀規則失敗
 *   - 平台租戶列表：讀租戶、讀負責人失敗
 * 不連資料庫：連線與身分都換成假的。
 */
const createSupabaseServerClient = vi.fn()
const createSupabaseAdminClient = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => createSupabaseServerClient(),
  createSupabaseAdminClient: () => createSupabaseAdminClient(),
}))
vi.mock('@/lib/auth/get-session', () => ({
  requireTenantMember: async () => ({
    userId: 'u1',
    tenantId: 't1',
    memberId: 'm1',
    role: 'tenant_owner',
  }),
  requirePlatformAdmin: async () => ({ userId: 'admin-1' }),
}))
vi.mock('@/app/(tenant)/customers/block-button', () => ({ default: () => null }))

const DB_ERROR = { message: 'boom', code: 'XX000' }
const ok = (data: unknown) => ({ data, error: null })
const failed = { data: null, error: DB_ERROR }

/** 假查詢多 order、range（fake-supabase 沒有） */
function query(result: unknown): FakeBuilder {
  const b = fakeBuilder(result) as FakeBuilder & Record<'order' | 'range', ReturnType<typeof vi.fn>>
  b.order = vi.fn(() => b)
  b.range = vi.fn(() => b)
  return b
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  createSupabaseServerClient.mockReset()
  createSupabaseAdminClient.mockReset()
})

describe('學員頁：讀預約失敗', () => {
  function setup(bookings: unknown) {
    createSupabaseServerClient.mockResolvedValue(
      fakeAdmin(
        {
          tenant_customers: () =>
            query(
              ok([
                {
                  customer_id: 'c1',
                  is_blocked: false,
                  created_at: '2026-11-01T00:00:00Z',
                  customers: { id: 'c1', display_name: '張小安', phone: '0912000000' },
                },
              ]),
            ),
          customer_purchases: () => query(ok([])),
        },
        // 預約數與近期預約由資料庫函式加總（20261205100200_booking_aggregates.sql）
        {
          tenant_customer_booking_stats: () => query(bookings),
          tenant_customer_recent_bookings: () => query(ok([])),
        },
      ),
    )
  }
  const load = async () =>
    (await import('@/app/(tenant)/customers/page')).default({ searchParams: Promise.resolve({}) })

  it('讀預約失敗 → 丟錯，不顯示每位學員 0 筆', async () => {
    setup(failed)
    await expect(load()).rejects.toThrow('讀取預約失敗')
  })

  it('讀預約成功（0 筆）→ 照常顯示', async () => {
    setup(ok([]))
    await expect(load()).resolves.toBeTruthy()
  })
})

describe('固定課規則頁：讀規則失敗', () => {
  function setup(rules: unknown) {
    createSupabaseServerClient.mockResolvedValue(
      fakeAdmin({
        recurring_rules: () => query(rules),
        availability_slots: () => query(ok([])),
      }),
    )
  }
  const load = async () => (await import('@/app/(tenant)/calendar/rules/page')).default()

  it('讀規則失敗 → 丟錯，不顯示「沒有規則」', async () => {
    setup(failed)
    await expect(load()).rejects.toThrow('讀取固定課規則失敗')
  })

  it('讀規則成功（0 條）→ 照常顯示', async () => {
    setup(ok([]))
    await expect(load()).resolves.toBeTruthy()
  })
})

describe('平台租戶列表：讀租戶、讀負責人失敗', () => {
  /** 頁面本身只驗身分、外框；清單在 Suspense 裡的 TenantsList（不能從 page 檔匯出），從元件樹找出來直接執行 */
  function findByName(node: ReactNode, name: string): ReactElement | null {
    if (Array.isArray(node)) {
      for (const n of node) {
        const hit = findByName(n, name)
        if (hit) return hit
      }
      return null
    }
    if (!isValidElement(node)) return null
    if (typeof node.type === 'function' && node.type.name === name) return node
    return findByName((node.props as { children?: ReactNode }).children, name)
  }

  async function runTenantsList() {
    const page = (await import('@/app/(platform)/platform/tenants/page')).default
    const el = findByName(await page(), 'TenantsList')
    expect(el).not.toBeNull()
    return (el!.type as () => Promise<unknown>)()
  }

  function setup(tenants: unknown, owners: unknown) {
    createSupabaseAdminClient.mockReturnValue(
      fakeAdmin({
        tenants: () => query(tenants),
        tenant_members: () => query(owners),
      }),
    )
  }

  const tenantRow = {
    id: 'tn1',
    slug: 'coach-a',
    name: '教練 A',
    status: 'active',
    created_at: '2026-11-01T00:00:00Z',
  }

  it('讀租戶失敗 → 丟錯，不顯示「沒有租戶」', async () => {
    setup(failed, ok([]))
    await expect(runTenantsList()).rejects.toThrow('讀取租戶失敗')
  })

  it('讀負責人失敗 → 丟錯，不把每個租戶都顯示成「沒有負責人」', async () => {
    setup(ok([tenantRow]), failed)
    await expect(runTenantsList()).rejects.toThrow('讀取負責人失敗')
  })

  it('都讀到 → 照常顯示，負責人對到租戶', async () => {
    setup(
      ok([tenantRow]),
      ok([
        {
          id: 'mem1',
          tenant_id: 'tn1',
          status: 'active',
          invited_email: 'a@example.com',
          user_id: 'u-a',
        },
      ]),
    )
    const el = (await runTenantsList()) as ReactElement<{
      tenants: Array<{ ownerMember: { id: string } | null }>
    }>
    expect(el.props.tenants[0]!.ownerMember?.id).toBe('mem1')
  })

  it('沒有任何租戶 → 不查負責人，顯示空清單', async () => {
    const admin = fakeAdmin({ tenants: () => query(ok([])) })
    createSupabaseAdminClient.mockReturnValue(admin)
    const el = (await runTenantsList()) as ReactElement<{ tenants: unknown[] }>
    expect(el.props.tenants).toEqual([])
    expect(admin.from).not.toHaveBeenCalledWith('tenant_members')
  })
})
