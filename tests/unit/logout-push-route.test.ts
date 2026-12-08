// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 登出與推播訂閱（共用裝置換人登入）：
 *   - 登出：帶了這台裝置的 endpoint 就先刪掉「目前登入者」的那筆訂閱再登出；沒帶只登出；刪失敗照樣登出
 *   - 訂閱 POST：同 endpoint 原本掛在別人名下 → 先拿掉別人的，再掛到目前登入者（不再 500）
 *   - 訂閱 GET：以伺服器端是否屬於目前登入者回答「已啟用」；查詢失敗回 500，不冒充 false
 */
const { createSupabaseServerClient, createSupabaseAdminClient } = vi.hoisted(() => ({
  createSupabaseServerClient: vi.fn(),
  createSupabaseAdminClient: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => createSupabaseServerClient(),
  createSupabaseAdminClient: () => createSupabaseAdminClient(),
}))

import { POST as logout } from '@/app/api/logout/route'
import { GET as subscribedGet, POST as subscribePost } from '@/app/api/push/subscribe/route'
import { NextRequest } from 'next/server'

type Call = {
  table: string
  op: string
  filters: Array<[string, string, unknown]>
  values?: unknown
}

/** 可串接的假查詢：記下 table／動作／條件，await 時回 result。 */
function fakeClient(opts: {
  user?: { id: string } | null
  results?: Partial<Record<string, { data?: unknown; error: { message: string } | null }>>
}) {
  const calls: Call[] = []
  const signOut = vi.fn(async () => ({ error: null }))
  const client = {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: opts.user ?? null } })),
      signOut,
    },
    from: vi.fn((table: string) => {
      const call: Call = { table, op: '', filters: [] }
      calls.push(call)
      const result = () => opts.results?.[`${table}.${call.op}`] ?? { data: null, error: null }
      const b: Record<string, unknown> = {}
      for (const op of ['delete', 'select']) {
        b[op] = vi.fn(() => {
          call.op = op
          return b
        })
      }
      b.upsert = vi.fn((values: unknown) => {
        call.op = 'upsert'
        call.values = values
        return b
      })
      for (const f of ['eq', 'neq']) {
        b[f] = vi.fn((col: string, val: unknown) => {
          call.filters.push([f, col, val])
          return b
        })
      }
      b.maybeSingle = vi.fn(async () => result())
      b.then = (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
        Promise.resolve(result()).then(onF, onR)
      return b
    }),
  }
  return { client, calls, signOut }
}

const ENDPOINT = 'https://push.example.com/send/abc'

function logoutRequest(endpoint?: string) {
  const body = new FormData()
  if (endpoint !== undefined) body.set('endpoint', endpoint)
  return new Request('https://qr.example.com/api/logout', { method: 'POST', body })
}

