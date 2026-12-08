// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 教練端活動動作（src/app/(tenant)/events/actions.ts）與公開時段快取：
 * 活動會擋住帶活動教練同時間的時段（規格 §13.1），所以活動的建立、更新、開放、停止、重新開放、刪除
 * 寫入成功後，要清這個教練團隊公開時段的快取；寫入失敗不清。
 * （取消活動在名單頁，測試在 tests/unit/events-roster/roster-actions.test.ts）
 */
const requireTenantMember = vi.fn()
const createSupabaseServerClient = vi.fn()
const revalidatePath = vi.fn()
const revalidateTag = vi.fn()
const getTenantEvent = vi.fn()
const getEventSeatsTakenForMember = vi.fn()

vi.mock('server-only', () => ({}))
vi.mock('@/lib/events/flags', () => ({ EVENTS_ENABLED: true }))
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
vi.mock('@/lib/events/queries', () => ({
  getTenantEvent: (...args: unknown[]) => getTenantEvent(...args),
  getEventSeatsTakenForMember: (...args: unknown[]) => getEventSeatsTakenForMember(...args),
  getTenantPaymentSettings: vi.fn(async () => null),
  listEventQuestions: vi.fn(async () => []),
  listEventSignups: vi.fn(async () => []),
}))
vi.mock('@/app/(tenant)/events/_components/server-data', () => ({
  findBookingConflicts: vi.fn(async () => []),
}))
// 欄位檢查不是這裡要測的：一律當成通過
vi.mock('@/app/(tenant)/events/_components/event-form-logic', () => ({
  eventPayloadIssues: () => ({}),
  intentAllowed: () => true,
  storedPaymentMethod: () => 'onsite',
  storedRefundNote: () => '',
}))

const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '33333333-3333-4333-8333-333333333333'
const TAG = `public-slots-${TENANT_ID}`

type DbResult = { data: unknown; error: { message: string } | null }

/** 假的連線：from(表).insert/update/delete/select/eq… 串起來，await 時回傳 results[表.動作]（沒給就成功） */
function fakeClient(results: Record<string, DbResult> = {}) {
  const from = vi.fn((table: string) => {
    let op = 'select'
    const builder: Record<string, unknown> = {}
    for (const m of ['insert', 'update', 'delete']) {
      builder[m] = () => {
        op = m
        return builder
      }
    }
    for (const m of ['select', 'eq', 'in']) builder[m] = () => builder
    builder.then = (resolve: (v: unknown) => unknown) =>
      resolve(results[`${table}.${op}`] ?? { data: [{ id: EVENT_ID }], error: null })
    return builder
  })
  return { from }
}

function asMember() {
  requireTenantMember.mockResolvedValue({
    userId: 'u1',
    tenantId: TENANT_ID,
    memberId: 'm1',
    role: 'tenant_owner',
  })
}

const SAVE_INPUT = {
  eventId: EVENT_ID,
  title: '週末登山',
  description: '',
  location: '',
  startAt: '2027-01-10T01:00:00.000Z',
  endAt: '2027-01-10T04:00:00.000Z',
  hostMemberIds: ['44444444-4444-4444-8444-444444444444'],
  capacity: 10,
  maxPerSignup: 2,
  waitlistEnabled: true,
  fee: 0,
  paymentMethod: 'onsite' as const,
  holdHours: 24,
  noRefundDays: 3,
  refundNote: '',
  signupCloseAt: null,
  notifyNewSignup: false,
  questions: [],
}

const EXISTING = {
  id: EVENT_ID,
  tenant_id: TENANT_ID,
  status: 'open',
  signups_purged_at: null,
  start_at: '2027-01-10T01:00:00.000Z',
}

async function load() {
  return import('@/app/(tenant)/events/actions')
}

beforeEach(() => {
  requireTenantMember.mockReset()
  createSupabaseServerClient.mockReset()
  revalidatePath.mockReset()
  revalidateTag.mockReset()
  getTenantEvent.mockReset()
  getEventSeatsTakenForMember.mockReset()
  getEventSeatsTakenForMember.mockResolvedValue(0)
})

