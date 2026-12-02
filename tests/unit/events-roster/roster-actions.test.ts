// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ForbiddenError } from '@/lib/errors'
import { CANCEL_REASON_MAX } from '@/lib/events/event-terms'

/**
 * 名單頁的伺服器動作：
 *   1. 先檢查輸入（原因必填、長度、id 格式），不合格時連身分檢查與連線都不做
 *   2. 一律先要求登入的教練團隊成員，再建立連線
 *   3. 資料庫的拒絕轉成白話訊息（含 OVER_CAPACITY 的代碼讓畫面跳確認）；失敗不 revalidate、不回成功
 *   4. 取消報名後，要不要發「活動有空位」以資料庫函式的回傳為準
 */
const order: string[] = []
const requireTenantMember = vi.fn()
const createSupabaseServerClient = vi.fn()
const revalidatePath = vi.fn()
const notifyEventSeatFreed = vi.fn()

vi.mock('@/lib/auth/get-session', () => ({
  requireTenantMember: () => requireTenantMember(),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => createSupabaseServerClient(),
  createSupabaseAdminClient: vi.fn(),
}))
vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
}))
vi.mock('@/lib/notify-event', () => ({
  notifyEventSeatFreed: (...args: unknown[]) => notifyEventSeatFreed(...args),
}))

const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const SIGNUP_ID = '22222222-2222-4222-8222-222222222222'
const TENANT_ID = '33333333-3333-4333-8333-333333333333'

type DbResult = { data: unknown; error: { message: string } | null }

function fakeClient(rpcResult: DbResult, updateResult: DbResult = { data: [], error: null }) {
  const rpc = vi.fn(async () => rpcResult)
  const chain = {
    update: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    select: vi.fn(async () => updateResult),
  }
  const from = vi.fn(() => chain)
  return { rpc, from, chain }
}

function asMember() {
  requireTenantMember.mockImplementation(async () => {
    order.push('驗身分')
    return { userId: 'u1', tenantId: TENANT_ID, memberId: 'm1', role: 'tenant_staff' }
  })
}

function withClient(client: ReturnType<typeof fakeClient>) {
  createSupabaseServerClient.mockImplementation(async () => {
    order.push('建立連線')
    return client
  })
}

async function load() {
  return import('@/app/(tenant)/events/[eventId]/roster-actions')
}

beforeEach(() => {
  order.length = 0
  requireTenantMember.mockReset()
  createSupabaseServerClient.mockReset()
  revalidatePath.mockReset()
  notifyEventSeatFreed.mockReset()
})

describe('輸入檢查排在最前面', () => {
  it.each([
    ['空白', '   '],
    ['只有換行與全形空白', '\n　\n'],
    ['超過上限', 'a'.repeat(CANCEL_REASON_MAX + 1)],
  ])('取消報名：原因%s → 擋下，不驗身分也不建立連線', async (_label, reason) => {
    const { cancelSignupAction } = await load()
    const res = await cancelSignupAction({ eventId: EVENT_ID, signupId: SIGNUP_ID, reason })
    expect(res?.validationErrors).toBeDefined()
    expect(requireTenantMember).not.toHaveBeenCalled()
    expect(createSupabaseServerClient).not.toHaveBeenCalled()
  })

  it.each([
    ['空白', ''],
    ['超過上限', '原'.repeat(CANCEL_REASON_MAX + 1)],
  ])('取消活動：原因%s → 擋下，不驗身分也不建立連線', async (_label, reason) => {
    const { cancelEventAction } = await load()
    const res = await cancelEventAction({ eventId: EVENT_ID, reason })
    expect(res?.validationErrors).toBeDefined()
    expect(requireTenantMember).not.toHaveBeenCalled()
    expect(createSupabaseServerClient).not.toHaveBeenCalled()
  })

  it('id 不是 uuid → 擋下', async () => {
    const { setSignupPaidAction, signupTenantAction, setEventOpenAction } = await load()
    expect(
      (await setSignupPaidAction({ eventId: 'x', signupId: SIGNUP_ID, paid: true }))
        ?.validationErrors,
    ).toBeDefined()
    expect(
      (await signupTenantAction({ eventId: EVENT_ID, signupId: 'x', action: 'promote' }))
        ?.validationErrors,
    ).toBeDefined()
    expect((await setEventOpenAction({ eventId: 'x', open: true }))?.validationErrors).toBeDefined()
    expect(requireTenantMember).not.toHaveBeenCalled()
  })

  it('不在清單裡的動作（例如直接傳 cancel 繞過原因）→ 擋下', async () => {
    const { signupTenantAction } = await load()
    const res = await signupTenantAction({
      eventId: EVENT_ID,
      signupId: SIGNUP_ID,
      // @ts-expect-error 故意傳不允許的動作
      action: 'cancel',
    })
    expect(res?.validationErrors).toBeDefined()
    expect(createSupabaseServerClient).not.toHaveBeenCalled()
  })

  it('原因剛好上限字數、頭尾有空白：去掉空白後送出', async () => {
    asMember()
    const client = fakeClient({ data: { freed_seats: 0 }, error: null })
    withClient(client)
    const { cancelEventAction } = await load()
    const reason = '原'.repeat(CANCEL_REASON_MAX)
    const res = await cancelEventAction({ eventId: EVENT_ID, reason: `  ${reason}\n` })
    expect(res?.data).toEqual({ ok: true })
    expect(client.rpc).toHaveBeenCalledWith('event_cancel', {
      p_event_id: EVENT_ID,
      p_reason: reason,
    })
  })
})

