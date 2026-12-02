// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ForbiddenError } from '@/lib/errors'
import { publicSlotsTag } from '@/lib/cache-tags'

/**
 * 教練端預約管理的兩個新動作（計畫任務 23，示意圖 M9、M10）：
 *   lateCancelBookingAction：學員臨時取消，只限 Owner
 *   rescheduleBookingByTenantAction：教練代改期，回傳新預約 id 供畫面導回明細頁
 * 共同：先檢查輸入（原因必填、500 字上限），資料庫拒絕轉白話訊息且不更新畫面、不發通知。
 */
const requireTenantMember = vi.fn()
const requireTenantOwner = vi.fn()
const createSupabaseServerClient = vi.fn()
const revalidatePath = vi.fn()
const revalidateTag = vi.fn()
const notifyBookingChange = vi.fn()
const notifyRescheduled = vi.fn()

vi.mock('@/lib/auth/get-session', () => ({
  requireTenantMember: () => requireTenantMember(),
  requireTenantOwner: () => requireTenantOwner(),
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

const BOOKING_ID = '11111111-1111-4111-8111-111111111111'
const NEW_SLOT_ID = '22222222-2222-4222-8222-222222222222'
const NEW_BOOKING_ID = '33333333-3333-4333-8333-333333333333'
const TENANT_ID = '44444444-4444-4444-8444-444444444444'
const SESSION = { userId: 'u1', tenantId: TENANT_ID, memberId: 'm1', role: 'tenant_owner' }

type DbResult = { data: unknown; error: { message: string } | null }

function withRpc(result: DbResult) {
  const rpc = vi.fn(async () => result)
  createSupabaseServerClient.mockResolvedValue({ rpc })
  return rpc
}

async function load() {
  return import('@/app/(tenant)/bookings/actions')
}

beforeEach(() => {
  for (const f of [
    requireTenantMember,
    requireTenantOwner,
    createSupabaseServerClient,
    revalidatePath,
    revalidateTag,
    notifyBookingChange,
    notifyRescheduled,
  ])
    f.mockReset()
  requireTenantMember.mockResolvedValue(SESSION)
  requireTenantOwner.mockResolvedValue(SESSION)
})

describe('學員臨時取消 lateCancelBookingAction', () => {
  it.each([
    ['空白', '   '],
    ['只有換行與全形空白', '\n　\n'],
    ['超過 500 字', '原'.repeat(501)],
  ])('原因%s → 擋下，不驗身分也不呼叫資料庫', async (_label, reason) => {
    const rpc = withRpc({ data: null, error: null })
    const { lateCancelBookingAction } = await load()
    const res = await lateCancelBookingAction({ bookingId: BOOKING_ID, reason })
    expect(res?.validationErrors).toBeDefined()
    expect(requireTenantOwner).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('不是 Owner → 拒絕，不建立連線', async () => {
    requireTenantOwner.mockRejectedValue(new ForbiddenError('需 Owner 身分'))
    const { lateCancelBookingAction } = await load()
    const res = await lateCancelBookingAction({ bookingId: BOOKING_ID, reason: '學員臨時發燒' })
    expect(res?.serverError).toMatchObject({ code: 'FORBIDDEN' })
    expect(createSupabaseServerClient).not.toHaveBeenCalled()
    expect(requireTenantMember).not.toHaveBeenCalled()
  })

  it('成功：用 Owner 身分呼叫 late_cancel_booking（原因去頭尾空白），通知學員、更新清單／明細／行事曆／公開時段', async () => {
    const rpc = withRpc({ data: { id: BOOKING_ID }, error: null })
    const { lateCancelBookingAction } = await load()
    const reason = '原'.repeat(500)
    const res = await lateCancelBookingAction({ bookingId: BOOKING_ID, reason: `  ${reason}\n` })
    expect(res?.data).toEqual({ ok: true })
    expect(requireTenantOwner).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledWith('late_cancel_booking', {
      p_booking_id: BOOKING_ID,
      p_reason: reason,
    })
    expect(notifyBookingChange).toHaveBeenCalledWith(BOOKING_ID, 'cancelled', 'u1')
    expect(revalidatePath).toHaveBeenCalledWith('/bookings')
    expect(revalidatePath).toHaveBeenCalledWith(`/bookings/${BOOKING_ID}`)
    expect(revalidatePath).toHaveBeenCalledWith('/calendar')
    expect(revalidateTag).toHaveBeenCalledWith(publicSlotsTag(TENANT_ID))
  })

  it('不在取消期限之後到開課前 → 白話訊息，不通知、不更新畫面', async () => {
    withRpc({ data: null, error: { message: 'NOT_IN_LATE_WINDOW' } })
    const { lateCancelBookingAction } = await load()
    const res = await lateCancelBookingAction({ bookingId: BOOKING_ID, reason: '學員臨時發燒' })
    expect(res?.data).toBeUndefined()
    expect(res?.serverError).toMatchObject({
      code: 'NOT_IN_LATE_WINDOW',
      message: '只有在取消期限之後、開課之前才能登記學員臨時取消',
    })
    expect(notifyBookingChange).not.toHaveBeenCalled()
    expect(revalidatePath).not.toHaveBeenCalled()
    expect(revalidateTag).not.toHaveBeenCalled()
  })
})

describe('教練代改期 rescheduleBookingByTenantAction', () => {
  it.each([
    ['空白', ''],
    ['只有空白', '  　 '],
    ['超過 500 字', 'a'.repeat(501)],
  ])('原因%s → 擋下，不驗身分也不呼叫資料庫', async (_label, reason) => {
    const rpc = withRpc({ data: null, error: null })
    const { rescheduleBookingByTenantAction } = await load()
    const res = await rescheduleBookingByTenantAction({
      bookingId: BOOKING_ID,
      newSlotId: NEW_SLOT_ID,
      reason,
    })
    expect(res?.validationErrors).toBeDefined()
    expect(requireTenantMember).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('新時段不是 uuid → 擋下', async () => {
    const rpc = withRpc({ data: null, error: null })
    const { rescheduleBookingByTenantAction } = await load()
    const res = await rescheduleBookingByTenantAction({
      bookingId: BOOKING_ID,
      newSlotId: 'x',
      reason: '教練臨時有事',
    })
    expect(res?.validationErrors).toBeDefined()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('成功：呼叫 reschedule_booking，回傳新預約 id；通知用新預約、由教練改；舊與新的明細頁都更新', async () => {
    const rpc = withRpc({ data: { id: NEW_BOOKING_ID, status: 'confirmed' }, error: null })
    const { rescheduleBookingByTenantAction } = await load()
    const res = await rescheduleBookingByTenantAction({
      bookingId: BOOKING_ID,
      newSlotId: NEW_SLOT_ID,
      reason: ' 教練臨時有事 ',
    })
    expect(res?.data).toEqual({ ok: true, newBookingId: NEW_BOOKING_ID })
    expect(requireTenantMember).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledWith('reschedule_booking', {
      p_old_booking_id: BOOKING_ID,
      p_new_slot_id: NEW_SLOT_ID,
      p_reason: '教練臨時有事',
    })
    expect(notifyRescheduled).toHaveBeenCalledWith(NEW_BOOKING_ID, 'tenant')
    expect(revalidatePath).toHaveBeenCalledWith('/bookings')
    expect(revalidatePath).toHaveBeenCalledWith(`/bookings/${BOOKING_ID}`)
    expect(revalidatePath).toHaveBeenCalledWith(`/bookings/${NEW_BOOKING_ID}`)
    expect(revalidatePath).toHaveBeenCalledWith('/calendar')
    expect(revalidateTag).toHaveBeenCalledWith(publicSlotsTag(TENANT_ID))
  })

  it.each([
    ['SLOT_FULL', '這個時段名額已滿'],
    ['PURCHASE_EXPIRES_BEFORE_CLASS', '這堂課的上課時間晚於堂數的到期日，請選到期日之前的時段'],
    ['PENDING_CANNOT_RESCHEDULE', '尚未確認的預約不能改期，請先取消再重新預約'],
    ['FORBIDDEN', '你沒有權限操作這筆預約'],
  ])('資料庫回 %s → 白話訊息，不通知、不更新畫面', async (code, message) => {
    withRpc({ data: null, error: { message: code } })
    const { rescheduleBookingByTenantAction } = await load()
    const res = await rescheduleBookingByTenantAction({
      bookingId: BOOKING_ID,
      newSlotId: NEW_SLOT_ID,
      reason: '教練臨時有事',
    })
    expect(res?.data).toBeUndefined()
    expect(res?.serverError).toMatchObject({ code, message })
    expect(notifyRescheduled).not.toHaveBeenCalled()
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it('資料庫沒有回新預約 → 不當成成功', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    withRpc({ data: null, error: null })
    const { rescheduleBookingByTenantAction } = await load()
    const res = await rescheduleBookingByTenantAction({
      bookingId: BOOKING_ID,
      newSlotId: NEW_SLOT_ID,
      reason: '教練臨時有事',
    })
    expect(res?.data).toBeUndefined()
    expect(res?.serverError).toMatchObject({ message: '操作失敗，請稍後再試' })
    expect(notifyRescheduled).not.toHaveBeenCalled()
  })
})
