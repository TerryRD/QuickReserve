// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 購買的核准、拒絕、送審：資料庫擋下時，畫面拿到的是白話，不是 PACKAGE_MISMATCH 這類代碼或資料庫原文。
 * （正式庫有 1 筆待審購買掛了別團隊的方案，Owner 按核准一定會碰到。）
 */
const TENANT = '33333333-3333-4333-8333-333333333333'
const PURCHASE = '11111111-1111-4111-8111-111111111111'
const PACKAGE = '22222222-2222-4222-8222-222222222222'

const h = vi.hoisted(() => ({
  client: null as unknown,
  notifyDecision: vi.fn(),
  notifyRequested: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth/get-session', () => ({
  requireTenantMember: async () => ({ userId: 'u1', tenantId: TENANT, memberId: 'm1' }),
  requireSession: async () => ({ userId: 'cust-1' }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => h.client,
}))
vi.mock('@/lib/notify-booking', () => ({
  notifyPurchaseDecision: h.notifyDecision,
  notifyPurchaseRequested: h.notifyRequested,
}))

/** 依表名回假資料：讀取那一筆、寫入回 writeError */
function fakeClient(row: Record<string, unknown>, writeError: { message: string } | null) {
  const read = {
    select: () => read,
    eq: () => read,
    maybeSingle: async () => ({ data: row, error: null }),
  }
  const write = {
    eq: () => write,
    select: () => write,
    single: async () => ({ data: writeError ? null : { id: PURCHASE }, error: writeError }),
    then: (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
      Promise.resolve({ data: writeError ? null : [{ id: PURCHASE }], error: writeError }).then(
        onF,
        onR,
      ),
  }
  return {
    from: () => ({
      ...read,
      update: () => write,
      insert: () => write,
      upsert: async () => ({ error: null }),
    }),
  }
}

beforeEach(() => {
  h.notifyDecision.mockReset()
  h.notifyRequested.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('approvePurchaseAction', () => {
  const pending = {
    id: PURCHASE,
    tenant_id: TENANT,
    approval_status: 'pending_review',
    service_packages: { expires_in_days: 30 },
  }

  it('資料庫回 PACKAGE_MISMATCH → 白話告訴 Owner 請按拒絕，不發通知', async () => {
    h.client = fakeClient(pending, { message: 'PACKAGE_MISMATCH' })
    const { approvePurchaseAction } =
      await import('@/app/(tenant)/packages/pending/purchase-actions')
    const res = await approvePurchaseAction({ id: PURCHASE })
    expect(res?.serverError?.message).toContain('請按「拒絕」')
    expect(res?.serverError?.message).not.toContain('PACKAGE_MISMATCH')
    expect(h.notifyDecision).not.toHaveBeenCalled()
  })

  it('其他資料庫錯誤 → 核准失敗的白話，不帶原文', async () => {
    h.client = fakeClient(pending, { message: 'connection reset' })
    const { approvePurchaseAction } =
      await import('@/app/(tenant)/packages/pending/purchase-actions')
    const res = await approvePurchaseAction({ id: PURCHASE })
    expect(res?.serverError?.message).toBe('核准失敗，請稍後再試。')
  })
})

describe('rejectPurchaseAction', () => {
  it('資料庫錯誤 → 拒絕失敗的白話，不帶原文', async () => {
    h.client = fakeClient(
      { tenant_id: TENANT, approval_status: 'pending_review' },
      { message: 'connection reset' },
    )
    const { rejectPurchaseAction } =
      await import('@/app/(tenant)/packages/pending/purchase-actions')
    const res = await rejectPurchaseAction({ id: PURCHASE, reason: '方案有誤' })
    expect(res?.serverError?.message).toBe('拒絕失敗，請稍後再試。')
  })
})

describe('requestPurchaseAction', () => {
  const pkg = {
    id: PACKAGE,
    tenant_id: TENANT,
    service_id: 'svc-1',
    class_count: 5,
    is_active: true,
  }

  it('方案剛好被下架（資料庫回 PURCHASE_REQUEST_INVALID）→ 方案目前無法申請', async () => {
    h.client = fakeClient(pkg, { message: 'PURCHASE_REQUEST_INVALID' })
    const { requestPurchaseAction } =
      await import('@/app/[tenantSlug]/packages/purchase-request-action')
    const res = await requestPurchaseAction({
      packageId: PACKAGE,
      paymentSelfReported: 'claimed_paid',
    })
    expect(res?.serverError?.message).toBe('這個方案目前無法申請，請重新整理頁面後再試。')
    expect(h.notifyRequested).not.toHaveBeenCalled()
  })
})
