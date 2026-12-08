// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 購買核准／拒絕的狀態條件（系統檢視第 14 條）：
 *   寫入帶「仍是審核中」條件，改到 0 筆就擋下、不發通知、回白話。
 *   兩人同時按（一個核准一個拒絕、或兩個都核准）：只有先寫入的那個成功、只發一次通知，
 *   後到的收到「只能處理審核中的購買申請」，最後狀態以先成功的為準。
 */
const TENANT = '33333333-3333-4333-8333-333333333333'
const PURCHASE = '11111111-1111-4111-8111-111111111111'
const NOT_PENDING = '只能處理審核中的購買申請'

const h = vi.hoisted(() => ({
  client: null as unknown,
  notifyDecision: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth/get-session', () => ({
  requireTenantMember: async () => ({ userId: 'u1', tenantId: TENANT, memberId: 'm1' }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => h.client,
}))
vi.mock('@/lib/notify-booking', () => ({ notifyPurchaseDecision: h.notifyDecision }))

import {
  approvePurchaseAction,
  rejectPurchaseAction,
} from '@/app/(tenant)/packages/pending/purchase-actions'

type Row = Record<string, unknown> & { id: string; approval_status: string }

/**
 * 假的資料庫：一筆購買。讀取回當下的狀態；寫入時才比對 eq 條件（像資料庫一樣一次判斷完），
 * 符合才改並回改到的列。gate 讓兩個請求都先讀完、再一起寫，模擬兩人同時按。
 */
function fakeDb(initial: Row, gate?: Promise<void>) {
  const row: Row = { ...initial }
  const updates: Array<Record<string, unknown>> = []

  function from() {
    const read = {
      select: () => read,
      eq: () => read,
      maybeSingle: async () => ({ data: { ...row }, error: null }),
      update: (values: Record<string, unknown>) => {
        const filters: Array<[string, unknown]> = []
        const write = {
          eq: (col: string, val: unknown) => {
            filters.push([col, val])
            return write
          },
          select: () => write,
          then: (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
            (async () => {
              if (gate) await gate
              const match = filters.every(([c, v]) => row[c] === v)
              if (!match) return { data: [], error: null }
              Object.assign(row, values)
              updates.push(values)
              return { data: [{ id: row.id }], error: null }
            })().then(onF, onR),
        }
        return write
      },
    }
    return read
  }

  return { client: { from }, row, updates }
}

const pending: Row = {
  id: PURCHASE,
  tenant_id: TENANT,
  approval_status: 'pending_review',
  service_packages: { expires_in_days: 30 },
}

beforeEach(() => {
  h.notifyDecision.mockReset()
})

describe('購買核准／拒絕：寫入帶審核中條件', () => {
  it('審核中 → 核准成功、發一次通知', async () => {
    const db = fakeDb(pending)
    h.client = db.client

    const res = await approvePurchaseAction({ id: PURCHASE })

    expect(res?.serverError).toBeUndefined()
    expect(res?.data).toEqual({ ok: true })
    expect(db.row.approval_status).toBe('confirmed')
    expect(h.notifyDecision).toHaveBeenCalledTimes(1)
    expect(h.notifyDecision).toHaveBeenCalledWith(PURCHASE, 'approved', 'u1')
  })

  it('寫入當下已不是審核中（改到 0 筆）→ 核准擋下、回白話、不發通知', async () => {
    // 讀取時還是審核中，寫入前被別人拒絕了
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const db = fakeDb(pending, gate)
    h.client = db.client

    const pendingApprove = approvePurchaseAction({ id: PURCHASE })
    await new Promise((r) => setTimeout(r, 0))
    db.row.approval_status = 'rejected'
    release()
    const res = await pendingApprove

    expect(res?.serverError?.message).toBe(NOT_PENDING)
    expect(db.row.approval_status).toBe('rejected')
    expect(db.updates).toHaveLength(0)
    expect(h.notifyDecision).not.toHaveBeenCalled()
  })

  it('寫入當下已不是審核中（改到 0 筆）→ 拒絕擋下、回白話、不發通知', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const db = fakeDb(pending, gate)
    h.client = db.client

    const pendingReject = rejectPurchaseAction({ id: PURCHASE, reason: '方案有誤' })
    await new Promise((r) => setTimeout(r, 0))
    db.row.approval_status = 'confirmed'
    release()
    const res = await pendingReject

    expect(res?.serverError?.message).toBe(NOT_PENDING)
    expect(db.row.approval_status).toBe('confirmed')
    expect(h.notifyDecision).not.toHaveBeenCalled()
  })

  it('兩人同時按：一個核准、一個拒絕 → 只有一個成功、只發一次通知、狀態和通知一致', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const db = fakeDb(pending, gate)
    h.client = db.client

    const both = Promise.all([
      approvePurchaseAction({ id: PURCHASE }),
      rejectPurchaseAction({ id: PURCHASE, reason: '方案有誤' }),
    ])
    await new Promise((r) => setTimeout(r, 0))
    release()
    const [approveRes, rejectRes] = await both

    const succeeded = [approveRes, rejectRes].filter((r) => r?.data?.ok === true)
    const blocked = [approveRes, rejectRes].filter((r) => r?.serverError?.message === NOT_PENDING)
    expect(succeeded).toHaveLength(1)
    expect(blocked).toHaveLength(1)
    expect(db.updates).toHaveLength(1)
    expect(h.notifyDecision).toHaveBeenCalledTimes(1)

    const decision = h.notifyDecision.mock.calls[0]?.[1]
    expect(db.row.approval_status).toBe(decision === 'approved' ? 'confirmed' : 'rejected')
  })

  it('兩人同時按核准 → 只核准一次、只發一次通知', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const db = fakeDb(pending, gate)
    h.client = db.client

    const both = Promise.all([
      approvePurchaseAction({ id: PURCHASE }),
      approvePurchaseAction({ id: PURCHASE }),
    ])
    await new Promise((r) => setTimeout(r, 0))
    release()
    const results = await both

    expect(results.filter((r) => r?.data?.ok === true)).toHaveLength(1)
    expect(results.filter((r) => r?.serverError?.message === NOT_PENDING)).toHaveLength(1)
    expect(db.updates).toHaveLength(1)
    expect(h.notifyDecision).toHaveBeenCalledTimes(1)
  })

  it('先查就不是審核中 → 直接擋下、不寫入、不發通知', async () => {
    const db = fakeDb({ ...pending, approval_status: 'confirmed' })
    h.client = db.client

    const res = await rejectPurchaseAction({ id: PURCHASE, reason: '方案有誤' })

    expect(res?.serverError?.message).toBe(NOT_PENDING)
    expect(db.updates).toHaveLength(0)
    expect(h.notifyDecision).not.toHaveBeenCalled()
  })
})
