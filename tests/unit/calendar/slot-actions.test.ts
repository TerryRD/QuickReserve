// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 行事曆的伺服器動作（計畫 Task 23）：
 *   closeSlotAction：呼叫 close_slot、成功後只呼叫一次 notifySlotClosed（帶全部被取消的預約）、
 *     不逐筆呼叫 notifyBookingChange、資料庫錯誤轉成白話、重新整理行事曆／預約管理／各明細頁／公開頁快取。
 *   deleteSlotAction：外鍵擋下（曾有預約紀錄）→ 那句白話；其他錯誤 → 通用訊息；都不含資料庫原文。
 */
const requireTenantMember = vi.fn()
const createSupabaseServerClient = vi.fn()
const revalidatePath = vi.fn()
const revalidateTag = vi.fn()
const notifySlotClosed = vi.fn()
const notifyBookingChange = vi.fn()
const validateInEffectiveRange = vi.fn()
const listTenantEventsInRange = vi.fn()
const assertServiceInTenant = vi.fn()

vi.mock('server-only', () => ({}))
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
vi.mock('@/lib/notify-booking', () => ({
  notifySlotClosed: (...args: unknown[]) => notifySlotClosed(...args),
  notifyBookingChange: (...args: unknown[]) => notifyBookingChange(...args),
}))
vi.mock('@/lib/service-ownership', () => ({
  assertServiceInTenant: (...args: unknown[]) => assertServiceInTenant(...args),
}))
vi.mock('@/lib/availability-server', () => ({
  validateInEffectiveRange: (...args: unknown[]) => validateInEffectiveRange(...args),
}))
// 活動功能的開關：每個測試自己設
const flags = vi.hoisted(() => ({ eventsEnabled: true }))
vi.mock('@/lib/events/flags', () => ({
  get EVENTS_ENABLED() {
    return flags.eventsEnabled
  },
}))
vi.mock('@/lib/events/queries', () => ({
  listTenantEventsInRange: (...args: unknown[]) => listTenantEventsInRange(...args),
}))

const SLOT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '33333333-3333-4333-8333-333333333333'
const B1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const B2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const B3 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'

type DbError = { message: string; code?: string }

function rpcClient(result: { data: unknown; error: DbError | null }) {
  return { rpc: vi.fn(async () => result) }
}

function deleteClient(error: DbError | null) {
  const eq = vi.fn(async () => ({ error }))
  const del = vi.fn(() => ({ eq }))
  const from = vi.fn(() => ({ delete: del }))
  return { from, del, eq }
}

async function load() {
  return import('@/app/(tenant)/calendar/actions')
}

