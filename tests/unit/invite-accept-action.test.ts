// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 接受邀請（系統檢視資安第 8 條、操作負擔 T5b）：
 *   - 新成員：邀請那一列掛到目前登入者
 *   - 之前在這個團隊被移除過：恢復原本那一列、邀請那一列作廢，不新增一列（不再出現 duplicate key）
 *   - 已是別家團隊的有效成員：擋下並說明；已是這個團隊的成員：擋下
 *   - 寫入帶「仍是邀請中」條件：兩人同時接受同一個邀請只成立一個
 *   - 錯誤一律白話，不露資料庫原文
 */
const TENANT = 'tenant-a'
const OTHER_TENANT = 'tenant-b'
const TOKEN = 'a'.repeat(64)
const USER = 'user-1'

const h = vi.hoisted(() => ({
  client: null as unknown,
  session: { userId: 'user-1', email: 'staff@example.com' } as {
    userId: string
    email: string | null
  },
  redirect: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: h.redirect }))
vi.mock('@/lib/auth/get-session', () => ({
  requireSession: async () => h.session,
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseAdminClient: () => h.client,
}))

import { acceptInviteAction } from '@/app/invite/[token]/actions'

type Member = {
  id: string
  tenant_id: string
  user_id: string | null
  role: 'owner' | 'staff'
  status: 'active' | 'invited' | 'removed'
  invited_email: string | null
  invite_token: string | null
  invite_expires_at: string | null
}

type Failures = { lookup?: string; memberships?: string; update?: (id: string) => string | null }

/**
 * 假的 tenant_members：讀取依 eq 條件過濾；寫入時才比對條件（像資料庫一樣一次判斷完）、回改到的列。
 * 也模擬「同一個人同一個團隊只能有一列」的唯一限制。gate 讓兩個請求都讀完再一起寫。
 */
