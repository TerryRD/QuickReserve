// @vitest-environment node
// 活動報名公開端的四支伺服器動作（src/app/[tenantSlug]/events/[code]/actions.ts）。
// 不連任何資料庫：後端連線一律換成假的，並記錄「有沒有建立、什麼時候建立」。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAdmin, fakeBuilder } from '../helpers/fake-supabase'

vi.mock('server-only', () => ({}))

const h = vi.hoisted(() => ({
  enabled: true,
  order: [] as string[],
  headers: new Headers(),
  admin: null as unknown,
}))

vi.mock('@/lib/events/flags', () => ({
  get EVENTS_ENABLED() {
    return h.enabled
  },
}))

const createSupabaseAdminClient = vi.fn(() => {
  h.order.push('建立連線')
  return h.admin
})
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseAdminClient: () => createSupabaseAdminClient(),
  createSupabaseServerClient: vi.fn(),
}))

vi.mock('next/headers', () => ({
  headers: async () => {
    h.order.push('讀連線位址')
    return h.headers
  },
}))

const revalidatePath = vi.fn()
vi.mock('next/cache', () => ({ revalidatePath: (p: string) => revalidatePath(p) }))

vi.mock('@/lib/events/source-hash', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/events/source-hash')>()
  return {
    ...real,
    signupSourceHash: (ip: string, eventId: string) => {
      h.order.push('算來源雜湊')
      return real.signupSourceHash(ip, eventId)
    },
  }
})

const getTenantBySlug = vi.fn()
vi.mock('@/lib/auth/get-tenant-context', () => ({
  getTenantBySlug: (slug: string) => getTenantBySlug(slug),
}))

const notify = vi.hoisted(() => ({
  transfer: vi.fn(),
  full: vi.fn(),
  seatFreed: vi.fn(),
  newSignup: vi.fn(),
}))
vi.mock('@/lib/notify-event', () => ({
  notifyEventTransferReported: notify.transfer,
  notifyEventFull: notify.full,
  notifyEventSeatFreed: notify.seatFreed,
  notifyEventNewSignup: notify.newSignup,
}))

const notifyAfterSignup = vi.fn()
vi.mock('@/app/[tenantSlug]/events/[code]/signup-notify', async (importOriginal) => {
  const real =
    await importOriginal<typeof import('@/app/[tenantSlug]/events/[code]/signup-notify')>()
  return { ...real, notifyAfterSignup: (...args: unknown[]) => notifyAfterSignup(...args) }
})

import { signupSourceHash } from '@/lib/events/source-hash'
import {
  cancelSelfAction,
  createSignupAction,
  lookupSignupAction,
  reportTransferAction,
} from '@/app/[tenantSlug]/events/[code]/actions'
import { LOOKUP_NOT_FOUND_MESSAGE } from '@/app/[tenantSlug]/events/_lib/copy'

const EVENT_ID = '11111111-2222-4333-8444-555555555555'
const TOKEN = '0123456789abcdef0123456789abcdef'
const PHONE = '0912345678'

function rpcResult(result: unknown) {
  return () => fakeBuilder(result)
}

/** 假的後端連線：rpcs 指定每支函式回什麼 */
function useAdmin(rpcs: Record<string, unknown>, tables: Record<string, unknown> = {}) {
  const admin = fakeAdmin(
    Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, rpcResult(v)])),
    Object.fromEntries(Object.entries(rpcs).map(([k, v]) => [k, rpcResult(v)])),
  )
  h.admin = admin
  return admin
}

function createInput(over: Record<string, unknown> = {}) {
  return {
    tenantSlug: 'demo-wang-coach',
    code: 'abc123',
    eventId: EVENT_ID,
    name: '張小安',
    phone: '0912-345-678',
    headcount: 2,
    answers: {},
    allowWaitlist: false,
    website: '',
    ...over,
  } as Parameters<typeof createSignupAction>[0]
}

const lookupInput = {
  tenantSlug: 'demo-wang-coach',
  code: 'abc123',
  eventId: EVENT_ID,
  phone: PHONE,
  name: '張小安',
}
const reportInput = { tenantSlug: 'demo-wang-coach', code: 'abc123', token: TOKEN, last5: '12345' }
const cancelInput = { tenantSlug: 'demo-wang-coach', code: 'abc123', token: TOKEN }

