// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ForbiddenError } from '@/lib/errors'
import { CANCEL_REASON_MAX } from '@/lib/events/event-terms'

/**
 * 名單頁的伺服器動作：
 *   1. 先檢查輸入（原因必填、長度、id 格式），不合格時連身分檢查與連線都不做
 *   2. 功能開關沒開 → 一律拒絕，不驗身分也不建立連線
 *   3. 一律先要求登入的教練團隊成員，再建立連線
 *   4. 資料庫的拒絕轉成白話訊息（含 OVER_CAPACITY 的代碼讓畫面跳確認）；失敗不 revalidate、不回成功
 *   5. 取消報名後，要不要發「活動有空位」以資料庫函式的回傳為準
 */
const order: string[] = []
const requireTenantMember = vi.fn()
const createSupabaseServerClient = vi.fn()
const revalidatePath = vi.fn()
const revalidateTag = vi.fn()
const notifyEventSeatFreed = vi.fn()
const flags = vi.hoisted(() => ({ enabled: true }))

vi.mock('@/lib/events/flags', () => ({
  get EVENTS_ENABLED() {
    return flags.enabled
  },
}))

vi.mock('@/lib/auth/get-session', () => ({
  requireTenantMember: () => requireTenantMember(),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => createSupabaseServerClient(),
  createSupabaseAdminClient: vi.fn(),
}))
vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
  revalidateTag: (...args: unknown[]) => revalidateTag(...args),
}))
vi.mock('@/lib/notify-event', () => ({
  notifyEventSeatFreed: (...args: unknown[]) => notifyEventSeatFreed(...args),
}))

const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const SIGNUP_ID = '22222222-2222-4222-8222-222222222222'
const TENANT_ID = '33333333-3333-4333-8333-333333333333'

type DbResult = { data: unknown; error: { message: string } | null }

function fakeClient(rpcResult: DbResult) {
  const rpc = vi.fn(async () => rpcResult)
  return { rpc }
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
  flags.enabled = true
  requireTenantMember.mockReset()
  createSupabaseServerClient.mockReset()
  revalidatePath.mockReset()
  revalidateTag.mockReset()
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
    const { setSignupPaidAction, signupTenantAction, cancelEventAction } = await load()
    expect(
      (await setSignupPaidAction({ eventId: 'x', signupId: SIGNUP_ID, paid: true }))
        ?.validationErrors,
    ).toBeDefined()
    expect(
      (await signupTenantAction({ eventId: EVENT_ID, signupId: 'x', action: 'promote' }))
        ?.validationErrors,
    ).toBeDefined()
    expect(
      (await cancelEventAction({ eventId: 'x', reason: '場地臨時整修' }))?.validationErrors,
    ).toBeDefined()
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

describe('功能開關沒開：一律拒絕', () => {
  const VALID = '場地臨時整修'
  it.each([
    [
      '已收款',
      async (m: Awaited<ReturnType<typeof load>>) =>
        m.setSignupPaidAction({ eventId: EVENT_ID, signupId: SIGNUP_ID, paid: true }),
    ],
    [
      '轉成正式報名',
      async (m: Awaited<ReturnType<typeof load>>) =>
        m.signupTenantAction({ eventId: EVENT_ID, signupId: SIGNUP_ID, action: 'promote' }),
    ],
    [
      '取消報名',
      async (m: Awaited<ReturnType<typeof load>>) =>
        m.cancelSignupAction({ eventId: EVENT_ID, signupId: SIGNUP_ID, reason: VALID }),
    ],
    [
      '取消活動',
      async (m: Awaited<ReturnType<typeof load>>) =>
        m.cancelEventAction({ eventId: EVENT_ID, reason: VALID }),
    ],
  ])('%s → 找不到這場活動，不驗身分、不建立連線、不更新畫面', async (_label, call) => {
    flags.enabled = false
    asMember()
    withClient(fakeClient({ data: { status: 'paid' }, error: null }))
    const res = await call(await load())
    expect(res?.data).toBeUndefined()
    expect(res?.serverError).toMatchObject({ code: 'NOT_FOUND', message: '找不到這場活動' })
    expect(requireTenantMember).not.toHaveBeenCalled()
    expect(createSupabaseServerClient).not.toHaveBeenCalled()
    expect(revalidatePath).not.toHaveBeenCalled()
    expect(notifyEventSeatFreed).not.toHaveBeenCalled()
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
      p_force: false,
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

  it('已收款（逾期的那筆）會超過名額上限：回 OVER_CAPACITY 代碼，不更新畫面；預設不帶 force', async () => {
    asMember()
    const client = fakeClient({ data: null, error: { message: 'OVER_CAPACITY' } })
    withClient(client)
    const { setSignupPaidAction } = await load()
    const res = await setSignupPaidAction({ eventId: EVENT_ID, signupId: SIGNUP_ID, paid: true })
    expect(client.rpc).toHaveBeenCalledWith('event_signup_set_paid', {
      p_signup_id: SIGNUP_ID,
      p_paid: true,
      p_force: false,
    })
    expect(res?.data).toBeUndefined()
    expect(res?.serverError).toMatchObject({
      code: 'OVER_CAPACITY',
      message: '會超過名額上限，仍要繼續嗎？',
    })
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it('已收款：確認後帶 force 再送', async () => {
    asMember()
    const client = fakeClient({ data: { status: 'paid' }, error: null })
    withClient(client)
    const { setSignupPaidAction } = await load()
    const res = await setSignupPaidAction({
      eventId: EVENT_ID,
      signupId: SIGNUP_ID,
      paid: true,
      force: true,
    })
    expect(res?.data).toEqual({ ok: true })
    expect(client.rpc).toHaveBeenCalledWith('event_signup_set_paid', {
      p_signup_id: SIGNUP_ID,
      p_paid: true,
      p_force: true,
    })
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

describe('取消活動：清公開時段的快取（活動擋住的時段恢復）', () => {
  it('取消成功 → 清這個教練團隊公開時段的快取', async () => {
    asMember()
    withClient(fakeClient({ data: { cancelled_signups: 0, refund_pending: 0 }, error: null }))
    const { cancelEventAction } = await load()
    const res = await cancelEventAction({ eventId: EVENT_ID, reason: '場地臨時整修' })
    expect(res?.data).toEqual({ ok: true })
    expect(revalidateTag).toHaveBeenCalledTimes(1)
    expect(revalidateTag).toHaveBeenCalledWith(`public-slots-${TENANT_ID}`)
  })

  it('取消失敗 → 不清快取', async () => {
    asMember()
    withClient(fakeClient({ data: null, error: { message: 'NOT_ALLOWED' } }))
    const { cancelEventAction } = await load()
    const res = await cancelEventAction({ eventId: EVENT_ID, reason: '場地臨時整修' })
    expect(res?.serverError).toBeDefined()
    expect(revalidateTag).not.toHaveBeenCalled()
  })

  it('報名的動作（已收款、取消報名）不清公開時段的快取', async () => {
    asMember()
    withClient(fakeClient({ data: { status: 'paid' }, error: null }))
    const { setSignupPaidAction } = await load()
    await setSignupPaidAction({ eventId: EVENT_ID, signupId: SIGNUP_ID, paid: true })
    expect(revalidateTag).not.toHaveBeenCalled()
  })
})
