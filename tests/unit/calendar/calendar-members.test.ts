// @vitest-environment node
// 行事曆「檢視」下拉的成員清單與選取（calendar-members.ts）：
//   - Owner：讀成員表，預設看全部
//   - 助教：用 tenant_team_member_names 補上其他在職成員的名字，預設只看自己
//   - 資料庫還沒有那支函式（PGRST202）：助教照舊只有自己；其他錯誤丟錯，不當成只有自己
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import { fakeAdmin, fakeBuilder, type FakeBuilder } from '../helpers/fake-supabase'

vi.mock('server-only', () => ({}))

import {
  loadCalendarMembers,
  resolveMemberSelection,
  type CalendarMember,
} from '@/app/(tenant)/calendar/calendar-members'

type AnyClient = SupabaseClient<Database>

function builder(result: unknown) {
  const b = fakeBuilder(result) as FakeBuilder & Record<string, ReturnType<typeof vi.fn>>
  b.order = vi.fn(() => b)
  return b
}

const OWNER = { role: 'tenant_owner' as const, tenantId: 't1', memberId: 'm-owner' }
const STAFF = { role: 'tenant_staff' as const, tenantId: 't1', memberId: 'm-self' }

const TEAM = [
  { id: 'm-owner', user_id: 'u0', role: 'owner', display_name: '林雅婷' },
  { id: 'm-self', user_id: 'u1', role: 'staff', display_name: '王助教' },
  { id: 'm-other', user_id: 'u2', role: 'staff', display_name: null },
]

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('loadCalendarMembers：Owner', () => {
  it('讀在職成員；自己標「我」，助教用顯示名稱', async () => {
    const tm = builder({
      data: [
        { id: 'm-owner', role: 'owner', display_name: null, invited_email: null, user_id: 'u0' },
        { id: 'm-s', role: 'staff', display_name: '陳教練', invited_email: null, user_id: 'u2' },
      ],
      error: null,
    })
    const client = fakeAdmin({ tenant_members: () => tm })
    const members = await loadCalendarMembers(client as unknown as AnyClient, OWNER)
    expect(members).toEqual([
      { id: 'm-owner', role: 'owner', label: '我', isSelf: true },
      { id: 'm-s', role: 'staff', label: '陳教練', isSelf: false },
    ])
    expect(tm.eq).toHaveBeenCalledWith('status', 'active')
    expect(client.rpc).not.toHaveBeenCalled()
  })

  it('讀取失敗：丟錯，不當成沒有成員', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = fakeAdmin({
      tenant_members: () => builder({ data: null, error: { message: 'boom' } }),
    })
    await expect(loadCalendarMembers(client as unknown as AnyClient, OWNER)).rejects.toThrow(
      '讀取成員失敗',
    )
  })
})

describe('loadCalendarMembers：助教', () => {
  it('用 tenant_team_member_names 補上其他在職成員；Owner 在前、自己標「我」，沒名字的退回身分字', async () => {
    const client = fakeAdmin(
      {},
      { tenant_team_member_names: () => builder({ data: TEAM, error: null }) },
    )
    const members = await loadCalendarMembers(client as unknown as AnyClient, STAFF)
    expect(client.rpc).toHaveBeenCalledWith('tenant_team_member_names', { p_tenant_id: 't1' })
    expect(members.map((m) => [m.id, m.role, m.label, m.isSelf])).toEqual([
      ['m-owner', 'owner', '林雅婷', false],
      ['m-self', 'staff', '我', true],
      ['m-other', 'staff', '助教', false],
    ])
    // 助教讀不到成員表的別人，不查成員表
    expect(client.from).not.toHaveBeenCalled()
  })

  it('資料庫還沒有這支函式（PGRST202）：照舊只有自己', async () => {
    const client = fakeAdmin(
      {},
      {
        tenant_team_member_names: () =>
          builder({ data: null, error: { code: 'PGRST202', message: 'not found' } }),
      },
    )
    await expect(loadCalendarMembers(client as unknown as AnyClient, STAFF)).resolves.toEqual([
      { id: 'm-self', role: 'staff', label: '我', isSelf: true },
    ])
  })

  it('其他錯誤（例如沒有權限 42501）或沒有回傳資料：丟錯，不當成只有自己', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const denied = fakeAdmin(
      {},
      {
        tenant_team_member_names: () =>
          builder({ data: null, error: { code: '42501', message: 'forbidden' } }),
      },
    )
    await expect(loadCalendarMembers(denied as unknown as AnyClient, STAFF)).rejects.toThrow(
      '讀取成員失敗',
    )
    const empty = fakeAdmin(
      {},
      { tenant_team_member_names: () => builder({ data: null, error: null }) },
    )
    await expect(loadCalendarMembers(empty as unknown as AnyClient, STAFF)).rejects.toThrow(
      '讀取成員失敗',
    )
  })
})

describe('resolveMemberSelection', () => {
  const members: CalendarMember[] = [
    { id: 'm-owner', role: 'owner', label: '林雅婷', isSelf: false },
    { id: 'm-self', role: 'staff', label: '我', isSelf: true },
    { id: 'm-other', role: 'staff', label: '陳教練', isSelf: false },
  ]
  const pick = (membersParam: string | undefined, defaultSelfOnly: boolean, list = members) =>
    resolveMemberSelection({ membersParam, members: list, selfId: 'm-self', defaultSelfOnly })

  it('助教沒帶參數：只看自己（新增時段按鈕照舊），不算篩選', () => {
    expect(pick(undefined, true)).toEqual({
      selectedIds: ['m-self'],
      effectiveIds: ['m-self'],
      isFiltered: false,
    })
  })

  it('助教 members=all：看全部，算篩選（顯示清除標籤，清掉回到只看自己）', () => {
    expect(pick('all', true)).toEqual({
      selectedIds: ['m-owner', 'm-self', 'm-other'],
      effectiveIds: ['m-owner', 'm-self', 'm-other'],
      isFiltered: true,
    })
  })

  it('Owner 沒帶參數或 members=all：看全部，不算篩選（行為不變）', () => {
    for (const param of [undefined, 'all']) {
      expect(pick(param, false)).toMatchObject({
        selectedIds: ['m-owner', 'm-self', 'm-other'],
        isFiltered: false,
      })
    }
  })

  it('勾選幾位：只留清單裡有的（不在教練團隊的編號忽略）', () => {
    expect(pick('m-other,m-x', true)).toEqual({
      selectedIds: ['m-other'],
      effectiveIds: ['m-other'],
      isFiltered: true,
    })
  })

  it('勾選的都不在清單：退回只看自己', () => {
    expect(pick('m-x', true)).toMatchObject({ selectedIds: [], effectiveIds: ['m-self'] })
  })

  it('只有自己一位成員：不顯示清除標籤', () => {
    expect(pick('all', true, [members[1]!]).isFiltered).toBe(false)
  })
})