/** redirect() 丟出的錯誤帶著目的地 */
async function redirectTarget(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (e) {
    const digest = (e as { digest?: string }).digest ?? ''
    if (digest.startsWith('NEXT_REDIRECT')) return digest.split(';')[2] ?? ''
    throw e
  }
  throw new Error('沒有導向')
}

beforeEach(() => {
  h.enabled = true
  h.order = []
  h.headers = new Headers({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' })
  h.admin = null
  createSupabaseAdminClient.mockClear()
  revalidatePath.mockReset()
  getTenantBySlug.mockReset()
  notifyAfterSignup.mockReset().mockResolvedValue(undefined)
  for (const fn of Object.values(notify)) fn.mockReset().mockResolvedValue(undefined)
  vi.stubEnv('CRON_SECRET', 'unit-test-secret')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('①～④ 任何一步不過：不建立後端連線', () => {
  it('送出報名：輸入不合格（電話、姓名、人數、活動 id）', async () => {
    for (const bad of [
      { phone: '02-1234-5678' },
      { name: '   ' },
      { name: '字'.repeat(31) },
      { headcount: 0 },
      { eventId: 'not-a-uuid' },
      { tenantSlug: '../evil' },
    ]) {
      const r = await createSignupAction(createInput(bad))
      expect(r?.validationErrors, JSON.stringify(bad)).toBeDefined()
    }
    expect(createSupabaseAdminClient).not.toHaveBeenCalled()
  })

  it('查詢、填末 5 碼、自己取消：輸入不合格', async () => {
    expect(
      (await lookupSignupAction({ ...lookupInput, phone: '123' }))?.validationErrors,
    ).toBeDefined()
    expect(
      (await reportTransferAction({ ...reportInput, last5: '1234' }))?.validationErrors,
    ).toBeDefined()
    expect(
      (await reportTransferAction({ ...reportInput, last5: '１２３４５' }))?.validationErrors,
    ).toBeDefined()
    expect(
      (await reportTransferAction({ ...reportInput, token: 'xyz' }))?.validationErrors,
    ).toBeDefined()
    expect(
      (await cancelSelfAction({ ...cancelInput, token: TOKEN.toUpperCase() }))?.validationErrors,
    ).toBeDefined()
    expect(createSupabaseAdminClient).not.toHaveBeenCalled()
  })

  it('功能沒開：四支都擋下', async () => {
    h.enabled = false
    const results = [
      await createSignupAction(createInput()),
      await lookupSignupAction(lookupInput),
      await reportTransferAction(reportInput),
      await cancelSelfAction(cancelInput),
    ]
    for (const r of results) expect(r?.serverError).toMatchObject({ code: 'EVENT_NOT_FOUND' })
    expect(createSupabaseAdminClient).not.toHaveBeenCalled()
  })

  it('送出報名：隱藏欄位有值 → 看起來成功，不呼叫任何資料庫函式', async () => {
    const admin = useAdmin({ event_signup_create: { data: TOKEN, error: null } })
    const r = await createSignupAction(createInput({ website: 'http://spam.example' }))
    expect(r?.data).toEqual({ kind: 'submitted' })
    expect(r?.serverError).toBeUndefined()
    expect(createSupabaseAdminClient).not.toHaveBeenCalled()
    expect(admin.rpc).not.toHaveBeenCalled()
    expect(h.order).not.toContain('算來源雜湊')
  })

  it('密鑰沒設定：送出報名與查詢都擋下，回通用錯誤', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubEnv('CRON_SECRET', '')
    const a = await createSignupAction(createInput())
    const b = await lookupSignupAction(lookupInput)
    for (const r of [a, b]) {
      expect(r?.serverError).toMatchObject({ message: '操作失敗，請稍後再試' })
    }
    expect(createSupabaseAdminClient).not.toHaveBeenCalled()
  })

  it('順序：讀連線位址 → 算來源雜湊 → 才建立連線', async () => {
    useAdmin({ event_signup_create: { data: TOKEN, error: null } })
    await redirectTarget(createSignupAction(createInput()))
    expect(h.order).toEqual(['讀連線位址', '算來源雜湊', '建立連線'])

    h.order = []
    useAdmin({ event_signup_find: { data: TOKEN, error: null } })
    await redirectTarget(lookupSignupAction(lookupInput))
    expect(h.order).toEqual(['讀連線位址', '算來源雜湊', '建立連線'])
  })
})

describe('送出報名', () => {
  it('成功 → 導到結果頁；帶正規化後的電話與來源雜湊、第一次一律不同意候補', async () => {
    const admin = useAdmin({ event_signup_create: { data: TOKEN, error: null } })
    const target = await redirectTarget(createSignupAction(createInput()))
    expect(target).toBe(`/demo-wang-coach/events/abc123/s/${TOKEN}`)
    expect(admin.rpc).toHaveBeenCalledWith('event_signup_create', {
      p_event_id: EVENT_ID,
      p_name: '張小安',
      p_phone: PHONE,
      p_headcount: 2,
      p_answers: {},
      p_source_hash: signupSourceHash('203.0.113.9', EVENT_ID),
      p_allow_waitlist: false,
    })
    expect(notifyAfterSignup).toHaveBeenCalledWith(admin, { token: TOKEN, eventId: EVENT_ID })
  })

  it('拿不到連線位址：來源雜湊傳 null（資料庫函式不數次數），不讓大家共用一個額度', async () => {
    h.headers = new Headers()
    const admin = useAdmin({ event_signup_create: { data: TOKEN, error: null } })
    await redirectTarget(createSignupAction(createInput()))
    const args = admin.rpc.mock.calls[0]![1] as { p_source_hash: unknown }
    expect(args.p_source_hash).toBeNull()
  })

  it('查詢我的報名拿不到連線位址：一樣傳 null', async () => {
    h.headers = new Headers()
    const admin = useAdmin({ event_signup_find: { data: TOKEN, error: null } })
    await redirectTarget(lookupSignupAction(lookupInput))
    const args = admin.rpc.mock.calls[0]![1] as { p_source_hash: unknown }
    expect(args.p_source_hash).toBeNull()
  })

  it('剛剛額滿、可以候補 → 回「可以改排候補」（不是成功也不是錯誤），第二次帶 true', async () => {
    const admin = useAdmin(
      {
        event_signup_create: { data: null, error: { message: 'EVENT_FULL_CAN_WAITLIST' } },
        event_seats_taken: { data: 9, error: null },
      },
      { event_signups: { count: 0, error: null } },
    )
    const r = await createSignupAction(createInput())
    expect(r?.data).toEqual({ kind: 'can_waitlist', seatsTaken: 9 })
    expect(r?.serverError).toBeUndefined()
    expect(notifyAfterSignup).not.toHaveBeenCalled()

    useAdmin({ event_signup_create: { data: TOKEN, error: null } })
    await redirectTarget(createSignupAction(createInput({ allowWaitlist: true })))
    const second = (h.admin as typeof admin).rpc.mock.calls[0]![1] as { p_allow_waitlist: boolean }
    expect(second.p_allow_waitlist).toBe(true)
    expect((admin.rpc.mock.calls[0]![1] as { p_allow_waitlist: boolean }).p_allow_waitlist).toBe(
      false,
    )
  })

  it('剛剛額滿、名額讀不到 → 仍然回「可以改排候補」，只是沒有剩餘名額的提示', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    useAdmin({
      event_signup_create: { data: null, error: { message: 'EVENT_FULL_CAN_WAITLIST' } },
      event_seats_taken: { data: null, error: { message: 'timeout' } },
    })
    const r = await createSignupAction(createInput())
    expect(r?.data).toEqual({ kind: 'can_waitlist', seatsTaken: null })
  })

  it('額滿而且不能候補 → 錯誤「剛剛額滿了」', async () => {
    useAdmin(
      {
        event_signup_create: { data: null, error: { message: 'EVENT_FULL' } },
        event_seats_taken: { data: 10, error: null },
      },
      { event_signups: { count: 0, error: null } },
    )
    const r = await createSignupAction(createInput())
    expect(r?.serverError).toMatchObject({
      code: 'EVENT_FULL',
      message: '剛剛額滿了',
      details: { seatsTaken: 10 },
    })
  })

  it('電話重複、頻率限制、回答不對 → 對應的白話訊息', async () => {
    const cases: Array<[string, string]> = [
      ['PHONE_ALREADY_SIGNED', '這支電話已經報名過了'],
      ['TOO_MANY_ATTEMPTS', '送出太頻繁，請稍後再試'],
      ['ANSWER_REQUIRED', '這一題必填'],
      ['SIGNUP_CLOSED', '報名已截止'],
    ]
    for (const [code, message] of cases) {
      useAdmin({ event_signup_create: { data: null, error: { message: code } } })
      const r = await createSignupAction(createInput())
      expect(r?.serverError).toMatchObject({ code, message })
    }
  })

  it('人數超過上限 → 訊息帶這場目前的上限', async () => {
    useAdmin(
      { event_signup_create: { data: null, error: { message: 'HEADCOUNT_INVALID' } } },
      { events: { data: null, error: null } },
    )
    getTenantBySlug.mockResolvedValue({ id: 'tenant-1' })
    // getPublicEventByCode 需要 maybeSingle 與 order；直接換掉後端連線的 from
    const admin = h.admin as ReturnType<typeof fakeAdmin>
    admin.from.mockImplementation((table: string) => {
      const b = fakeBuilder(
        table === 'events'
          ? {
              data: {
                id: EVENT_ID,
                code: 'abc123',
                title: 't',
                description: '',
                location: '',
                start_at: '2099-01-01T00:00:00Z',
                end_at: '2099-01-01T02:00:00Z',
                capacity: 10,
                max_per_signup: 3,
                waitlist_enabled: true,
                fee: 0,
                payment_method: 'free',
                no_refund_days: 3,
                refund_note: '',
                signup_close_at: null,
                status: 'open',
                cancel_reason: null,
                time_changed_at: null,
                signups_purged_at: null,
              },
              error: null,
            }
          : { data: [], error: null },
      ) as ReturnType<typeof fakeBuilder> & Record<string, unknown>
      b.maybeSingle = vi.fn(() => b)
      b.order = vi.fn(() => b)
      return b
    })
    const r = await createSignupAction(createInput({ headcount: 4 }))
    expect(r?.serverError).toMatchObject({
      code: 'HEADCOUNT_INVALID',
      message: '這場活動一次最多報 3 人',
    })
  })

  it('資料庫沒回傳報名連結 → 送出失敗，不導向', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    useAdmin({ event_signup_create: { data: null, error: null } })
    const r = await createSignupAction(createInput())
    expect(r?.serverError).toMatchObject({ message: '送出失敗，請稍後再試' })
  })

  it('通知丟錯不影響：照樣導到結果頁', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    notifyAfterSignup.mockRejectedValue(new Error('push down'))
    useAdmin({ event_signup_create: { data: TOKEN, error: null } })
    const target = await redirectTarget(createSignupAction(createInput()))
    expect(target).toContain(`/s/${TOKEN}`)
  })
})

