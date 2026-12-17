// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MEMBER_HAS_FUTURE_WORK_MESSAGE,
  removalBlockedMessage,
} from '@/app/(tenant)/staff/removal-guard'

/**
 * Owner 移除助教 removeStaffAction（terry 2026-12-04 看板第 2 題「移除前擋下」）：
 * 還有未來時段或啟用中的重複規則就擋下、不改資料，提示白話、不含代碼；查詢失敗也不移除。
 * 不連資料庫，連線換成假的。
 */
const requireTenantOwner = vi.fn()
const createSupabaseAdminClient = vi.fn()
const revalidatePath = vi.fn()

vi.mock('@/lib/auth/get-session', () => ({
  requireTenantOwner: () => requireTenantOwner(),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseAdminClient: () => createSupabaseAdminClient(),
}))
vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
}))

const MEMBER_ID = '22222222-2222-4222-8222-222222222222'
const TENANT_ID = '44444444-4444-4444-8444-444444444444'

type CountResult = { count: number | null; error: { message: string } | null }

/** 假連線：成員查詢、兩個計數、更新；記下每張表的篩選條件與是否更新 */
function withDb(opts: {
  member?: Record<string, unknown> | null
  slots?: CountResult
  rules?: CountResult
  events?: CountResult
  updateError?: { message: string } | null
}) {
  const filters: Record<string, unknown[][]> = {}
  const updates: unknown[] = []
  const from = vi.fn((table: string) => {
    filters[table] ??= []
    const result: CountResult =
      table === 'availability_slots'
        ? (opts.slots ?? { count: 0, error: null })
        : table === 'events'
          ? (opts.events ?? { count: 0, error: null })
          : (opts.rules ?? { count: 0, error: null })
    const builder: Record<string, unknown> = {
      then: (resolve: (v: unknown) => unknown) => resolve(result),
      maybeSingle: async () => ({ data: opts.member ?? null, error: null }),
      update: (patch: unknown) => {
        updates.push(patch)
        return { eq: async () => ({ error: opts.updateError ?? null }) }
      },
    }
    for (const m of ['select', 'eq', 'neq', 'gt', 'contains']) {
      builder[m] = (...args: unknown[]) => {
        filters[table]!.push([m, ...args])
        return builder
      }
    }
    return builder
  })
  createSupabaseAdminClient.mockReturnValue({ from })
  return { filters, updates }
}

const STAFF = {
  id: MEMBER_ID,
  tenant_id: TENANT_ID,
  role: 'staff',
  display_name: '小王',
  invited_email: 'wang@example.com',
}

async function run() {
  const { removeStaffAction } = await import('@/app/(tenant)/staff/actions')
  return removeStaffAction({ memberId: MEMBER_ID })
}

