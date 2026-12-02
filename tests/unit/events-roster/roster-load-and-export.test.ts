// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppError } from '@/lib/errors'
import { signupDbRow } from './fixtures'

/**
 * 讀名單（loadRoster）與匯出（/events/[eventId]/export）：
 *   - 先呼叫 event_signups_refresh 再讀；refresh 或任何讀取失敗都是「失敗」，不可回空名單
 *   - 匯出：功能沒開 404、沒登入 401、不是教練團隊成員 403、讀取失敗 500 且不回檔案；成功時不快取
 */
vi.mock('server-only', () => ({}))

const flags = vi.hoisted(() => ({ EVENTS_ENABLED: true }))
vi.mock('@/lib/events/flags', () => flags)

const getSession = vi.fn()
vi.mock('@/lib/auth/get-session', () => ({ getSession: () => getSession() }))

const createSupabaseServerClient = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => createSupabaseServerClient(),
  createSupabaseAdminClient: vi.fn(),
}))

const getTenantEvent = vi.fn()
const listEventQuestions = vi.fn()
const listEventSignups = vi.fn()
vi.mock('@/lib/events/queries', () => ({
  EVENT_READ_FAILED_MESSAGE: '目前無法取得資料，請稍後再試',
  getTenantEvent: (...a: unknown[]) => getTenantEvent(...a),
  listEventQuestions: (...a: unknown[]) => listEventQuestions(...a),
  listEventSignups: (...a: unknown[]) => listEventSignups(...a),
}))

const loadTenantMembers = vi.fn()
vi.mock('@/app/(tenant)/bookings/booking-access', () => ({
  loadTenantMembers: (...a: unknown[]) => loadTenantMembers(...a),
}))

const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '33333333-3333-4333-8333-333333333333'
const NOW = new Date('2026-12-10T04:00:00.000Z')

const order: string[] = []

function eventRow(over: Record<string, unknown> = {}) {
  return {
    id: EVENT_ID,
    tenant_id: TENANT_ID,
    code: 'abc',
    signup_prefix: 'B',
    title: '新春桌球體驗營',
    status: 'open',
    payment_method: 'transfer',
    start_at: '2026-12-20T02:00:00.000Z',
    end_at: '2026-12-20T04:00:00.000Z',
    signups_purged_at: null,
    purge_summary: null,
    ...over,
  }
}

function client(refreshError: { message: string } | null = null) {
  return {
    rpc: vi.fn(async (fn: string) => {
      order.push(fn)
      return { data: refreshError ? null : 0, error: refreshError }
    }),
  }
}

function happyReads() {
  getTenantEvent.mockImplementation(async () => {
    order.push('讀活動')
    return eventRow()
  })
  listEventQuestions.mockResolvedValue([
    { id: 'q1', label: '葷食或素食？', kind: 'single', is_active: false },
  ])
  listEventSignups.mockResolvedValue([
    {
      ...signupDbRow({ status: 'paid', payment_method: 'transfer', amount: 500 }),
      // 就算查詢多帶了這個欄位，也不能出現在匯出檔裡
      access_token: 'deadbeefdeadbeefdeadbeefdeadbeef',
      answers: { q1: '素' },
    },
  ])
  loadTenantMembers.mockResolvedValue([])
}

beforeEach(() => {
  order.length = 0
  flags.EVENTS_ENABLED = true
  getSession.mockReset()
  createSupabaseServerClient.mockReset()
  getTenantEvent.mockReset()
  listEventQuestions.mockReset()
  listEventSignups.mockReset()
  loadTenantMembers.mockReset()
  vi.resetModules()
})

describe('loadRoster', () => {
  async function load() {
    return (await import('@/app/(tenant)/events/[eventId]/_components/roster-data')).loadRoster
  }

  it('先 event_signups_refresh，再讀活動', async () => {
    happyReads()
    const loadRoster = await load()
    const res = await loadRoster(client() as never, TENANT_ID, EVENT_ID, NOW)
    expect(res.kind).toBe('ok')
    expect(order).toEqual(['event_signups_refresh', '讀活動'])
  })

  it('refresh 失敗（原因不明）→ 失敗，不讀名單', async () => {
    happyReads()
    const loadRoster = await load()
    const res = await loadRoster(client({ message: 'timeout' }) as never, TENANT_ID, EVENT_ID, NOW)
    expect(res).toEqual({ kind: 'error' })
    expect(getTenantEvent).not.toHaveBeenCalled()
  })

  it.each(['EVENT_NOT_FOUND', 'NOT_ALLOWED'])('refresh 回 %s → 找不到', async (code) => {
    const loadRoster = await load()
    const res = await loadRoster(client({ message: code }) as never, TENANT_ID, EVENT_ID, NOW)
    expect(res).toEqual({ kind: 'not_found' })
  })

  it('讀名單失敗 → 失敗（不是空名單）', async () => {
    happyReads()
    listEventSignups.mockRejectedValue(new AppError('EVENT_READ_FAILED', '目前無法取得資料'))
    const loadRoster = await load()
    expect(await loadRoster(client() as never, TENANT_ID, EVENT_ID, NOW)).toEqual({
      kind: 'error',
    })
  })

  it('讀成員名稱失敗 → 失敗', async () => {
    happyReads()
    loadTenantMembers.mockRejectedValue(new Error('讀取成員失敗'))
    const loadRoster = await load()
    expect((await loadRoster(client() as never, TENANT_ID, EVENT_ID, NOW)).kind).toBe('error')
  })

  it('活動不是自己教練團隊的 → 找不到', async () => {
    happyReads()
    getTenantEvent.mockResolvedValue(eventRow({ tenant_id: 'other' }))
    const loadRoster = await load()
    expect(await loadRoster(client() as never, TENANT_ID, EVENT_ID, NOW)).toEqual({
      kind: 'not_found',
    })
  })

  it('報名資料已刪除 → 不讀名單，回空陣列（呼叫端看 signups_purged_at 顯示統計）', async () => {
    happyReads()
    getTenantEvent.mockResolvedValue(
      eventRow({ signups_purged_at: '2027-03-20T00:00:00Z', purge_summary: {} }),
    )
    const loadRoster = await load()
    const res = await loadRoster(client() as never, TENANT_ID, EVENT_ID, NOW)
    expect(res.kind).toBe('ok')
    expect(listEventSignups).not.toHaveBeenCalled()
  })

  it('不認得的報名狀態 → 失敗', async () => {
    happyReads()
    listEventSignups.mockResolvedValue([signupDbRow({ status: 'weird' })])
    const loadRoster = await load()
    expect((await loadRoster(client() as never, TENANT_ID, EVENT_ID, NOW)).kind).toBe('error')
  })
})

