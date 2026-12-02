// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { ForbiddenError } from '@/lib/errors'

// 第一次載入整個頁面模組比較慢；電腦同時在跑別的測試時會超過預設的 5 秒，所以放寬
vi.setConfig({ testTimeout: 20_000 })

/**
 * 名單頁 /events/[eventId]：
 *   - 功能開關沒開 → 找不到頁面（連身分都不檢查）
 *   - 不是教練團隊成員 → 拒絕，不建立連線
 *   - 讀取失敗 → 顯示「目前無法取得資料，請稍後再試」，不顯示 0 筆或空名單
 */
vi.mock('server-only', () => ({}))

const flags = vi.hoisted(() => ({ EVENTS_ENABLED: true }))
vi.mock('@/lib/events/flags', () => flags)

class NotFound extends Error {}
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new NotFound()
  },
}))

const requireTenantMember = vi.fn()
vi.mock('@/lib/auth/get-session', () => ({ requireTenantMember: () => requireTenantMember() }))

const createSupabaseServerClient = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => createSupabaseServerClient(),
  createSupabaseAdminClient: vi.fn(),
}))

vi.mock('@/lib/auth/get-tenant-context', () => ({
  getTenantContext: async () => ({ id: 't', slug: 'coach', name: 'n', status: 'active' }),
}))

const loadRoster = vi.fn()
vi.mock('@/app/(tenant)/events/[eventId]/_components/roster-data', () => ({
  loadRoster: (...a: unknown[]) => loadRoster(...a),
}))

const EVENT_ID = '11111111-1111-4111-8111-111111111111'

async function render(eventId = EVENT_ID) {
  const { default: Page } = await import('@/app/(tenant)/events/[eventId]/page')
  return Page({
    params: Promise.resolve({ eventId }),
    searchParams: Promise.resolve({}),
  })
}

beforeEach(() => {
  flags.EVENTS_ENABLED = true
  requireTenantMember.mockReset()
  createSupabaseServerClient.mockReset()
  loadRoster.mockReset()
  vi.resetModules()
})

describe('名單頁的入口檢查', () => {
  it('功能沒開 → 找不到頁面，不檢查身分', async () => {
    flags.EVENTS_ENABLED = false
    await expect(render()).rejects.toBeInstanceOf(NotFound)
    expect(requireTenantMember).not.toHaveBeenCalled()
  })

  it('不是教練團隊成員 → 拒絕，不建立連線', async () => {
    requireTenantMember.mockRejectedValue(new ForbiddenError('需教練/助教身分'))
    await expect(render()).rejects.toBeInstanceOf(ForbiddenError)
    expect(createSupabaseServerClient).not.toHaveBeenCalled()
  })

  it('網址的 id 不是 uuid → 找不到頁面，不建立連線', async () => {
    requireTenantMember.mockResolvedValue({ tenantId: 't', memberId: 'm' })
    await expect(render('nope')).rejects.toBeInstanceOf(NotFound)
    expect(createSupabaseServerClient).not.toHaveBeenCalled()
  })

  it('沒有這場活動 → 找不到頁面', async () => {
    requireTenantMember.mockResolvedValue({ tenantId: 't', memberId: 'm' })
    createSupabaseServerClient.mockResolvedValue({})
    loadRoster.mockResolvedValue({ kind: 'not_found' })
    await expect(render()).rejects.toBeInstanceOf(NotFound)
  })

  it('讀取失敗 → 顯示讀取失敗的訊息，不是 0 筆', async () => {
    requireTenantMember.mockResolvedValue({ tenantId: 't', memberId: 'm' })
    createSupabaseServerClient.mockResolvedValue({})
    loadRoster.mockResolvedValue({ kind: 'error' })
    const html = renderToStaticMarkup((await render()) as ReactElement)
    expect(html).toContain('目前無法取得資料，請稍後再試')
    expect(html).not.toContain('0 筆')
    expect(html).not.toContain('還沒有人報名')
  })
})