describe('查詢我的報名', () => {
  it('查到 → 導到結果頁', async () => {
    const admin = useAdmin({ event_signup_find: { data: TOKEN, error: null } })
    const target = await redirectTarget(lookupSignupAction(lookupInput))
    expect(target).toBe(`/demo-wang-coach/events/abc123/s/${TOKEN}`)
    expect(admin.rpc).toHaveBeenCalledWith('event_signup_find', {
      p_event_id: EVENT_ID,
      p_phone: PHONE,
      p_name: '張小安',
      p_source_hash: signupSourceHash('203.0.113.9', EVENT_ID),
    })
  })

  it('回 null、回找不到、活動不存在：畫面拿到的是同一個結果，而且不含任何報名內容', async () => {
    const outcomes = []
    for (const res of [
      { data: null, error: null },
      { data: null, error: { message: 'SIGNUP_NOT_FOUND' } },
      { data: null, error: { message: 'EVENT_NOT_FOUND' } },
    ]) {
      useAdmin({ event_signup_find: res })
      outcomes.push(await lookupSignupAction(lookupInput))
    }
    for (const r of outcomes) {
      expect(r).toEqual(outcomes[0])
      expect(r?.data).toBeUndefined()
      expect(r?.serverError).toMatchObject({ message: LOOKUP_NOT_FOUND_MESSAGE })
      const text = JSON.stringify(r)
      expect(text).not.toContain(PHONE)
      expect(text).not.toContain('張小安')
      expect(text).not.toContain(TOKEN)
    }
  })

  it('查太多次 → 送出太頻繁', async () => {
    useAdmin({ event_signup_find: { data: null, error: { message: 'TOO_MANY_ATTEMPTS' } } })
    const r = await lookupSignupAction(lookupInput)
    expect(r?.serverError).toMatchObject({ message: '送出太頻繁，請稍後再試' })
  })
})