beforeEach(() => {
  requireTenantMember.mockReset()
  requireTenantMember.mockResolvedValue({
    userId: 'u1',
    tenantId: TENANT_ID,
    memberId: 'm1',
    role: 'tenant_staff',
  })
  createSupabaseServerClient.mockReset()
  revalidatePath.mockReset()
  revalidateTag.mockReset()
  notifySlotClosed.mockReset()
  notifyBookingChange.mockReset()
  validateInEffectiveRange.mockReset()
  validateInEffectiveRange.mockResolvedValue(true)
  listTenantEventsInRange.mockReset()
  listTenantEventsInRange.mockResolvedValue([])
  assertServiceInTenant.mockReset()
  assertServiceInTenant.mockResolvedValue(undefined)
  flags.eventsEnabled = true
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('closeSlotAction', () => {
  it('有預約：呼叫 close_slot（帶原因），只呼叫一次 notifySlotClosed 並帶全部被取消的預約', async () => {
    const client = rpcClient({
      data: [
        { cancelled_booking_id: B1, cancelled_customer_id: 'c1' },
        { cancelled_booking_id: B2, cancelled_customer_id: 'c2' },
        { cancelled_booking_id: B3, cancelled_customer_id: 'c3' },
      ],
      error: null,
    })
    createSupabaseServerClient.mockResolvedValue(client)
    const { closeSlotAction } = await load()

    const res = await closeSlotAction({ slotId: SLOT_ID, reason: '  場地臨時整修  ' })

    expect(res?.data).toEqual({ ok: true, cancelledCount: 3 })
    expect(client.rpc).toHaveBeenCalledTimes(1)
    expect(client.rpc).toHaveBeenCalledWith('close_slot', {
      p_slot_id: SLOT_ID,
      p_reason: '場地臨時整修',
    })
    expect(notifySlotClosed).toHaveBeenCalledTimes(1)
    expect(notifySlotClosed).toHaveBeenCalledWith(SLOT_ID, [B1, B2, B3])
    expect(notifyBookingChange).not.toHaveBeenCalled()
  })

  it('成功後重新整理行事曆、預約管理、每筆被取消預約的明細頁與公開頁的時段快取', async () => {
    createSupabaseServerClient.mockResolvedValue(
      rpcClient({
        data: [
          { cancelled_booking_id: B1, cancelled_customer_id: 'c1' },
          { cancelled_booking_id: B2, cancelled_customer_id: 'c2' },
        ],
        error: null,
      }),
    )
    const { closeSlotAction } = await load()
    await closeSlotAction({ slotId: SLOT_ID, reason: '教練生病' })

    const paths = revalidatePath.mock.calls.map((c) => c[0])
    expect(paths).toEqual(
      expect.arrayContaining(['/calendar', '/bookings', `/bookings/${B1}`, `/bookings/${B2}`]),
    )
    expect(revalidateTag).toHaveBeenCalledWith(`public-slots-${TENANT_ID}`)
  })

  it('沒有預約：不帶原因也送得出去（p_reason 不傳），notifySlotClosed 收到空陣列', async () => {
    const client = rpcClient({ data: [], error: null })
    createSupabaseServerClient.mockResolvedValue(client)
    const { closeSlotAction } = await load()

    const res = await closeSlotAction({ slotId: SLOT_ID })

    expect(res?.data).toEqual({ ok: true, cancelledCount: 0 })
    expect(client.rpc).toHaveBeenCalledWith('close_slot', {
      p_slot_id: SLOT_ID,
      p_reason: undefined,
    })
    expect(notifySlotClosed).toHaveBeenCalledTimes(1)
    expect(notifySlotClosed).toHaveBeenCalledWith(SLOT_ID, [])
  })

  it('只有空白的原因視為沒填，交給資料庫判斷要不要原因', async () => {
    const client = rpcClient({ data: [], error: null })
    createSupabaseServerClient.mockResolvedValue(client)
    const { closeSlotAction } = await load()
    await closeSlotAction({ slotId: SLOT_ID, reason: ' \n ' })
    expect(client.rpc).toHaveBeenCalledWith('close_slot', {
      p_slot_id: SLOT_ID,
      p_reason: undefined,
    })
  })

  it.each([
    ['有預約卻沒填原因', 'REASON_REQUIRED', '請填寫原因'],
    ['已開課', 'SLOT_STARTED', '課程已經開始，無法取消或改期'],
    ['已經關閉', 'SLOT_ALREADY_CLOSED', '這個時段已經關閉'],
    ['已有學員簽到', 'SLOT_HAS_ATTENDANCE', '這堂課已有學員簽到，無法關閉時段'],
    ['助教關別人的時段', 'FORBIDDEN', '沒有權限操作這筆預約'],
  ])('資料庫擋下（%s）→ 白話訊息，不通知、不重新整理', async (_label, code, message) => {
    createSupabaseServerClient.mockResolvedValue(
      rpcClient({ data: null, error: { message: code, code: 'P0001' } }),
    )
    const { closeSlotAction } = await load()

    const res = await closeSlotAction({ slotId: SLOT_ID, reason: '原因' })

    expect(res?.data).toBeUndefined()
    expect(res?.serverError).toEqual({ code, message, details: null })
    expect(notifySlotClosed).not.toHaveBeenCalled()
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it('不認得的資料庫錯誤 → 通用訊息，不含資料庫原文', async () => {
    createSupabaseServerClient.mockResolvedValue(
      rpcClient({
        data: null,
        error: { message: 'relation "public.leave_requests" does not exist', code: '42P01' },
      }),
    )
    const { closeSlotAction } = await load()
    const res = await closeSlotAction({ slotId: SLOT_ID, reason: '原因' })
    expect(res?.serverError?.message).toBe('操作失敗，請稍後再試')
    expect(JSON.stringify(res)).not.toContain('leave_requests')
  })

  it('原因超過 500 字 → 擋下，不建立連線', async () => {
    const { closeSlotAction } = await load()
    const res = await closeSlotAction({ slotId: SLOT_ID, reason: '原'.repeat(501) })
    expect(res?.validationErrors).toBeDefined()
    expect(createSupabaseServerClient).not.toHaveBeenCalled()
  })

  it('slotId 不是 uuid → 擋下', async () => {
    const { closeSlotAction } = await load()
    const res = await closeSlotAction({ slotId: 'x' })
    expect(res?.validationErrors).toBeDefined()
    expect(requireTenantMember).not.toHaveBeenCalled()
  })
})

describe('deleteSlotAction', () => {
  it('成功 → 回成功並重新整理', async () => {
    const client = deleteClient(null)
    createSupabaseServerClient.mockResolvedValue(client)
    const { deleteSlotAction } = await load()
    const res = await deleteSlotAction({ id: SLOT_ID })
    expect(res?.data).toEqual({ ok: true })
    expect(client.from).toHaveBeenCalledWith('availability_slots')
    expect(client.eq).toHaveBeenCalledWith('id', SLOT_ID)
    expect(revalidatePath).toHaveBeenCalledWith('/calendar')
  })

  it('外鍵擋下（時段曾有預約紀錄）→ 那句白話訊息，不含資料庫原文', async () => {
    createSupabaseServerClient.mockResolvedValue(
      deleteClient({
        code: '23503',
        message:
          'update or delete on table "availability_slots" violates foreign key constraint "bookings_slot_id_fkey" on table "bookings"',
      }),
    )
    const { deleteSlotAction } = await load()
    const res = await deleteSlotAction({ id: SLOT_ID })
    expect(res?.serverError?.message).toBe('這個時段有過預約紀錄，無法刪除；可以改用關閉時段')
    expect(JSON.stringify(res)).not.toContain('bookings_slot_id_fkey')
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it('其他錯誤 → 通用白話訊息，不含資料庫原文，並在伺服器留紀錄', async () => {
    const dbError = { code: '57014', message: 'canceling statement due to statement timeout' }
    createSupabaseServerClient.mockResolvedValue(deleteClient(dbError))
    const { deleteSlotAction } = await load()
    const res = await deleteSlotAction({ id: SLOT_ID })
    expect(res?.serverError?.message).toBe('刪除失敗，請稍後再試')
    expect(JSON.stringify(res)).not.toContain('statement timeout')
    expect(console.error).toHaveBeenCalledWith(expect.any(String), dbError)
  })
})

describe('createSlotAction：新增後提醒撞到的活動', () => {
  const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
  // 台灣 12/20 11:00～12:00
  const INPUT = {
    serviceId: SERVICE_ID,
    startAt: '2099-12-20T03:00:00.000Z',
    endAt: '2099-12-20T04:00:00.000Z',
  }
  const eventRow = (over: Record<string, unknown> = {}) => ({
    id: 'e1',
    title: '新春桌球體驗營',
    start_at: '2099-12-20T02:00:00.000Z',
    end_at: '2099-12-20T06:00:00.000Z',
    status: 'open',
    host_member_ids: ['m1'],
    capacity: 10,
    ...over,
  })

  function insertClient(error: DbError | null = null) {
    const insert = vi.fn(async () => ({ error }))
    const from = vi.fn(() => ({ insert }))
    return { from, insert }
  }

  it('撞到自己帶的活動 → 回活動名稱；查的是這個教練團隊、這段時間', async () => {
    const client = insertClient()
    createSupabaseServerClient.mockResolvedValue(client)
    listTenantEventsInRange.mockResolvedValue([eventRow()])
    const { createSlotAction } = await load()
    const res = await createSlotAction(INPUT)
    expect(res?.data).toEqual({ ok: true, blockingEventTitle: '新春桌球體驗營' })
    expect(listTenantEventsInRange).toHaveBeenCalledWith(
      client,
      TENANT_ID,
      INPUT.startAt,
      INPUT.endAt,
    )
    expect(revalidateTag).toHaveBeenCalledWith(`public-slots-${TENANT_ID}`)
  })

  it('別的教練帶的活動、頭尾相接的活動 → null', async () => {
    createSupabaseServerClient.mockResolvedValue(insertClient())
    listTenantEventsInRange.mockResolvedValue([
      eventRow({ host_member_ids: ['m-other'] }),
      eventRow({ id: 'e2', start_at: INPUT.endAt, end_at: '2099-12-20T06:00:00.000Z' }),
    ])
    const { createSlotAction } = await load()
    const res = await createSlotAction(INPUT)
    expect(res?.data).toEqual({ ok: true, blockingEventTitle: null })
  })

  it('活動功能的開關沒開 → 不查，回 null', async () => {
    flags.eventsEnabled = false
    createSupabaseServerClient.mockResolvedValue(insertClient())
    const { createSlotAction } = await load()
    const res = await createSlotAction(INPUT)
    expect(res?.data).toEqual({ ok: true, blockingEventTitle: null })
    expect(listTenantEventsInRange).not.toHaveBeenCalled()
  })

  it('查活動失敗 → 時段已新增，動作仍算成功（回 null）並留紀錄', async () => {
    createSupabaseServerClient.mockResolvedValue(insertClient())
    listTenantEventsInRange.mockRejectedValue(new Error('connection reset'))
    const { createSlotAction } = await load()
    const res = await createSlotAction(INPUT)
    expect(res?.serverError).toBeUndefined()
    expect(res?.data).toEqual({ ok: true, blockingEventTitle: null })
    expect(console.error).toHaveBeenCalled()
  })

  it('先確認服務屬於這個教練團隊（帶登入者的團隊）', async () => {
    const client = insertClient()
    createSupabaseServerClient.mockResolvedValue(client)
    const { createSlotAction } = await load()
    await createSlotAction(INPUT)
    expect(assertServiceInTenant).toHaveBeenCalledWith(client, SERVICE_ID, TENANT_ID)
  })

  it('服務不屬於這個教練團隊 → 擋下，不新增時段', async () => {
    const client = insertClient()
    createSupabaseServerClient.mockResolvedValue(client)
    const { AppError } = await import('@/lib/errors')
    assertServiceInTenant.mockRejectedValue(new AppError('SERVICE_NOT_FOUND', '服務不存在'))
    const { createSlotAction } = await load()
    const res = await createSlotAction(INPUT)
    expect(res?.serverError).toMatchObject({ code: 'SERVICE_NOT_FOUND', message: '服務不存在' })
    expect(client.insert).not.toHaveBeenCalled()
  })

  it('新增失敗 → 不查活動', async () => {
    createSupabaseServerClient.mockResolvedValue(insertClient({ message: 'boom' }))
    const { createSlotAction } = await load()
    const res = await createSlotAction(INPUT)
    expect(res?.serverError).toBeDefined()
    expect(listTenantEventsInRange).not.toHaveBeenCalled()
  })
})
