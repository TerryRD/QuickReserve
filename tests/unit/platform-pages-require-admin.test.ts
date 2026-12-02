import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ForbiddenError } from '@/lib/errors'

// 第一次載入整個頁面模組比較慢；電腦同時在跑別的測試時會超過預設的 5 秒，所以放寬
vi.setConfig({ testTimeout: 20_000 })

/**
 * 平台管理頁用最高權限連線查資料（會略過資料庫的列級權限），
 * 所以每一頁都必須「自己先驗身分」再建立連線——不能只靠外層版面。
 *
 * 這裡守住兩件事：
 *   1. 不是平台管理員時，頁面直接拒絕，而且連最高權限連線都不會建立
 *   2. 是平台管理員時，驗身分一定排在建立連線之前
 */
const requirePlatformAdmin = vi.fn()
const createSupabaseAdminClient = vi.fn()

vi.mock('@/lib/auth/get-session', () => ({
  requirePlatformAdmin: () => requirePlatformAdmin(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseAdminClient: () => createSupabaseAdminClient(),
  createSupabaseServerClient: vi.fn(),
}))

type PageModule = { default: (props: never) => Promise<unknown> }

const PAGES: Array<{ route: string; load: () => Promise<PageModule>; props: unknown }> = [
  {
    route: '/platform/dashboard',
    load: () => import('@/app/(platform)/platform/dashboard/page') as Promise<PageModule>,
    props: {},
  },
  {
    route: '/platform/tenants',
    load: () => import('@/app/(platform)/platform/tenants/page') as Promise<PageModule>,
    props: {},
  },
  {
    route: '/platform/tenants/[tenantId]',
    load: () => import('@/app/(platform)/platform/tenants/[tenantId]/page') as Promise<PageModule>,
    props: { params: Promise.resolve({ tenantId: 'tenant-1' }) },
  },
  {
    route: '/platform/bookings',
    load: () => import('@/app/(platform)/platform/bookings/page') as Promise<PageModule>,
    props: { searchParams: Promise.resolve({}) },
  },
]

/** 讓頁面在「驗身分通過、建立連線」之後就停下來，不必模擬整套查詢。 */
class StopAfterClientCreated extends Error {}

describe('平台管理頁：頁面自己先驗身分', () => {
  beforeEach(() => {
    requirePlatformAdmin.mockReset()
    createSupabaseAdminClient.mockReset()
  })

  describe.each(PAGES)('$route', ({ load, props }) => {
    it('不是平台管理員 → 拒絕，且不建立最高權限連線', async () => {
      requirePlatformAdmin.mockRejectedValue(new ForbiddenError('需平台管理員權限'))
      const { default: Page } = await load()

      await expect(Page(props as never)).rejects.toBeInstanceOf(ForbiddenError)
      expect(createSupabaseAdminClient).not.toHaveBeenCalled()
    })

    it('是平台管理員 → 先驗身分，才建立最高權限連線', async () => {
      const order: string[] = []
      requirePlatformAdmin.mockImplementation(async () => {
        order.push('驗身分')
        return { userId: 'admin-1', role: 'platform_admin' }
      })
      createSupabaseAdminClient.mockImplementation(() => {
        order.push('建立連線')
        throw new StopAfterClientCreated()
      })
      const { default: Page } = await load()

      // 有些頁面的查詢寫在子區塊裡（頁面本身不直接建立連線），所以這裡不要求一定會走到建立連線，
      // 只要求：驗身分一定有做，而且排在最前面。
      await Promise.resolve(Page(props as never)).catch((e: unknown) => {
        if (!(e instanceof StopAfterClientCreated)) throw e
      })
      expect(order[0]).toBe('驗身分')
    })
  })
})
