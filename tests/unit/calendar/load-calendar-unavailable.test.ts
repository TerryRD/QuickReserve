// @vitest-environment node
// 行事曆的不可用時段（load-calendar-unavailable.ts；terry 看板第 8 題）：
//   - Owner：讀不可用時段表（含原因），不呼叫 team_unavailable_times
//   - 助教：自己的讀表（含原因）；別的教練的用 team_unavailable_times（只有時間、不帶原因）
//   - 資料庫還沒有那支函式（PGRST202）：助教照舊只有自己的；其他錯誤丟錯，不當成沒有不可用時段
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import { fakeAdmin, fakeBuilder } from '../helpers/fake-supabase'

vi.mock('server-only', () => ({}))

import { loadCalendarUnavailable } from '@/app/(tenant)/calendar/load-calendar-unavailable'

type AnyClient = SupabaseClient<Database>

const OWNER = { role: 'tenant_owner' as const, tenantId: 't1', memberId: 'm-owner' }
const STAFF = { role: 'tenant_staff' as const, tenantId: 't1', memberId: 'm-self' }
const FROM = new Date('2026-12-07T16:00:00.000Z')
const TO = new Date('2026-12-14T16:00:00.000Z')

const OWN_ROW = {
  id: 'e1',
  member_id: 'm-self',
  start_at: '2026-12-08T02:00:00.000Z',
  end_at: '2026-12-08T04:00:00.000Z',
  reason: '看醫生',
}
const TEAM_ROW = {
  id: 'e2',
  member_id: 'm-owner',
  start_at: '2026-12-09T02:00:00.000Z',
  end_at: '2026-12-09T04:00:00.000Z',
}

function load(
  client: ReturnType<typeof fakeAdmin>,
  session: typeof OWNER | typeof STAFF,
  memberIds: string[],
) {
  return loadCalendarUnavailable({
    supabase: client as unknown as AnyClient,
    session,
    memberIds,
    from: FROM,
    to: TO,
  })
}

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('Owner', () => {
  it('讀不可用時段表（含原因），帶檢視成員與期間；不呼叫 team_unavailable_times', async () => {
    const table = fakeBuilder({
      data: [{ ...OWN_ROW, member_id: 'm-staff', reason: '出國' }],
      error: null,
    })
    const client = fakeAdmin({ unavailable_events: () => table })
    const rows = await load(client, OWNER, ['m-owner', 'm-staff'])
    expect(rows).toEqual([
      {
        memberId: 'm-staff',
        startAt: OWN_ROW.start_at,
        endAt: OWN_ROW.end_at,
        reason: '出國',
        reasonHidden: false,
      },
    ])
    expect(table.in).toHaveBeenCalledWith('member_id', ['m-owner', 'm-staff'])
    expect(table.gte).toHaveBeenCalledWith('end_at', FROM.toISOString())
    expect(table.lt).toHaveBeenCalledWith('start_at', TO.toISOString())
    expect(client.rpc).not.toHaveBeenCalled()
  })

  it('讀取失敗：丟錯，不當成沒有不可用時段', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = fakeAdmin({
      unavailable_events: () => fakeBuilder({ data: null, error: { message: 'boom' } }),
    })
    await expect(load(client, OWNER, ['m-owner'])).rejects.toThrow('讀取不可用時段失敗')
  })
})

describe('助教', () => {
  it('只看自己：讀表（含原因），不呼叫 team_unavailable_times', async () => {
    const table = fakeBuilder({ data: [OWN_ROW], error: null })
    const client = fakeAdmin({ unavailable_events: () => table })
    const rows = await load(client, STAFF, ['m-self'])
    expect(rows).toEqual([
      {
        memberId: 'm-self',
        startAt: OWN_ROW.start_at,
        endAt: OWN_ROW.end_at,
        reason: '看醫生',
        reasonHidden: false,
      },
    ])
    expect(table.in).toHaveBeenCalledWith('member_id', ['m-self'])
    expect(client.rpc).not.toHaveBeenCalled()
  })

  it('看自己＋別的教練：自己的讀表帶原因；別的教練的用 team_unavailable_times，不帶原因', async () => {
    const table = fakeBuilder({ data: [OWN_ROW], error: null })
    const client = fakeAdmin(
      { unavailable_events: () => table },
      { team_unavailable_times: () => fakeBuilder({ data: [TEAM_ROW], error: null }) },
    )
    const rows = await load(client, STAFF, ['m-owner', 'm-self'])
    expect(table.in).toHaveBeenCalledWith('member_id', ['m-self'])
    expect(client.rpc).toHaveBeenCalledWith('team_unavailable_times', {
      p_tenant_id: 't1',
      p_member_ids: ['m-owner'],
      p_from: FROM.toISOString(),
      p_to: TO.toISOString(),
    })
    expect(rows).toEqual([
      {
        memberId: 'm-self',
        startAt: OWN_ROW.start_at,
        endAt: OWN_ROW.end_at,
        reason: '看醫生',
        reasonHidden: false,
      },
      {
        memberId: 'm-owner',
        startAt: TEAM_ROW.start_at,
        endAt: TEAM_ROW.end_at,
        reason: null,
        reasonHidden: true,
      },
    ])
  })

  it('只看別的教練：不讀表，只呼叫 team_unavailable_times', async () => {
    const client = fakeAdmin(
      {},
      { team_unavailable_times: () => fakeBuilder({ data: [TEAM_ROW], error: null }) },
    )
    const rows = await load(client, STAFF, ['m-owner'])
    expect(client.from).not.toHaveBeenCalled()
    expect(rows.map((r) => [r.memberId, r.reason, r.reasonHidden])).toEqual([
      ['m-owner', null, true],
    ])
  })

  it('資料庫還沒有 team_unavailable_times（PGRST202）：照舊只有自己的', async () => {
    const client = fakeAdmin(
      { unavailable_events: () => fakeBuilder({ data: [OWN_ROW], error: null }) },
      {
        team_unavailable_times: () =>
          fakeBuilder({ data: null, error: { code: 'PGRST202', message: 'not found' } }),
      },
    )
    const rows = await load(client, STAFF, ['m-owner', 'm-self'])
    expect(rows.map((r) => r.memberId)).toEqual(['m-self'])
  })

  it.each([
    ['函式回其他錯誤', { data: null, error: { code: '42501', message: 'NOT_ALLOWED' } }],
    ['函式沒有回傳資料', { data: null, error: null }],
  ])('%s：丟錯，不當成別的教練沒有不可用時段', async (_name, result) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = fakeAdmin(
      { unavailable_events: () => fakeBuilder({ data: [OWN_ROW], error: null }) },
      { team_unavailable_times: () => fakeBuilder(result) },
    )
    await expect(load(client, STAFF, ['m-owner', 'm-self'])).rejects.toThrow('讀取不可用時段失敗')
  })

  it('讀自己的失敗：丟錯', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = fakeAdmin({
      unavailable_events: () => fakeBuilder({ data: null, error: { message: 'boom' } }),
    })
    await expect(load(client, STAFF, ['m-self'])).rejects.toThrow('讀取不可用時段失敗')
  })
})

it('沒有檢視成員：不查資料庫', async () => {
  const client = fakeAdmin({})
  expect(await load(client, STAFF, [])).toEqual([])
  expect(client.from).not.toHaveBeenCalled()
  expect(client.rpc).not.toHaveBeenCalled()
})