beforeEach(() => {
  vi.clearAllMocks()
  requireTenantOwner.mockResolvedValue({ tenantId: TENANT_ID })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('removalBlockedMessage', () => {
  it('都沒有 → null（可以移除）', () => {
    expect(removalBlockedMessage('小王', 0, 0, 0)).toBeNull()
  })
  it('時段與規則都有', () => {
    expect(removalBlockedMessage('小王', 5, 1, 0)).toBe(
      '小王還有 5 個未來時段、1 個啟用中的重複規則，請先在行事曆關閉或刪除這些時段、到「重複規則」停用規則，再移除',
    )
  })
  it('只有時段', () => {
    expect(removalBlockedMessage('小王', 1, 0, 0)).toBe(
      '小王還有 1 個未來時段，請先在行事曆關閉或刪除這些時段，再移除',
    )
  })
  it('只有活動', () => {
    expect(removalBlockedMessage('小王', 0, 0, 1)).toBe(
      '小王還有 1 場還沒結束的活動，請先到活動改「帶活動的教練」、取消活動或刪除草稿，再移除',
    )
  })
  it('三樣都有：依時段、規則、活動的順序', () => {
    expect(removalBlockedMessage('小王', 2, 1, 3)).toBe(
      '小王還有 2 個未來時段、1 個啟用中的重複規則、3 場還沒結束的活動，請先在行事曆關閉或刪除這些時段、到「重複規則」停用規則、到活動改「帶活動的教練」、取消活動或刪除草稿，再移除',
    )
  })
  it('只有規則', () => {
    expect(removalBlockedMessage('小王', 0, 2, 0)).toBe(
      '小王還有 2 個啟用中的重複規則，請先到「重複規則」停用規則，再移除',
    )
  })
})

describe('removeStaffAction', () => {
  it('沒有未來時段與啟用中的規則 → 移除（status 改 removed）', async () => {
    const db = withDb({ member: STAFF })
    const res = await run()
    expect(res?.data).toEqual({ ok: true })
    expect(db.updates).toEqual([{ status: 'removed' }])
    expect(revalidatePath).toHaveBeenCalledWith('/staff')
  })

  it('查的是這位成員、沒取消、開始時間在現在之後的時段，與啟用中的規則', async () => {
    const db = withDb({ member: STAFF })
    await run()
    const slotFilters = db.filters['availability_slots']!
    expect(slotFilters).toContainEqual(['eq', 'member_id', MEMBER_ID])
    expect(slotFilters).toContainEqual(['neq', 'status', 'cancelled'])
    expect(slotFilters.some(([m, col]) => m === 'gt' && col === 'start_at')).toBe(true)
    expect(db.filters['recurring_rules']).toEqual(
      expect.arrayContaining([
        ['eq', 'member_id', MEMBER_ID],
        ['eq', 'is_active', true],
      ]),
    )
  })

  it('還有未來時段與規則 → 擋下、不更新，提示含名字與數量', async () => {
    const db = withDb({
      member: STAFF,
      slots: { count: 5, error: null },
      rules: { count: 1, error: null },
    })
    const res = await run()
    expect(res?.serverError?.code).toBe('MEMBER_HAS_FUTURE_SLOTS')
    expect(res?.serverError?.message).toBe(removalBlockedMessage('小王', 5, 1, 0))
    expect(db.updates).toEqual([])
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it('沒有名字時用 Email 的帳號部分或身分稱呼', async () => {
    withDb({
      member: { ...STAFF, display_name: null },
      slots: { count: 2, error: null },
    })
    const res = await run()
    expect(res?.serverError?.message).not.toContain('null')
    expect(res?.serverError?.message).toMatch(/還有 2 個未來時段/)
  })

  it('查時段失敗 → 不移除，白話訊息不含技術原因', async () => {
    const db = withDb({ member: STAFF, slots: { count: null, error: { message: 'boom' } } })
    const res = await run()
    expect(res?.serverError?.code).toBe('REMOVE_CHECK_FAILED')
    expect(res?.serverError?.message).not.toContain('boom')
    expect(db.updates).toEqual([])
  })

  it('查的是這個團隊、他帶的、沒取消、結束時間在現在之後的活動', async () => {
    const db = withDb({ member: STAFF })
    await run()
    const f = db.filters['events']!
    expect(f).toContainEqual(['eq', 'tenant_id', TENANT_ID])
    expect(f).toContainEqual(['contains', 'host_member_ids', [MEMBER_ID]])
    expect(f).toContainEqual(['neq', 'status', 'cancelled'])
    expect(f.some(([m, col]) => m === 'gt' && col === 'end_at')).toBe(true)
  })

  it('還有沒結束的活動 → 擋下、不更新', async () => {
    const db = withDb({ member: STAFF, events: { count: 1, error: null } })
    const res = await run()
    expect(res?.serverError?.code).toBe('MEMBER_HAS_FUTURE_SLOTS')
    expect(res?.serverError?.message).toBe(removalBlockedMessage('小王', 0, 0, 1))
    expect(db.updates).toEqual([])
  })

  it('查活動失敗 → 不移除', async () => {
    const db = withDb({ member: STAFF, events: { count: null, error: { message: 'boom' } } })
    const res = await run()
    expect(res?.serverError?.code).toBe('REMOVE_CHECK_FAILED')
    expect(db.updates).toEqual([])
  })

  it('查完之後被資料庫那一道擋下 → 白話通用提示，不帶資料庫原文', async () => {
    withDb({
      member: STAFF,
      updateError: { message: 'MEMBER_HAS_FUTURE_SLOTS' },
    })
    const res = await run()
    expect(res?.serverError?.code).toBe('MEMBER_HAS_FUTURE_SLOTS')
    expect(res?.serverError?.message).toBe(MEMBER_HAS_FUTURE_WORK_MESSAGE)
    expect(res?.serverError?.message).not.toContain('MEMBER_HAS')
  })

  it('查規則失敗 → 不移除', async () => {
    const db = withDb({ member: STAFF, rules: { count: null, error: { message: 'boom' } } })
    const res = await run()
    expect(res?.serverError?.code).toBe('REMOVE_CHECK_FAILED')
    expect(db.updates).toEqual([])
  })

  it('更新失敗 → 白話訊息，不帶資料庫原文', async () => {
    withDb({ member: STAFF, updateError: { message: 'connection reset raw' } })
    const res = await run()
    expect(res?.serverError?.code).toBe('REMOVE_FAILED')
    expect(res?.serverError?.message).toBe('移除失敗，請稍後再試')
  })

  it('Owner 不能被移除、別團隊的成員找不到（都不更新）', async () => {
    let db = withDb({ member: { ...STAFF, role: 'owner' } })
    expect((await run())?.serverError?.code).toBe('CANNOT_REMOVE_OWNER')
    expect(db.updates).toEqual([])
    db = withDb({ member: { ...STAFF, tenant_id: 'other' } })
    expect((await run())?.serverError?.message).toBeTruthy()
    expect(db.updates).toEqual([])
  })
})
