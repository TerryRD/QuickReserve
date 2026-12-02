// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { publicSlotsTag } from '@/lib/cache-tags'

/**
 * 教練處理請假申請 resolveLeaveRequestAction（計畫任務 23、25，示意圖 M8）：
 * 不同意必填處理說明、另兩種選填（N2）；500 字上限；成功只發 notifyLeaveResolved；
 * 資料庫拒絕轉白話訊息、不含代碼，不通知、不更新畫面。不連資料庫，連線換成假的。
 */
const requireTenantMember = vi.fn()
const createSupabaseServerClient = vi.fn()
const revalidatePath = vi.fn()
const revalidateTag = vi.fn()
const notifyBookingChange = vi.fn()
const notifyRescheduled = vi.fn()
const notifyLeaveResolved = vi.fn()

vi.mock('@/lib/auth/get-session', () => ({
  requireTenantMember: () => requireTenantMember(),
  requireTenantOwner: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: () => createSupabaseServerClient(),
  createSupabaseAdminClient: vi.fn(),
}))
vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
  revalidateTag: (...args: unknown[]) => revalidateTag(...args),
}))
vi.mock('@/lib/notify-booking', () => ({
  notifyBookingChange: (...args: unknown[]) => notifyBookingChange(...args),
  notifyRescheduled: (...args: unknown[]) => notifyRescheduled(...args),
}))
vi.mock('@/lib/notify-leave', () => ({
  notifyLeaveResolved: (...args: unknown[]) => notifyLeaveResolved(...args),
}))

const REQUEST_ID = '55555555-5555-4555-8555-555555555555'
const BOOKING_ID = '11111111-1111-4111-8111-111111111111'
const NEW_BOOKING_ID = '33333333-3333-4333-8333-333333333333'
const TENANT_ID = '44444444-4444-4444-8444-444444444444'
const SESSION = { userId: 'u1', tenantId: TENANT_ID, memberId: 'm1', role: 'tenant_staff' }

type DbResult = { data: unknown; error: { message: string } | null }

/** 假連線：rpc 回 rpcResult；查改期後的新預約回 movedResult，並記下查詢條件 */
function withDb(rpcResult: DbResult, movedResult: DbResult = { data: null, error: null }) {
  const rpc = vi.fn(async () => rpcResult)
  const calls: { method: string; args: unknown[] }[] = []
  const builder: Record<string, unknown> = {}
  for (const m of ['select', 'eq']) {
    builder[m] = (...args: unknown[]) => {
      calls.push({ method: m, args })
      return builder
    }
  }
  builder.maybeSingle = async () => movedResult
  const from = vi.fn((table: string) => {
    calls.push({ method: 'from', args: [table] })
    return builder
  })
  createSupabaseServerClient.mockResolvedValue({ rpc, from })
  return { rpc, from, calls }
}

const resolved = (status: string): DbResult => ({
  data: { id: REQUEST_ID, booking_id: BOOKING_ID, status },
  error: null,
})

async function load() {
  return (await import('@/app/(tenant)/bookings/actions')).resolveLeaveRequestAction
}

beforeEach(() => {
  for (const f of [
    requireTenantMember,
    createSupabaseServerClient,
    revalidatePath,
    revalidateTag,
    notifyBookingChange,
    notifyRescheduled,
    notifyLeaveResolved,
  ])
    f.mockReset()
  requireTenantMember.mockResolvedValue(SESSION)
})