describe('填末 5 碼', () => {
  const ok = {
    status: 'transfer_reported',
    event_id: EVENT_ID,
    tenant_id: 'tenant-1',
    event_title: '新春桌球體驗營',
    signup_code: 'B07',
    name: '張小安',
  }

  it('第一次填 → 通知教練，並重新整理結果頁', async () => {
    useAdmin({ event_signup_report_transfer: { data: { ...ok, first_report: true }, error: null } })
    const r = await reportTransferAction(reportInput)
    expect(r?.data).toEqual({ ok: true })
    expect(notify.transfer).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      tenantId: 'tenant-1',
      eventTitle: '新春桌球體驗營',
      signupName: '張小安',
      signupCode: 'B07',
      last5: '12345',
    })
    expect(revalidatePath).toHaveBeenCalledWith(`/demo-wang-coach/events/abc123/s/${TOKEN}`)
  })

  it('改末 5 碼（不是第一次）→ 不通知', async () => {
    useAdmin({
      event_signup_report_transfer: { data: { ...ok, first_report: false }, error: null },
    })
    await reportTransferAction(reportInput)
    expect(notify.transfer).not.toHaveBeenCalled()
  })

  it('通知丟錯不影響結果', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    notify.transfer.mockRejectedValue(new Error('push down'))
    useAdmin({ event_signup_report_transfer: { data: { ...ok, first_report: true }, error: null } })
    const r = await reportTransferAction(reportInput)
    expect(r?.data).toEqual({ ok: true })
    await new Promise((r2) => setTimeout(r2, 0))
  })

  it('過期而且額滿、已收款 → 白話訊息', async () => {
    for (const [code, message] of [
      ['HOLD_EXPIRED_FULL', '名額已釋出，目前已額滿。如果您已經轉帳，請直接聯絡教練'],
      ['ALREADY_PAID', '教練已經確認收款，不能再修改'],
    ]) {
      useAdmin({ event_signup_report_transfer: { data: null, error: { message: code } } })
      const r = await reportTransferAction(reportInput)
      expect(r?.serverError).toMatchObject({ message })
    }
  })
})