describe('身分檢查排在建立連線之前', () => {
  it('不是教練團隊成員 → 拒絕，不建立連線', async () => {
    requireTenantMember.mockRejectedValue(new ForbiddenError('需教練/助教身分'))
    const { setSignupPaidAction } = await load()
    const res = await setSignupPaidAction({ eventId: EVENT_ID, signupId: SIGNUP_ID, paid: true })
    expect(res?.serverError).toMatchObject({ code: 'FORBIDDEN' })
    expect(createSupabaseServerClient).not.toHaveBeenCalled()
  })

  it('是成員 → 先驗身分再建立連線，成功後更新名單頁與活動清單', async () => {
    asMember()
    const client = fakeClient({ data: { status: 'paid' }, error: null })
    withClient(client)
    const { setSignupPaidAction } = await load()
    const res = await setSignupPaidAction({ eventId: EVENT_ID, signupId: SIGNUP_ID, paid: false })
    expect(order).toEqual(['驗身分', '建立連線'])
    expect(res?.data).toEqual({ ok: true })
    expect(client.rpc).toHaveBeenCalledWith('event_signup_set_paid', {
      p_signup_id: SIGNUP_ID,
      p_paid: false,
    })
    expect(revalidatePath).toHaveBeenCalledWith(`/events/${EVENT_ID}`)
    expect(revalidatePath).toHaveBeenCalledWith('/events')
  })
})