describe('輸入檢查', () => {
  it.each([
    ['沒有填', undefined],
    ['空字串', ''],
    ['只有空白、換行與全形空白', ' \n　 '],
  ])('不同意、處理說明%s → 擋下，不驗身分也不呼叫資料庫', async (_label, note) => {
    const { rpc } = withDb(resolved('rejected'))
    const action = await load()
    const res = await action({ requestId: REQUEST_ID, decision: 'reject', note })
    expect(res?.validationErrors).toBeDefined()
    expect(requireTenantMember).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
    expect(notifyLeaveResolved).not.toHaveBeenCalled()
  })

  it.each(['approve_reschedule', 'approve_refund', 'reject'] as const)(
    '%s、處理說明超過 500 字 → 擋下',
    async (decision) => {
      const { rpc } = withDb(resolved('rejected'))
      const action = await load()
      const res = await action({ requestId: REQUEST_ID, decision, note: '說'.repeat(501) })
      expect(res?.validationErrors).toBeDefined()
      expect(rpc).not.toHaveBeenCalled()
    },
  )

  it('不認得的處理方式、申請編號不是 uuid → 擋下', async () => {
    const { rpc } = withDb(resolved('rejected'))
    const action = await load()
    const bad = await action({
      requestId: REQUEST_ID,
      decision: 'approve' as unknown as 'reject',
      note: '好',
    })
    expect(bad?.validationErrors).toBeDefined()
    const badId = await action({ requestId: 'x', decision: 'approve_refund' })
    expect(badId?.validationErrors).toBeDefined()
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('三種處理方式送到資料庫的參數', () => {
  it('不同意：帶去頭尾空白的處理說明', async () => {
    const { rpc } = withDb(resolved('rejected'))
    const action = await load()
    const note = '說'.repeat(500)
    const res = await action({ requestId: REQUEST_ID, decision: 'reject', note: `  ${note}\n` })
    expect(res?.data).toEqual({ ok: true })
    expect(requireTenantMember).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledWith('resolve_leave_request', {
      p_request_id: REQUEST_ID,
      p_decision: 'reject',
      p_note: note,
    })
  })

  it('同意退回、不填說明：不帶處理說明；也不查新預約', async () => {
    const { rpc, from } = withDb(resolved('approved_refund'))
    const action = await load()
    const res = await action({ requestId: REQUEST_ID, decision: 'approve_refund' })
    expect(res?.data).toEqual({ ok: true })
    expect(rpc).toHaveBeenCalledWith('resolve_leave_request', {
      p_request_id: REQUEST_ID,
      p_decision: 'approve_refund',
    })
    expect(from).not.toHaveBeenCalled()
  })

  it('同意退回、說明只有空白：當成沒填', async () => {
    const { rpc } = withDb(resolved('approved_refund'))
    const action = await load()
    await action({ requestId: REQUEST_ID, decision: 'approve_refund', note: '   ' })
    expect(rpc).toHaveBeenCalledWith('resolve_leave_request', {
      p_request_id: REQUEST_ID,
      p_decision: 'approve_refund',
    })
  })

  it('同意改期、有填說明：帶說明；用原預約查改期後的新預約，新預約的明細頁也更新', async () => {
    const { rpc, calls } = withDb(resolved('approved_reschedule'), {
      data: { id: NEW_BOOKING_ID },
      error: null,
    })
    const action = await load()
    const res = await action({
      requestId: REQUEST_ID,
      decision: 'approve_reschedule',
      note: '沒問題，週六見',
    })
    expect(res?.data).toEqual({ ok: true })
    expect(rpc).toHaveBeenCalledWith('resolve_leave_request', {
      p_request_id: REQUEST_ID,
      p_decision: 'approve_reschedule',
      p_note: '沒問題，週六見',
    })
    expect(calls).toContainEqual({ method: 'from', args: ['bookings'] })
    expect(calls).toContainEqual({
      method: 'eq',
      args: ['rescheduled_from_booking_id', BOOKING_ID],
    })
    expect(calls).toContainEqual({ method: 'eq', args: ['tenant_id', TENANT_ID] })
    expect(revalidatePath).toHaveBeenCalledWith(`/bookings/${NEW_BOOKING_ID}`)
  })

  it('同意改期、查新預約失敗：處理仍算成功，只是不更新新預約的明細頁', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    withDb(resolved('approved_reschedule'), { data: null, error: { message: 'boom' } })
    const action = await load()
    const res = await action({ requestId: REQUEST_ID, decision: 'approve_reschedule' })
    expect(res?.data).toEqual({ ok: true })
    expect(notifyLeaveResolved).toHaveBeenCalledTimes(1)
    expect(revalidatePath).toHaveBeenCalledWith(`/bookings/${BOOKING_ID}`)
    expect(revalidatePath).not.toHaveBeenCalledWith(`/bookings/${NEW_BOOKING_ID}`)
  })
})

describe('成功後的通知與重新整理', () => {
  it.each(['approve_reschedule', 'approve_refund', 'reject'] as const)(
    '%s：只呼叫 notifyLeaveResolved 一次，不發預約變動或改期的通知；更新清單、明細、行事曆、儀表板、公開時段',
    async (decision) => {
      withDb(resolved('x'), { data: { id: NEW_BOOKING_ID }, error: null })
      const action = await load()
      await action({ requestId: REQUEST_ID, decision, note: '好的' })
      expect(notifyLeaveResolved).toHaveBeenCalledTimes(1)
      expect(notifyLeaveResolved).toHaveBeenCalledWith(REQUEST_ID)
      expect(notifyBookingChange).not.toHaveBeenCalled()
      expect(notifyRescheduled).not.toHaveBeenCalled()
      expect(revalidatePath).toHaveBeenCalledWith('/bookings')
      expect(revalidatePath).toHaveBeenCalledWith(`/bookings/${BOOKING_ID}`)
      expect(revalidatePath).toHaveBeenCalledWith('/calendar')
      expect(revalidatePath).toHaveBeenCalledWith('/dashboard')
      expect(revalidateTag).toHaveBeenCalledWith(publicSlotsTag(TENANT_ID))
    },
  )
})

describe('資料庫拒絕', () => {
  it.each([
    ['LEAVE_NO_SLOT', '學員沒有附上想改去的時段，無法同意改期'],
    ['LEAVE_SLOT_INVALID', '想改去的時段已經無法預約，請重新選擇或不附時段'],
    ['SLOT_FULL', '這個時段名額已滿'],
    ['SLOT_STARTED', '課程已經開始，無法取消或改期'],
    ['INVALID_STATE', '這筆預約目前的狀態無法進行這個操作'],
    ['FORBIDDEN', '你沒有權限操作這筆預約'],
    ['LEAVE_NOT_FOUND', '找不到這筆請假申請'],
    ['REASON_REQUIRED', '請填寫原因'],
  ])('回 %s → 白話訊息、不含代碼，不通知、不更新畫面', async (code, message) => {
    withDb({ data: null, error: { message: code } })
    const action = await load()
    const res = await action({ requestId: REQUEST_ID, decision: 'approve_reschedule' })
    expect(res?.data).toBeUndefined()
    expect(res?.serverError).toMatchObject({ code, message })
    expect((res?.serverError as { message: string }).message).not.toMatch(/[A-Z_]{4,}/)
    expect(notifyLeaveResolved).not.toHaveBeenCalled()
    expect(notifyBookingChange).not.toHaveBeenCalled()
    expect(revalidatePath).not.toHaveBeenCalled()
    expect(revalidateTag).not.toHaveBeenCalled()
  })
})
