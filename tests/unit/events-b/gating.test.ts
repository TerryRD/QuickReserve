// @vitest-environment node
// 上線開關（EVENTS_ENABLED）與登入保護：
//   - 沒開時：/events 底下每一頁、/settings/payment 一律找不到頁面，而且不先查身分、不查資料
//   - 設定頁四份分頁清單的「收款」只在開關打開時出現
//   - middleware：/events 與 /events/... 要登入；slug 以 events 開頭的公開頁不受影響
import { beforeEach, describe, expect, it, vi } from 'vitest'

// 第一次載入整個頁面模組比較慢；電腦同時在跑別的測試時會超過預設的 5 秒，所以放寬
vi.setConfig({ testTimeout: 20_000 })

const state = vi.hoisted(() => ({ enabled: false }))
const requireTenantMember = vi.fn()

vi.mock('server-only', () => ({}))
vi.mock('@/lib/events/flags', () => ({
  get EVENTS_ENABLED() {
    return state.enabled
  },
}))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND')
  },
  redirect: vi.fn(),
}))
vi.mock('@/lib/auth/get-session', () => ({
  requireTenantMember: () => requireTenantMember(),
  requireTenantOwner: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => ({})),
  createSupabaseAdminClient: vi.fn(),
}))

type PageModule = { default: (props: never) => Promise<unknown> }

const PAGES: Array<{ route: string; load: () => Promise<PageModule>; props: unknown }> = [
  {
    route: '/events',
    load: () => import('@/app/(tenant)/events/page') as Promise<PageModule>,
    props: { searchParams: Promise.resolve({}) },
  },
  {
    route: '/events/new',
    load: () => import('@/app/(tenant)/events/new/page') as Promise<PageModule>,
    props: {},
  },
  {
    route: '/events/[eventId]/edit',
    load: () => import('@/app/(tenant)/events/[eventId]/edit/page') as Promise<PageModule>,
    props: { params: Promise.resolve({ eventId: '11111111-1111-4111-8111-111111111111' }) },
  },
  {
    route: '/settings/payment',
    load: () => import('@/app/(tenant)/settings/payment/page') as Promise<PageModule>,
    props: {},
  },
]

describe('上線開關沒開：頁面一律找不到', () => {
  beforeEach(() => {
    state.enabled = false
    requireTenantMember.mockReset()
  })
  it.each(PAGES)('$route', async ({ load, props }) => {
    const page = (await load()).default
    await expect(page(props as never)).rejects.toThrow('NEXT_NOT_FOUND')
    expect(requireTenantMember).not.toHaveBeenCalled()
  })
})

describe('上線開關打開：先驗身分', () => {
  beforeEach(() => {
    state.enabled = true
    requireTenantMember.mockReset()
  })
  it.each(PAGES)('$route 不是教練團隊成員 → 拒絕', async ({ load, props }) => {
    requireTenantMember.mockRejectedValue(new Error('FORBIDDEN'))
    const page = (await load()).default
    await expect(page(props as never)).rejects.toThrow('FORBIDDEN')
    expect(requireTenantMember).toHaveBeenCalledTimes(1)
  })
  it('/events/[eventId]/edit：網址不是活動 id → 找不到', async () => {
    requireTenantMember.mockResolvedValue({ tenantId: 't', memberId: 'm', role: 'tenant_owner' })
    const page = ((await import('@/app/(tenant)/events/[eventId]/edit/page')) as PageModule).default
    await expect(page({ params: Promise.resolve({ eventId: 'abc' }) } as never)).rejects.toThrow(
      'NEXT_NOT_FOUND',
    )
  })
})

describe('設定頁的分頁清單：「收款」跟著開關', () => {
  const NAV_PAGES = [
    '@/app/(tenant)/settings/profile/page',
    '@/app/(tenant)/settings/notifications/page',
    '@/app/(tenant)/calendar/availability/page',
    '@/app/(tenant)/calendar/rules/page',
  ]
  it.each(NAV_PAGES)('%s 的原始碼：收款那一項包在 EVENTS_ENABLED 裡', async (mod) => {
    const { readFileSync } = await import('node:fs')
    const path = await import('node:path')
    const file = path.resolve(__dirname, '../../../src', mod.replace('@/', '') + '.tsx')
    const src = readFileSync(file, 'utf-8')
    expect(src).toContain(
      "...(EVENTS_ENABLED ? [{ href: '/settings/payment', label: '收款', eng: 'PAYMENT' }] : []),",
    )
    expect(src).toContain("import { EVENTS_ENABLED } from '@/lib/events/flags'")
  })
})

describe('middleware：/events 要登入', () => {
  it.each([
    ['/events', true],
    ['/events/new', true],
    ['/events/abc/edit', true],
    ['/eventsfan', false],
    ['/events-club', false],
  ])('%s → 導到登入頁：%s', async (pathname, redirected) => {
    vi.resetModules()
    const { NextRequest, NextResponse } = await import('next/server')
    vi.doMock('@/lib/supabase/middleware', () => ({
      updateSession: async () => ({ response: NextResponse.next(), user: null }),
    }))
    const { middleware } = await import('@/middleware')
    const res = await middleware(new NextRequest(new URL(pathname, 'http://localhost')))
    const location = res.headers.get('location')
    if (redirected) {
      expect(location).toContain('/login')
      expect(location).toContain(`redirect=${encodeURIComponent(pathname)}`)
    } else {
      expect(location).toBeNull()
    }
  })
})