describe('資料庫的拒絕轉成白話訊息，失敗不冒充成功', () => {
  it('會超過名額上限：回 OVER_CAPACITY 代碼與訊息，不更新畫面', async () => {
    asMember()
    withClient(fakeClient({ data: null, error: { message: 'OVER_CAPACITY' } }))
    const { signupTenantAction } = await load()
    const res = await signupTenantAction({
      eventId: EVENT_ID,
      signupId: SIGNUP_ID,
      action: 'promote',
    })
    expect(res?.data).toBeUndefined()
    expect(res?.serverError).toMatchObject({
      code: 'OVER_CAPACITY',
      message: '會超過名額上限，仍要繼續嗎？',
    })
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it('確認後帶 force 再送', async () => {
    asMember()
    const client = fakeClient({ data: { status: 'awaiting_transfer' }, error: null })
    withClient(client)
    const { signupTenantAction } = await load()
    await signupTenantAction({
      eventId: EVENT_ID,
      signupId: SIGNUP_ID,
      action: 'restore',
      force: true,
    })
    expect(client.rpc).toHaveBeenCalledWith('event_signup_tenant_action', {
      p_signup_id: SIGNUP_ID,
      p_action: 'restore',
      p_reason: '',
      p_force: true,
    })
  })

  it('對照不到的錯誤：顯示「操作失敗，請稍後再試」，不含原始訊息', async () => {
    asMember()
    withClient(fakeClient({ data: null, error: { message: 'connection reset by peer' } }))
    const { setSignupPaidAction } = await load()
    const res = await setSignupPaidAction({ eventId: EVENT_ID, signupId: SIGNUP_ID, paid: true })
    expect(res?.serverError?.message).toBe('操作失敗，請稍後再試')
    expect(JSON.stringify(res)).not.toContain('connection reset')
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it('取消活動：狀態已經變了 → NOT_ALLOWED 的白話訊息', async () => {
    asMember()
    withClient(fakeClient({ data: null, error: { message: 'NOT_ALLOWED' } }))
    const { cancelEventAction } = await load()
    const res = await cancelEventAction({ eventId: EVENT_ID, reason: '場地臨時整修' })
    expect(res?.serverError?.message).toBe('這個動作現在不能做，請重新整理後再試')
  })
})

describe('取消報名與「活動有空位」通知', () => {
  const base = {
    event_id: EVENT_ID,
    tenant_id: TENANT_ID,
    event_title: '新春桌球體驗營',
    status: 'cancelled',
  }

  it('空出名額而且有人候補 → 發通知（不等結果）', async () => {
    asMember()
    const client = fakeClient({
      data: { ...base, freed_seats: 2, waitlist_count: 3 },
      error: null,
    })
    withClient(client)
    const { cancelSignupAction } = await load()
    const res = await cancelSignupAction({
      eventId: EVENT_ID,
      signupId: SIGNUP_ID,
      reason: '本人來電說不能參加',
    })
    expect(res?.data).toEqual({ ok: true })
    expect(client.rpc).toHaveBeenCalledWith('event_signup_tenant_action', {
      p_signup_id: SIGNUP_ID,
      p_action: 'cancel',
      p_reason: '本人來電說不能參加',
      p_force: false,
    })
    expect(notifyEventSeatFreed).toHaveBeenCalledWith({
      eventId: EVENT_ID,
      tenantId: TENANT_ID,
      eventTitle: '新春桌球體驗營',
      freedSeats: 2,
      waitlistCount: 3,
    })
  })

  it.each([
    ['沒有空出名額（候補或逾期的取消）', { freed_seats: 0, waitlist_count: 3 }],
    ['沒有人候補', { freed_seats: 2, waitlist_count: 0 }],
  ])('%s → 不發通知', async (_label, extra) => {
    asMember()
    withClient(fakeClient({ data: { ...base, ...extra }, error: null }))
    const { cancelSignupAction } = await load()
    const res = await cancelSignupAction({ eventId: EVENT_ID, signupId: SIGNUP_ID, reason: '原因' })
    expect(res?.data).toEqual({ ok: true })
    expect(notifyEventSeatFreed).not.toHaveBeenCalled()
  })

  it('回傳形狀不對 → 不發通知，但取消本身照樣成功', async () => {
    asMember()
    withClient(fakeClient({ data: { status: 'cancelled' }, error: null }))
    const { cancelSignupAction } = await load()
    const res = await cancelSignupAction({ eventId: EVENT_ID, signupId: SIGNUP_ID, reason: '原因' })
    expect(res?.data).toEqual({ ok: true })
    expect(notifyEventSeatFreed).not.toHaveBeenCalled()
  })

  it('取消失敗 → 不發通知、不回成功', async () => {
    asMember()
    withClient(fakeClient({ data: null, error: { message: 'REASON_REQUIRED' } }))
    const { cancelSignupAction } = await load()
    const res = await cancelSignupAction({ eventId: EVENT_ID, signupId: SIGNUP_ID, reason: '原因' })
    expect(res?.data).toBeUndefined()
    expect(res?.serverError?.message).toBe('請填原因（200 字以內）')
    expect(notifyEventSeatFreed).not.toHaveBeenCalled()
  })
})

describe('停止報名／重新開放', () => {
  it('停止報名：只更新自己教練團隊、目前是開放報名的那一場', async () => {
    asMember()
    const client = fakeClient(
      { data: null, error: null },
      { data: [{ id: EVENT_ID }], error: null },
    )
    withClient(client)
    const { setEventOpenAction } = await load()
    const res = await setEventOpenAction({ eventId: EVENT_ID, open: false })
    expect(res?.data).toEqual({ ok: true })
    expect(client.from).toHaveBeenCalledWith('events')
    expect(client.chain.update).toHaveBeenCalledWith({ status: 'closed' })
    expect(client.chain.eq).toHaveBeenCalledWith('id', EVENT_ID)
    expect(client.chain.eq).toHaveBeenCalledWith('tenant_id', TENANT_ID)
    expect(client.chain.eq).toHaveBeenCalledWith('status', 'open')
  })

  it('沒有更新到任何一列（狀態已被改）→ 失敗訊息，不回成功', async () => {
    asMember()
    withClient(fakeClient({ data: null, error: null }, { data: [], error: null }))
    const { setEventOpenAction } = await load()
    const res = await setEventOpenAction({ eventId: EVENT_ID, open: true })
    expect(res?.data).toBeUndefined()
    expect(res?.serverError?.message).toBe('這個動作現在不能做，請重新整理後再試')
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it('重新開放轉帳的活動但沒有收款帳號 → 資料庫擋下的白話訊息', async () => {
    asMember()
    withClient(
      fakeClient(
        { data: null, error: null },
        { data: null, error: { message: 'PAYMENT_ACCOUNT_MISSING' } },
      ),
    )
    const { setEventOpenAction } = await load()
    const res = await setEventOpenAction({ eventId: EVENT_ID, open: true })
    expect(res?.serverError?.message).toBe('還沒有設定收款帳號，請先到設定頁填寫')
  })
})