describe('自己取消', () => {
  const base = { event_id: EVENT_ID, tenant_id: 'tenant-1', event_title: '新春桌球體驗營' }

  it('空出名額而且有人候補 → 通知「活動有空位」', async () => {
    useAdmin({
      event_signup_cancel_self: {
        data: { ...base, freed_seats: 2, waitlist_count: 3 },
        error: null,
      },
    })
    const r = await cancelSelfAction(cancelInput)
    expect(r?.data).toEqual({ ok: true })
    expect(notify.seatFreed).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      tenantId: 'tenant-1',
      eventTitle: '新春桌球體驗營',
      freedSeats: 2,
      waitlistCount: 3,
    })
  })

  it('沒有空出名額，或沒有人候補 → 不通知', async () => {
    for (const r of [
      { freed_seats: 0, waitlist_count: 3 },
      { freed_seats: 2, waitlist_count: 0 },
    ]) {
      useAdmin({ event_signup_cancel_self: { data: { ...base, ...r }, error: null } })
      await cancelSelfAction(cancelInput)
    }
    expect(notify.seatFreed).not.toHaveBeenCalled()
  })

  it('已填末 5 碼 → 要聯絡教練', async () => {
    useAdmin({ event_signup_cancel_self: { data: null, error: { message: 'CANCEL_NEEDS_COACH' } } })
    const r = await cancelSelfAction(cancelInput)
    expect(r?.serverError).toMatchObject({ message: '已付款的報名要取消，請聯絡教練' })
  })
})

describe('紀錄不含個資', () => {
  it('動作失敗時 console.error 的參數不含報名連結、電話、來源雜湊、連線位址', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const hash = signupSourceHash('203.0.113.9', EVENT_ID)
    useAdmin({
      event_signup_create: { data: null, error: { message: 'unexpected failure' } },
      event_signup_find: { data: null, error: { message: 'unexpected failure' } },
      event_signup_report_transfer: { data: null, error: { message: 'unexpected failure' } },
      event_signup_cancel_self: { data: null, error: { message: 'unexpected failure' } },
    })
    await createSignupAction(createInput())
    await lookupSignupAction(lookupInput)
    await reportTransferAction(reportInput)
    await cancelSelfAction(cancelInput)
    vi.stubEnv('CRON_SECRET', '')
    await createSignupAction(createInput())

    expect(spy).toHaveBeenCalled()
    const logged = JSON.stringify(spy.mock.calls)
    for (const secret of [TOKEN, PHONE, '0912-345-678', '203.0.113.9', hash.slice(0, 16)]) {
      expect(logged).not.toContain(secret)
    }
  })
})