function subscribeRequest() {
  return new NextRequest('https://qr.example.com/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'user-agent': 'test-ua' },
    body: JSON.stringify({ endpoint: ENDPOINT, keys: { p256dh: 'p', auth: 'a' } }),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('POST /api/logout', () => {
  it('帶 endpoint：先刪目前登入者這台裝置的訂閱，再登出並導回登入頁', async () => {
    const { client, calls, signOut } = fakeClient({ user: { id: 'coach-1' } })
    createSupabaseServerClient.mockResolvedValue(client)

    const res = await logout(logoutRequest(ENDPOINT))

    const del = calls.find((c) => c.table === 'push_subscriptions' && c.op === 'delete')
    expect(del?.filters).toEqual([
      ['eq', 'user_id', 'coach-1'],
      ['eq', 'endpoint', ENDPOINT],
    ])
    expect(signOut).toHaveBeenCalledTimes(1)
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('https://qr.example.com/login')
  })

  it('沒帶 endpoint（沒訂閱或沒 JS）：不碰訂閱，只登出', async () => {
    const { client, calls, signOut } = fakeClient({ user: { id: 'coach-1' } })
    createSupabaseServerClient.mockResolvedValue(client)

    await logout(logoutRequest())
    await logout(logoutRequest(''))

    expect(calls).toHaveLength(0)
    expect(signOut).toHaveBeenCalledTimes(2)
  })

  it('刪除失敗也照樣登出', async () => {
    const { client, signOut } = fakeClient({
      user: { id: 'coach-1' },
      results: { 'push_subscriptions.delete': { error: { message: 'boom' } } },
    })
    createSupabaseServerClient.mockResolvedValue(client)

    const res = await logout(logoutRequest(ENDPOINT))

    expect(signOut).toHaveBeenCalledTimes(1)
    expect(res.status).toBe(303)
  })

  it('已經沒有登入身分：不刪訂閱，照樣登出', async () => {
    const { client, calls, signOut } = fakeClient({ user: null })
    createSupabaseServerClient.mockResolvedValue(client)

    await logout(logoutRequest(ENDPOINT))

    expect(calls).toHaveLength(0)
    expect(signOut).toHaveBeenCalledTimes(1)
  })
})

describe('POST /api/push/subscribe', () => {
  it('同 endpoint 掛在別人名下：先拿掉別人的（只限同 endpoint、非自己），再掛到目前登入者', async () => {
    const user = fakeClient({ user: { id: 'student-2' } })
    const admin = fakeClient({})
    createSupabaseServerClient.mockResolvedValue(user.client)
    createSupabaseAdminClient.mockReturnValue(admin.client)

    const res = await subscribePost(subscribeRequest())

    expect(res.status).toBe(200)
    expect(admin.calls).toEqual([
      {
        table: 'push_subscriptions',
        op: 'delete',
        filters: [
          ['eq', 'endpoint', ENDPOINT],
          ['neq', 'user_id', 'student-2'],
        ],
      },
    ])
    const upsert = user.calls.find((c) => c.table === 'push_subscriptions' && c.op === 'upsert')
    expect(upsert?.values).toMatchObject({ user_id: 'student-2', endpoint: ENDPOINT })
  })

  it('拿掉別人那筆失敗：回錯誤、不掛訂閱', async () => {
    const user = fakeClient({ user: { id: 'student-2' } })
    const admin = fakeClient({
      results: { 'push_subscriptions.delete': { error: { message: 'boom' } } },
    })
    createSupabaseServerClient.mockResolvedValue(user.client)
    createSupabaseAdminClient.mockReturnValue(admin.client)

    const res = await subscribePost(subscribeRequest())

    expect(res.status).toBe(500)
    expect(user.calls.some((c) => c.op === 'upsert')).toBe(false)
  })

  it('未登入：401，不碰資料', async () => {
    const user = fakeClient({ user: null })
    createSupabaseServerClient.mockResolvedValue(user.client)

    const res = await subscribePost(subscribeRequest())

    expect(res.status).toBe(401)
    expect(createSupabaseAdminClient).not.toHaveBeenCalled()
  })
})

describe('GET /api/push/subscribe', () => {
  const getRequest = (endpoint?: string) =>
    new NextRequest(
      `https://qr.example.com/api/push/subscribe${endpoint ? `?endpoint=${encodeURIComponent(endpoint)}` : ''}`,
    )

  it('這台裝置的訂閱屬於目前登入者 → subscribed: true', async () => {
    const user = fakeClient({
      user: { id: 'coach-1' },
      results: { 'push_subscriptions.select': { data: { id: 's1' }, error: null } },
    })
    createSupabaseServerClient.mockResolvedValue(user.client)

    const res = await subscribedGet(getRequest(ENDPOINT))

    expect(await res.json()).toEqual({ subscribed: true })
    expect(user.calls[0]?.filters).toEqual([
      ['eq', 'user_id', 'coach-1'],
      ['eq', 'endpoint', ENDPOINT],
    ])
  })

  it('瀏覽器有訂閱但不屬於目前登入者 → subscribed: false', async () => {
    const user = fakeClient({ user: { id: 'student-2' } })
    createSupabaseServerClient.mockResolvedValue(user.client)

    const res = await subscribedGet(getRequest(ENDPOINT))

    expect(await res.json()).toEqual({ subscribed: false })
  })

  it('查詢失敗 → 500，不冒充 false', async () => {
    const user = fakeClient({
      user: { id: 'coach-1' },
      results: { 'push_subscriptions.select': { error: { message: 'boom' } } },
    })
    createSupabaseServerClient.mockResolvedValue(user.client)

    const res = await subscribedGet(getRequest(ENDPOINT))

    expect(res.status).toBe(500)
  })

  it('沒帶 endpoint → 400；未登入 → 401', async () => {
    const authed = fakeClient({ user: { id: 'coach-1' } })
    createSupabaseServerClient.mockResolvedValue(authed.client)
    expect((await subscribedGet(getRequest())).status).toBe(400)

    const anon = fakeClient({ user: null })
    createSupabaseServerClient.mockResolvedValue(anon.client)
    expect((await subscribedGet(getRequest(ENDPOINT))).status).toBe(401)
  })
})