describe('匯出 route', () => {
  async function get(url = `http://localhost/events/${EVENT_ID}/export`, eventId = EVENT_ID) {
    const { GET } = await import('@/app/(tenant)/events/[eventId]/export/route')
    return GET(new Request(url), { params: Promise.resolve({ eventId }) })
  }

  function member() {
    getSession.mockResolvedValue({
      userId: 'u1',
      role: 'tenant_staff',
      tenantId: TENANT_ID,
      memberId: 'm1',
    })
  }

  it('功能沒開 → 404，不檢查身分', async () => {
    flags.EVENTS_ENABLED = false
    const res = await get()
    expect(res.status).toBe(404)
    expect(getSession).not.toHaveBeenCalled()
  })

  it('沒登入 → 401，不建立連線', async () => {
    getSession.mockResolvedValue(null)
    const res = await get()
    expect(res.status).toBe(401)
    expect(createSupabaseServerClient).not.toHaveBeenCalled()
  })

  it.each(['customer', 'platform_admin'])('%s → 403，不建立連線', async (role) => {
    getSession.mockResolvedValue({ userId: 'u1', role, tenantId: null, memberId: null })
    const res = await get()
    expect(res.status).toBe(403)
    expect(createSupabaseServerClient).not.toHaveBeenCalled()
  })

  it('讀取失敗 → 500 與白話訊息，不是 CSV', async () => {
    member()
    createSupabaseServerClient.mockResolvedValue(client({ message: 'timeout' }))
    const res = await get()
    expect(res.status).toBe(500)
    expect(res.headers.get('Content-Type')).toContain('text/plain')
    expect(res.headers.get('Content-Disposition')).toBeNull()
    expect(await res.text()).toBe('匯出失敗，請稍後再試')
  })

  it('找不到活動 → 404', async () => {
    member()
    createSupabaseServerClient.mockResolvedValue(client({ message: 'EVENT_NOT_FOUND' }))
    expect((await get()).status).toBe(404)
  })

  it('網址的 id 不是 uuid → 404，不建立連線', async () => {
    member()
    const res = await get('http://localhost/events/x/export', 'x')
    expect(res.status).toBe(404)
    expect(createSupabaseServerClient).not.toHaveBeenCalled()
  })

  it('報名資料已刪除 → 410，不回檔案', async () => {
    member()
    createSupabaseServerClient.mockResolvedValue(client())
    happyReads()
    getTenantEvent.mockResolvedValue(eventRow({ signups_purged_at: '2027-03-20T00:00:00Z' }))
    const res = await get()
    expect(res.status).toBe(410)
    expect(res.headers.get('Content-Disposition')).toBeNull()
  })

  it('成功：CSV、BOM、中文檔名標頭、不快取、不含報名連結的隨機字串、停用的題目也有', async () => {
    member()
    createSupabaseServerClient.mockResolvedValue(client())
    happyReads()
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8')
    expect(res.headers.get('Cache-Control')).toContain('no-store')
    const cd = res.headers.get('Content-Disposition')!
    expect(cd).toContain('filename="event-roster-')
    expect(cd).toContain(`filename*=UTF-8''${encodeURIComponent('新春桌球體驗營-報名名單-')}`)
    const buf = new Uint8Array(await res.arrayBuffer())
    // UTF-8 的 BOM
    expect([...buf.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const text = new TextDecoder().decode(buf)
    expect(text).toContain('葷食或素食？')
    expect(text).toContain('素')
    expect(text).not.toContain('deadbeef')
    expect(order[0]).toBe('event_signups_refresh')
  })

  it('篩選：只匯出候補時，已收款的那筆不在檔案裡', async () => {
    member()
    createSupabaseServerClient.mockResolvedValue(client())
    happyReads()
    const res = await get(`http://localhost/events/${EVENT_ID}/export?filter=waitlist`)
    const text = await res.text()
    expect(text.trim().split('\r\n')).toHaveLength(1)
  })
})
