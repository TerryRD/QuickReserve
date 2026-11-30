// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 6 支排程路由都用最高權限連線做事，所以密鑰檢查必須排在最前面：
 *   1. 沒設 CRON_SECRET 時，帶「Bearer undefined」也要被拒絕
 *   2. 有設但帶錯時要被拒絕
 * 兩種情況都不能建立最高權限連線。
 */
const createSupabaseAdminClient = vi.fn()

// materialize-recurring 引用的 availability-server 開頭 import 'server-only'，
// 這個套件沒裝在 node_modules（由 Next 在建置時處理），測試環境解析不到，所以整個模組 mock 掉。
// 這裡只測密鑰檢查，用不到它的函式。
vi.mock('@/lib/availability-server', () => ({
  fetchActiveTemplate: vi.fn(),
  fetchUnavailableEvents: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseAdminClient: () => createSupabaseAdminClient(),
  createSupabaseServerClient: vi.fn(),
}))

type RouteModule = { GET: (request: Request) => Promise<Response> }

const ROUTES: Array<{ route: string; load: () => Promise<RouteModule> }> = [
  {
    route: '/api/cron/auto-cancel-group-class',
    load: () => import('@/app/api/cron/auto-cancel-group-class/route') as Promise<RouteModule>,
  },
  {
    route: '/api/cron/checkin-reminder',
    load: () => import('@/app/api/cron/checkin-reminder/route') as Promise<RouteModule>,
  },
  {
    route: '/api/cron/daily-reminder',
    load: () => import('@/app/api/cron/daily-reminder/route') as Promise<RouteModule>,
  },
  {
    route: '/api/cron/materialize-recurring',
    load: () => import('@/app/api/cron/materialize-recurring/route') as Promise<RouteModule>,
  },
  {
    route: '/api/cron/pre-event-reminder',
    load: () => import('@/app/api/cron/pre-event-reminder/route') as Promise<RouteModule>,
  },
  {
    route: '/api/cron/weekly-summary',
    load: () => import('@/app/api/cron/weekly-summary/route') as Promise<RouteModule>,
  },
]

function req(route: string, authorization: string): Request {
  return new Request(`http://localhost${route}`, { headers: { authorization } })
}

describe('排程路由：沒通過密鑰檢查就拒絕', () => {
  beforeEach(() => {
    createSupabaseAdminClient.mockReset()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  describe.each(ROUTES)('$route', ({ route, load }) => {
    it('沒設 CRON_SECRET、帶 Bearer undefined → 401，且不建立最高權限連線', async () => {
      vi.stubEnv('CRON_SECRET', undefined)
      const { GET } = await load()

      const res = await GET(req(route, 'Bearer undefined'))
      expect(res.status).toBe(401)
      expect(createSupabaseAdminClient).not.toHaveBeenCalled()
    })

    it('有設 CRON_SECRET 但帶錯 → 401，且不建立最高權限連線', async () => {
      vi.stubEnv('CRON_SECRET', 's3cret')
      const { GET } = await load()

      const res = await GET(req(route, 'Bearer wrong'))
      expect(res.status).toBe(401)
      expect(createSupabaseAdminClient).not.toHaveBeenCalled()
    })
  })
})