function fakeDb(initial: Member[], opts: { gate?: Promise<void>; fail?: Failures } = {}) {
  const rows = initial.map((r) => ({ ...r }))
  const updates: Array<{ id: unknown; values: Record<string, unknown> }> = []

  function from(table: string) {
    if (table !== 'tenant_members') throw new Error(`測試沒有準備資料表 ${table}`)
    const filters: Array<[string, unknown]> = []
    const match = (r: Member) => filters.every(([c, v]) => (r as Record<string, unknown>)[c] === v)

    const read = {
      select: () => read,
      eq: (c: string, v: unknown) => {
        filters.push([c, v])
        return read
      },
      maybeSingle: async () => {
        if (opts.fail?.lookup) return { data: null, error: { message: opts.fail.lookup } }
        const found = rows.filter(match)
        return { data: found[0] ? { ...found[0] } : null, error: null }
      },
      then: (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
        Promise.resolve(
          opts.fail?.memberships
            ? { data: null, error: { message: opts.fail.memberships } }
            : { data: rows.filter(match).map((r) => ({ ...r })), error: null },
        ).then(onF, onR),
      update: (values: Record<string, unknown>) => {
        const write = {
          eq: (c: string, v: unknown) => {
            filters.push([c, v])
            return write
          },
          select: () => write,
          then: (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
            (async () => {
              if (opts.gate) await opts.gate
              const id = filters.find(([c]) => c === 'id')?.[1] as string
              const injected = opts.fail?.update?.(id)
              if (injected) return { data: null, error: { message: injected } }
              const targets = rows.filter(match)
              for (const t of targets) {
                const next = { ...t, ...values } as Member
                const dup = rows.some(
                  (o) =>
                    o.id !== t.id &&
                    next.user_id !== null &&
                    o.user_id === next.user_id &&
                    o.tenant_id === next.tenant_id,
                )
                if (dup)
                  return {
                    data: null,
                    error: {
                      message:
                        'duplicate key value violates unique constraint "tenant_members_tenant_user_unique"',
                    },
                  }
              }
              for (const t of targets) {
                Object.assign(t, values)
                updates.push({ id: t.id, values })
              }
              return { data: targets.map((t) => ({ id: t.id })), error: null }
            })().then(onF, onR),
        }
        return write
      },
    }
    return read
  }

  return { client: { from }, rows, updates }
}

function inviteRow(over: Partial<Member> = {}): Member {
  return {
    id: 'invite-1',
    tenant_id: TENANT,
    user_id: null,
    role: 'staff',
    status: 'invited',
    invited_email: 'staff@example.com',
    invite_token: TOKEN,
    invite_expires_at: new Date(Date.now() + 86400_000).toISOString(),
    ...over,
  }
}

const find = (rows: Member[], id: string) => rows.find((r) => r.id === id)!

beforeEach(() => {
  h.redirect.mockReset()
  h.session = { userId: USER, email: 'staff@example.com' }
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('acceptInviteAction：新成員', () => {
  it('邀請那一列掛到目前登入者、改成有效、清掉邀請碼，導到後台', async () => {
    const db = fakeDb([inviteRow()])
    h.client = db.client

    const res = await acceptInviteAction({ token: TOKEN })

    expect(res?.serverError).toBeUndefined()
    expect(find(db.rows, 'invite-1')).toMatchObject({
      user_id: USER,
      status: 'active',
      invite_token: null,
      invite_expires_at: null,
    })
    expect(h.redirect).toHaveBeenCalledWith('/dashboard')
  })
})

describe('acceptInviteAction：之前在這個團隊被移除過（T5b）', () => {
  const removedRow: Member = {
    id: 'member-old',
    tenant_id: TENANT,
    user_id: USER,
    role: 'staff',
    status: 'removed',
    invited_email: 'staff@example.com',
    invite_token: null,
    invite_expires_at: null,
  }

  it('恢復原本那一列、邀請那一列作廢，不新增一列，也不出現 duplicate key', async () => {
    const db = fakeDb([removedRow, inviteRow()])
    h.client = db.client

    const res = await acceptInviteAction({ token: TOKEN })

    expect(res?.serverError).toBeUndefined()
    expect(find(db.rows, 'member-old')).toMatchObject({ status: 'active', user_id: USER })
    expect(find(db.rows, 'invite-1')).toMatchObject({
      status: 'removed',
      user_id: null,
      invite_token: null,
      invite_expires_at: null,
    })
    expect(db.rows.filter((r) => r.user_id === USER)).toHaveLength(1)
    expect(h.redirect).toHaveBeenCalledWith('/dashboard')
  })

  it('恢復原本那一列失敗 → 白話、不露原文，邀請還原可再按一次', async () => {
    const db = fakeDb([removedRow, inviteRow()], {
      fail: { update: (id) => (id === 'member-old' ? 'connection reset' : null) },
    })
    h.client = db.client

    const res = await acceptInviteAction({ token: TOKEN })

    expect(res?.serverError?.message).toBe('接受邀請失敗，請稍後再試。')
    expect(find(db.rows, 'invite-1')).toMatchObject({ status: 'invited', invite_token: TOKEN })
    expect(find(db.rows, 'member-old').status).toBe('removed')
    expect(h.redirect).not.toHaveBeenCalled()
  })
})

describe('acceptInviteAction：帳號現況', () => {
  it('已是別家團隊的有效成員 → 擋下並說明，不動任何資料', async () => {
    const db = fakeDb([
      {
        id: 'member-b',
        tenant_id: OTHER_TENANT,
        user_id: USER,
        role: 'owner',
        status: 'active',
        invited_email: null,
        invite_token: null,
        invite_expires_at: null,
      },
      inviteRow(),
    ])
    h.client = db.client

    const res = await acceptInviteAction({ token: TOKEN })

    expect(res?.serverError?.message).toContain('已經是其他教練團隊的成員')
    expect(db.updates).toHaveLength(0)
    expect(h.redirect).not.toHaveBeenCalled()
  })

  it('別家團隊的成員資料是已移除 → 不擋，照常接受', async () => {
    const db = fakeDb([
      {
        id: 'member-b',
        tenant_id: OTHER_TENANT,
        user_id: USER,
        role: 'staff',
        status: 'removed',
        invited_email: null,
        invite_token: null,
        invite_expires_at: null,
      },
      inviteRow(),
    ])
    h.client = db.client

    const res = await acceptInviteAction({ token: TOKEN })

    expect(res?.serverError).toBeUndefined()
    expect(find(db.rows, 'invite-1').status).toBe('active')
  })

  it('已是這個團隊的有效成員 → 擋下，不動任何資料', async () => {
    const db = fakeDb([
      {
        id: 'member-a',
        tenant_id: TENANT,
        user_id: USER,
        role: 'staff',
        status: 'active',
        invited_email: null,
        invite_token: null,
        invite_expires_at: null,
      },
      inviteRow(),
    ])
    h.client = db.client

    const res = await acceptInviteAction({ token: TOKEN })

    expect(res?.serverError?.message).toBe('您已經是這個團隊的成員，不需要再接受邀請。')
    expect(db.updates).toHaveLength(0)
  })

  it('查帳號現有資料失敗 → 白話擋下，不接受邀請', async () => {
    const db = fakeDb([inviteRow()], { fail: { memberships: 'timeout' } })
    h.client = db.client

    const res = await acceptInviteAction({ token: TOKEN })

    expect(res?.serverError?.message).toBe('接受邀請失敗，請稍後再試。')
    expect(db.updates).toHaveLength(0)
  })
})

describe('acceptInviteAction：邀請狀態與寫入條件', () => {
  it('邀請已用過、已過期、Email 不符 → 沿用原本的白話', async () => {
    h.client = fakeDb([inviteRow({ status: 'active', user_id: 'someone' })]).client
    expect((await acceptInviteAction({ token: TOKEN }))?.serverError?.message).toBe(
      '此邀請已被使用',
    )

    h.client = fakeDb([inviteRow({ invite_expires_at: '2020-01-01T00:00:00Z' })]).client
    expect((await acceptInviteAction({ token: TOKEN }))?.serverError?.message).toBe('邀請已過期')

    h.client = fakeDb([inviteRow({ invited_email: 'other@example.com' })]).client
    expect((await acceptInviteAction({ token: TOKEN }))?.serverError?.message).toBe(
      '邀請的 Email 與您登入的帳號不符',
    )
  })

  it('兩人同時接受同一個邀請 → 只成立一個，另一個收到「此邀請已被使用」', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const db = fakeDb([inviteRow({ invited_email: null })], { gate })
    h.client = db.client

    const first = (async () => {
      h.session = { userId: 'user-1', email: 'a@example.com' }
      return acceptInviteAction({ token: TOKEN })
    })()
    await new Promise((r) => setTimeout(r, 0))
    h.session = { userId: 'user-2', email: 'b@example.com' }
    const second = acceptInviteAction({ token: TOKEN })
    await new Promise((r) => setTimeout(r, 0))
    release()
    const results = await Promise.all([first, second])

    expect(results.filter((r) => r?.serverError === undefined)).toHaveLength(1)
    expect(results.filter((r) => r?.serverError?.message === '此邀請已被使用')).toHaveLength(1)
    expect(db.updates).toHaveLength(1)
  })

  it('寫入時資料庫錯誤 → 白話，不露 duplicate key 等原文', async () => {
    const db = fakeDb([inviteRow()], {
      fail: {
        update: () =>
          'duplicate key value violates unique constraint "tenant_members_tenant_user_unique"',
      },
    })
    h.client = db.client

    const res = await acceptInviteAction({ token: TOKEN })

    expect(res?.serverError?.message).toBe('接受邀請失敗，請稍後再試。')
    expect(res?.serverError?.message).not.toContain('duplicate')
  })

  it('查邀請失敗 → 白話，不當成找不到', async () => {
    h.client = fakeDb([inviteRow()], { fail: { lookup: 'timeout' } }).client

    const res = await acceptInviteAction({ token: TOKEN })

    expect(res?.serverError?.message).toBe('接受邀請失敗，請稍後再試。')
  })
})