describe('建立、更新活動', () => {
  it.each([
    ['建立（草稿）', null, 'draft'],
    ['建立並開放報名', null, 'open'],
    ['更新已開放的活動', EXISTING, 'save'],
  ] as const)('%s 成功 → 清公開時段的快取', async (_label, existing, intent) => {
    asMember()
    getTenantEvent.mockResolvedValue(existing)
    createSupabaseServerClient.mockResolvedValue(fakeClient())
    const { saveEventAction } = await load()
    const res = await saveEventAction({ ...SAVE_INPUT, intent })
    expect(res?.data).toEqual({ eventId: EVENT_ID })
    expect(revalidateTag).toHaveBeenCalledTimes(1)
    expect(revalidateTag).toHaveBeenCalledWith(TAG)
  })

  it.each([
    ['建立時資料庫拒絕', null, 'draft', 'events.insert'],
    ['更新時資料庫拒絕', EXISTING, 'save', 'events.update'],
    ['開放報名時資料庫拒絕', null, 'open', 'events.update'],
  ] as const)('%s → 不清快取', async (_label, existing, intent, failing) => {
    asMember()
    getTenantEvent.mockResolvedValue(existing)
    createSupabaseServerClient.mockResolvedValue(
      fakeClient({ [failing]: { data: null, error: { message: 'NOT_ALLOWED' } } }),
    )
    const { saveEventAction } = await load()
    const res = await saveEventAction({ ...SAVE_INPUT, intent })
    expect(res?.serverError).toBeDefined()
    expect(revalidateTag).not.toHaveBeenCalled()
  })

  it('別的教練團隊的活動 → 不寫入、不清快取', async () => {
    asMember()
    getTenantEvent.mockResolvedValue({ ...EXISTING, tenant_id: 'other' })
    createSupabaseServerClient.mockResolvedValue(fakeClient())
    const { saveEventAction } = await load()
    const res = await saveEventAction({ ...SAVE_INPUT, intent: 'save' })
    expect(res?.serverError).toBeDefined()
    expect(revalidateTag).not.toHaveBeenCalled()
  })
  it('更新時讀不到已佔名額 → 擋下，不寫入、不清快取（不當成 0）', async () => {
    asMember()
    getTenantEvent.mockResolvedValue(EXISTING)
    getEventSeatsTakenForMember.mockRejectedValue(new Error('讀取失敗'))
    const client = fakeClient()
    createSupabaseServerClient.mockResolvedValue(client)
    const { saveEventAction } = await load()
    const res = await saveEventAction({ ...SAVE_INPUT, intent: 'save' })
    expect(res?.serverError).toBeDefined()
    expect(getEventSeatsTakenForMember).toHaveBeenCalledWith(client, EVENT_ID)
    expect(client.from).not.toHaveBeenCalledWith('events')
    expect(revalidateTag).not.toHaveBeenCalled()
  })
})

describe('停止報名、重新開放', () => {
  it.each(['closed', 'open'] as const)('改成 %s 成功 → 清公開時段的快取', async (to) => {
    asMember()
    createSupabaseServerClient.mockResolvedValue(fakeClient())
    const { changeEventStatusAction } = await load()
    const res = await changeEventStatusAction({ eventId: EVENT_ID, to })
    expect(res?.data).toEqual({ ok: true })
    expect(revalidateTag).toHaveBeenCalledWith(TAG)
  })

  it('資料庫拒絕 → 不清快取', async () => {
    asMember()
    createSupabaseServerClient.mockResolvedValue(
      fakeClient({ 'events.update': { data: null, error: { message: 'NOT_ALLOWED' } } }),
    )
    const { changeEventStatusAction } = await load()
    const res = await changeEventStatusAction({ eventId: EVENT_ID, to: 'closed' })
    expect(res?.serverError).toBeDefined()
    expect(revalidateTag).not.toHaveBeenCalled()
  })

  it('狀態已經不是預期的（一筆都沒改到）→ 不清快取', async () => {
    asMember()
    createSupabaseServerClient.mockResolvedValue(
      fakeClient({ 'events.update': { data: [], error: null } }),
    )
    const { changeEventStatusAction } = await load()
    const res = await changeEventStatusAction({ eventId: EVENT_ID, to: 'open' })
    expect(res?.serverError).toBeDefined()
    expect(revalidateTag).not.toHaveBeenCalled()
  })
})

describe('刪除草稿', () => {
  it('成功 → 清公開時段的快取', async () => {
    asMember()
    createSupabaseServerClient.mockResolvedValue(fakeClient())
    const { deleteDraftEventAction } = await load()
    const res = await deleteDraftEventAction({ eventId: EVENT_ID })
    expect(res?.data).toEqual({ ok: true })
    expect(revalidateTag).toHaveBeenCalledWith(TAG)
  })

  it('不是草稿（一筆都沒刪到）→ 不清快取', async () => {
    asMember()
    createSupabaseServerClient.mockResolvedValue(
      fakeClient({ 'events.delete': { data: [], error: null } }),
    )
    const { deleteDraftEventAction } = await load()
    const res = await deleteDraftEventAction({ eventId: EVENT_ID })
    expect(res?.serverError).toBeDefined()
    expect(revalidateTag).not.toHaveBeenCalled()
  })
})

describe('唯讀的撞期查詢不清快取', () => {
  it('checkBookingConflictsAction', async () => {
    asMember()
    createSupabaseServerClient.mockResolvedValue(fakeClient())
    const { checkBookingConflictsAction } = await load()
    const res = await checkBookingConflictsAction({
      hostMemberIds: ['44444444-4444-4444-8444-444444444444'],
      startAt: '2027-01-10T01:00:00.000Z',
      endAt: '2027-01-10T04:00:00.000Z',
    })
    expect(res?.data).toEqual({ conflicts: [] })
    expect(revalidateTag).not.toHaveBeenCalled()
  })
})
