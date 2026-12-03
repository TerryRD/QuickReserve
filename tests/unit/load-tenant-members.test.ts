// @vitest-environment node
/**
 * loadTenantMembers：Owner 直接讀成員表；助教讀不到其他成員時，
 * 用 tenant_team_member_names 補上同一教練團隊在職成員的名字。
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { loadTenantMembers } from '@/app/(tenant)/bookings/booking-access'

type Rows = Array<Record<string, unknown>>
function fakeClient(o: {
  table: Rows
  rpc?: { data: Rows | null; error: { code?: string; message: string } | null }
}) {
  const rpc = vi.fn(async () => o.rpc ?? { data: [], error: null })
  const client = {
    from: () => ({
      select: () => ({ eq: async () => ({ data: o.table, error: null }) }),
    }),
    rpc,
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { client: client as any, rpc }
}

const OWNER_ROW = {
  id: 'm-owner',
  user_id: 'u-owner',
  role: 'owner',
  display_name: '王教練',
  invited_email: null,
}
const SELF_ROW = {
  id: 'm-a',
  user_id: 'u-a',
  role: 'staff',
  display_name: null,
  invited_email: 'amy@x.test',
}

describe('loadTenantMembers', () => {
  it('Owner：讀得到整個成員表，不呼叫補名字的函式', async () => {
    const { client, rpc } = fakeClient({ table: [OWNER_ROW, SELF_ROW] })
    const r = await loadTenantMembers(client, 't1')
    expect(rpc).not.toHaveBeenCalled()
    expect(r.map((m) => m.name)).toEqual(['王教練', 'amy'])
  })

  it('助教：用 tenant_team_member_names 補上其他在職成員，自己那列不重複', async () => {
    const { client, rpc } = fakeClient({
      table: [SELF_ROW],
      rpc: {
        data: [
          { id: 'm-owner', user_id: 'u-owner', role: 'owner', display_name: '王教練' },
          { id: 'm-a', user_id: 'u-a', role: 'staff', display_name: 'amy' },
          { id: 'm-b', user_id: 'u-b', role: 'staff', display_name: null },
        ],
        error: null,
      },
    })
    const r = await loadTenantMembers(client, 't1')
    expect(rpc).toHaveBeenCalledWith('tenant_team_member_names', { p_tenant_id: 't1' })
    expect(r).toEqual([
      { id: 'm-a', userId: 'u-a', role: 'staff', name: 'amy' },
      { id: 'm-owner', userId: 'u-owner', role: 'owner', name: '王教練' },
      { id: 'm-b', userId: 'u-b', role: 'staff', name: '助教' },
    ])
  })

  it('助教：資料庫還沒有這支函式（PGRST202）→ 照舊只有自己', async () => {
    const { client } = fakeClient({
      table: [SELF_ROW],
      rpc: { data: null, error: { code: 'PGRST202', message: 'not found' } },
    })
    const r = await loadTenantMembers(client, 't1')
    expect(r.map((m) => m.id)).toEqual(['m-a'])
  })

  it('助教：其他讀取錯誤 → 丟出錯誤，不當成沒有成員', async () => {
    const { client } = fakeClient({
      table: [SELF_ROW],
      rpc: { data: null, error: { code: '42501', message: 'NOT_ALLOWED' } },
    })
    await expect(loadTenantMembers(client, 't1')).rejects.toThrow('讀取成員失敗')
  })
})
