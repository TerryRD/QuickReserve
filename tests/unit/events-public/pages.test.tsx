// @vitest-environment node
// 活動頁、結果頁、公開頁活動區塊：功能開關、讀取失敗、找不到、收款帳號不出現在輸出的 HTML。
// 不連任何資料庫：後端連線與教練團隊查詢都換成假的。
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAdmin, fakeBuilder, type FakeBuilder } from '../helpers/fake-supabase'

vi.mock('server-only', () => ({}))

const h = vi.hoisted(() => ({ enabled: true, admin: null as unknown }))
vi.mock('@/lib/events/flags', () => ({
  get EVENTS_ENABLED() {
    return h.enabled
  },
}))

const createSupabaseAdminClient = vi.fn(() => h.admin)
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseAdminClient: () => createSupabaseAdminClient(),
  createSupabaseServerClient: vi.fn(),
}))

const getTenantBySlug = vi.fn()
vi.mock('@/lib/auth/get-tenant-context', () => ({
  getTenantBySlug: (slug: string) => getTenantBySlug(slug),
}))

vi.mock('@/lib/notify-event', () => ({
  notifyEventTransferReported: vi.fn(),
  notifyEventFull: vi.fn(),
  notifyEventSeatFreed: vi.fn(),
  notifyEventNewSignup: vi.fn(),
}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import EventSignupPage from '@/app/[tenantSlug]/events/[code]/page'
import SignupResultPage, {
  metadata as resultMetadata,
} from '@/app/[tenantSlug]/events/[code]/s/[token]/page'
import PublicEventsSection from '@/app/[tenantSlug]/events/_components/public-events-section'
import { cancelSelfDialogText } from '@/app/[tenantSlug]/events/_lib/copy'

const TENANT = {
  id: 'tenant-1',
  slug: 'demo-wang-coach',
  name: '王教練',
  status: 'active',
  contact_line_id: '@demo-wang',
}
const EVENT_ID = '11111111-2222-4333-8444-555555555555'
const TOKEN = '0123456789abcdef0123456789abcdef'
const ACCOUNT = '012345675678'

const eventRow = {
  id: EVENT_ID,
  code: 'abc123',
  title: '新春桌球體驗營',
  description: '球拍現場提供',
  location: '市民運動中心 3 樓',
  start_at: '2099-12-20T02:00:00Z',
  end_at: '2099-12-20T04:00:00Z',
  capacity: 12,
  max_per_signup: 5,
  waitlist_enabled: true,
  fee: 500,
  payment_method: 'transfer',
  transfer_hold_hours: 24,
  no_refund_days: 3,
  refund_note: '2. 在那之前取消，全額退費。',
  signup_close_at: null,
  status: 'open',
  cancel_reason: null,
  time_changed_at: null,
  signups_purged_at: null,
  // 就算查詢多帶了也不可以漏到畫面上
  account_number: ACCOUNT,
}

type Table = { data?: unknown; count?: number | null; error: unknown }

function builder(result: unknown) {
  const b = fakeBuilder(result) as FakeBuilder & Record<string, ReturnType<typeof vi.fn>>
  for (const m of ['order', 'gt', 'maybeSingle']) b[m] = vi.fn(() => b)
  return b
}

function useAdmin(o: {
  events?: Table
  questions?: Table
  waitlist?: Table
  seats?: { data: unknown; error: unknown }
  get?: { data: unknown; error: unknown }
}) {
  const admin = fakeAdmin(
    {
      events: () => builder(o.events ?? { data: eventRow, error: null }),
      event_questions: () => builder(o.questions ?? { data: [], error: null }),
      event_signups: () => builder(o.waitlist ?? { count: 0, error: null }),
    },
    {
      event_seats_taken: () => builder(o.seats ?? { data: 7, error: null }),
      event_signup_get: () => builder(o.get ?? { data: null, error: null }),
    },
  )
  h.admin = admin
  return admin
}

async function html(p: Promise<ReactElement | null> | ReactElement | null): Promise<string> {
  const el = await p
  return el ? renderToStaticMarkup(el) : ''
}

function signupJson(over: Record<string, unknown> = {}, bank: unknown = null) {
  return {
    signup: {
      id: 's1',
      signup_code: 'B07',
      name: '張小安',
      phone: '0912345678',
      headcount: 1,
      answers: {},
      status: 'awaiting_transfer',
      payment_method: 'transfer',
      amount: 500,
      transfer_last5: null,
      hold_expires_at: '2099-12-01T00:00:00Z',
      paid_at: null,
      cancelled_at: null,
      cancelled_by: null,
      cancel_reason: null,
      refund_state: null,
      refund_marked_at: null,
      created_at: '2026-12-01T00:00:00Z',
      waitlist_position: null,
      ...over,
    },
    event: { ...eventRow, tenant_id: TENANT.id },
    questions: [],
    bank,
    bank_missing: false,
  }
}

const eventParams = { params: Promise.resolve({ tenantSlug: TENANT.slug, code: 'abc123' }) }
const resultParams = (token = TOKEN, code = 'abc123') => ({
  params: Promise.resolve({ tenantSlug: TENANT.slug, code, token }),
})

beforeEach(() => {
  h.enabled = true
  h.admin = null
  createSupabaseAdminClient.mockClear()
  getTenantBySlug.mockReset().mockResolvedValue(TENANT)
})
afterEach(() => vi.restoreAllMocks())

describe('功能開關沒開', () => {
  it('活動頁與結果頁一律找不到，也不查任何資料', async () => {
    h.enabled = false
    await expect(EventSignupPage(eventParams)).rejects.toMatchObject({
      digest: expect.stringContaining('404'),
    })
    await expect(SignupResultPage(resultParams())).rejects.toMatchObject({
      digest: expect.stringContaining('404'),
    })
    expect(getTenantBySlug).not.toHaveBeenCalled()
    expect(createSupabaseAdminClient).not.toHaveBeenCalled()
  })

  it('公開頁只有在開關打開時才放活動區塊（關閉時不查活動）', () => {
    const src = readFileSync(
      path.resolve(__dirname, '../../../src/app/[tenantSlug]/page.tsx'),
      'utf-8',
    )
    expect(src).toMatch(
      /\{EVENTS_ENABLED && \(\s*<Suspense fallback=\{null\}>\s*<PublicEventsSection/,
    )
  })
})

describe('活動頁', () => {
  it('開放報名：活動資訊、剩餘名額、表單；網頁原始碼沒有收款帳號', async () => {
    useAdmin({})
    const out = await html(EventSignupPage(eventParams))
    expect(out).toContain('新春桌球體驗營')
    expect(out).toContain('剩 5 個（共 12 個）')
    expect(out).toContain('送出報名')
    expect(out).toContain('名額替您保留 24 小時')
    expect(out).toContain('LINE：@demo-wang')
    expect(out).not.toContain(ACCOUNT)
    expect(out).not.toContain('account_number')
  })

  it('讀取失敗：顯示「目前無法取得資料」，不顯示額滿或找不到', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    useAdmin({ seats: { data: null, error: { message: 'timeout' } } })
    const out = await html(EventSignupPage(eventParams))
    expect(out).toContain('目前無法取得資料，請稍後再試')
    expect(out).not.toContain('額滿')
    expect(out).not.toContain('找不到這場活動')
  })

  it('查無此筆 →「找不到這場活動」', async () => {
    useAdmin({ events: { data: null, error: null } })
    expect(await html(EventSignupPage(eventParams))).toContain('找不到這場活動')
  })

  it('教練團隊暫停中 → 暫停畫面，不查活動', async () => {
    getTenantBySlug.mockResolvedValue({ ...TENANT, status: 'suspended' })
    expect(await html(EventSignupPage(eventParams))).toContain('服務暫停中')
    expect(createSupabaseAdminClient).not.toHaveBeenCalled()
  })

  it('沒有 LINE → 連到教練的公開頁', async () => {
    getTenantBySlug.mockResolvedValue({ ...TENANT, contact_line_id: null })
    useAdmin({})
    const out = await html(EventSignupPage(eventParams))
    expect(out).toContain('href="/demo-wang-coach"')
    expect(out).toContain('看教練的聯絡方式')
  })
})

describe('結果頁', () => {
  it('不被搜尋引擎收錄、不送出 Referer', () => {
    expect(resultMetadata.robots).toMatchObject({ index: false, follow: false })
    expect(resultMetadata.referrer).toBe('no-referrer')
  })

  it('token 格式不對 → 不呼叫 event_signup_get，顯示找不到這筆報名', async () => {
    const admin = useAdmin({})
    const out = await html(SignupResultPage(resultParams('not-a-token')))
    expect(out).toContain('找不到這筆報名')
    expect(admin.rpc).not.toHaveBeenCalledWith('event_signup_get', expect.anything())
  })

  it('找不到，而這場活動的報名資料已刪除 →「這場活動已結束，報名資料已刪除」', async () => {
    useAdmin({
      events: { data: { ...eventRow, signups_purged_at: '2026-11-01T00:00:00Z' }, error: null },
      get: { data: null, error: { message: 'SIGNUP_NOT_FOUND' } },
    })
    expect(await html(SignupResultPage(resultParams()))).toContain('這場活動已結束，報名資料已刪除')
  })

  it('別場活動的連結套到這個網址 → 找不到這筆報名', async () => {
    useAdmin({ get: { data: signupJson({}, null), error: null } })
    const out = await html(SignupResultPage(resultParams(TOKEN, 'other-code')))
    expect(out).toContain('找不到這筆報名')
    expect(out).not.toContain('B07')
  })

  it('讀取失敗 →「目前無法取得資料」，不是找不到', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    useAdmin({ get: { data: null, error: { message: 'connection reset', code: '08006' } } })
    const out = await html(SignupResultPage(resultParams()))
    expect(out).toContain('目前無法取得資料，請稍後再試')
    expect(out).not.toContain('找不到這筆報名')
  })

  it('轉帳待付款：顯示帳號、報名編號備註、末 5 碼欄位、取消鈕', async () => {
    useAdmin({
      get: {
        data: signupJson(
          {},
          {
            bank_name: '台灣銀行',
            bank_code: '004',
            account_number: ACCOUNT,
            account_name: '王小明',
          },
        ),
        error: null,
      },
    })
    const out = await html(SignupResultPage(resultParams()))
    expect(out).toContain(ACCOUNT)
    expect(out).toContain('轉帳備註請寫：')
    expect(out).toContain('轉出帳號的末 5 碼')
    expect(out).toContain('取消報名')
    expect(out).toContain('之後要查詢或補填，請回到這一頁（建議加入書籤或截圖）')
  })

  it('候補：網頁原始碼沒有收款帳號（bank 是 null）', async () => {
    useAdmin({
      get: { data: signupJson({ status: 'waitlisted', waitlist_position: 2 }, null), error: null },
    })
    const out = await html(SignupResultPage(resultParams()))
    expect(out).toContain('候補中，第 2 順位')
    expect(out).not.toContain(ACCOUNT)
    expect(out).not.toContain('轉帳到這個帳號')
  })
})

// E1：逾期釋出的轉帳報名，結果頁先查名額；額滿或查不到時不顯示收款帳號
describe('結果頁：逾期釋出先查名額', () => {
  const bank = {
    bank_name: '台灣銀行',
    bank_code: '004',
    account_number: ACCOUNT,
    account_name: '王小明',
  }
  const expiredGet = { data: signupJson({ status: 'expired', headcount: 2 }, bank), error: null }

  it('還有名額（12 人上限、已佔 7、這筆 2 人）：顯示帳號與末 5 碼欄位', async () => {
    useAdmin({ get: expiredGet, seats: { data: 7, error: null } })
    const out = await html(SignupResultPage(resultParams()))
    expect(out).toContain('目前還有名額：轉帳後填末 5 碼，就能恢復報名。')
    expect(out).toContain(ACCOUNT)
    expect(out).toContain('轉出帳號的末 5 碼')
  })

  it('剛好額滿（已佔 11、這筆 2 人）：顯示「名額已滿」，網頁原始碼沒有帳號、沒有末 5 碼欄位', async () => {
    useAdmin({ get: expiredGet, seats: { data: 11, error: null } })
    const out = await html(SignupResultPage(resultParams()))
    expect(out).toContain('名額已滿')
    expect(out).toContain('請不要再轉帳。如果您已經轉帳，請聯絡教練處理退費。')
    expect(out).not.toContain(ACCOUNT)
    expect(out).not.toContain('轉帳到這個帳號')
    expect(out).not.toContain('轉出帳號的末 5 碼')
  })

  it('名額讀取失敗：不顯示帳號，請他稍後重新整理（不可當成還有名額）', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    useAdmin({ get: expiredGet, seats: { data: null, error: { message: 'timeout' } } })
    const out = await html(SignupResultPage(resultParams()))
    expect(out).toContain('目前無法確認是否還有名額')
    expect(out).not.toContain(ACCOUNT)
    expect(out).not.toContain('轉出帳號的末 5 碼')
  })

  it('待付款期限內：不查名額，照常顯示帳號', async () => {
    const admin = useAdmin({ get: { data: signupJson({}, bank), error: null } })
    const out = await html(SignupResultPage(resultParams()))
    expect(out).toContain(ACCOUNT)
    expect(admin.rpc).not.toHaveBeenCalledWith('event_seats_taken', expect.anything())
  })
})

// E2：待付款的人自己取消前，先問「已經轉帳了嗎？」
describe('自己取消的確認視窗', () => {
  it('待付款：先問已經轉帳了嗎，已轉帳請先填末 5 碼再聯絡教練', () => {
    const t = cancelSelfDialogText('awaiting_transfer')
    expect(t.title).toBe('已經轉帳了嗎？')
    expect(t.description).toContain('如果您已經轉帳，請先不要取消')
    expect(t.description).toContain('填您轉出帳號的末 5 碼，再聯絡教練處理退費')
    expect(t.confirmLabel).toBe('還沒轉帳，取消報名')
    expect(t.cancelLabel).toBe('已經轉帳，先不取消')
  })

  it('候補、現場付款與免費：維持原本的文字', () => {
    expect(cancelSelfDialogText('waitlisted')).toMatchObject({
      title: '確定要取消候補嗎？',
      confirmLabel: '取消候補',
    })
    expect(cancelSelfDialogText('other')).toMatchObject({
      title: '確定要取消報名嗎？',
      description: '取消後名額會讓給別人，不能復原。',
    })
  })

  it('結果頁把「待付款」傳給取消鈕', () => {
    const src = readFileSync(
      path.resolve(__dirname, '../../../src/app/[tenantSlug]/events/[code]/s/[token]/page.tsx'),
      'utf-8',
    )
    expect(src).toContain("awaitingTransfer={view.status === 'awaiting_transfer'}")
  })
})

describe('公開頁活動區塊', () => {
  it('有活動 → 卡片；網頁原始碼沒有收款帳號', async () => {
    useAdmin({ events: { data: [eventRow], error: null } })
    const out = await html(PublicEventsSection({ tenantId: TENANT.id, tenantSlug: TENANT.slug }))
    expect(out).toContain('新春桌球體驗營')
    expect(out).toContain('剩 5 個名額')
    expect(out).toContain('href="/demo-wang-coach/events/abc123"')
    expect(out).not.toContain(ACCOUNT)
  })

  it('沒有活動 → 整塊不顯示', async () => {
    useAdmin({ events: { data: [], error: null } })
    expect(await html(PublicEventsSection({ tenantId: TENANT.id, tenantSlug: TENANT.slug }))).toBe(
      '',
    )
  })

  it('讀取失敗 → 顯示「目前無法取得資料」，不可當成沒有活動', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    useAdmin({ events: { data: null, error: { message: 'timeout' } } })
    const out = await html(PublicEventsSection({ tenantId: TENANT.id, tenantSlug: TENANT.slug }))
    expect(out).toContain('目前無法取得資料，請稍後再試')
  })
})
