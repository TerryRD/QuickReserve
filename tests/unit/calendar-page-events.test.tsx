// @vitest-environment node
// 教練端行事曆頁（page.tsx）查活動的接線：
//   - 開關沒開：不查活動（讀取函式沒被呼叫），沒有活動、沒有提示
//   - 開關打開：只顯示「檢視成員」篩選到的教練所帶的活動，人數統計在伺服器端算好
//   - 活動或統計讀取失敗：時段照常傳下去，另外帶「讀取失敗」讓畫面上方提示
// 不連任何資料庫：連線與活動的讀取都換成假的。
import type { ReactElement, ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAdmin, fakeBuilder, type FakeBuilder } from './helpers/fake-supabase'

vi.setConfig({ testTimeout: 20_000 })

const h = vi.hoisted(() => ({ enabled: true, client: null as unknown }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/events/flags', () => ({
  get EVENTS_ENABLED() {
    return h.enabled
  },
}))
vi.mock('@/lib/auth/get-session', () => ({
  requireTenantMember: vi.fn(async () => ({
    role: 'tenant_owner',
    tenantId: 'tenant-1',
    memberId: 'm-self',
  })),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => h.client),
  createSupabaseAdminClient: vi.fn(),
}))

const listTenantEventsInRange = vi.fn()
const listSignupStatRows = vi.fn()
vi.mock('@/lib/events/queries', () => ({
  listTenantEventsInRange: (...args: unknown[]) => listTenantEventsInRange(...args),
  listSignupStatRows: (...args: unknown[]) => listSignupStatRows(...args),
}))

import { AppError } from '@/lib/errors'
import CalendarPage from '@/app/(tenant)/calendar/page'
import CalendarPanel from '@/app/(tenant)/calendar/calendar-panel'

function builder(result: unknown) {
  const b = fakeBuilder(result) as FakeBuilder & Record<string, ReturnType<typeof vi.fn>>
  b.order = vi.fn(() => b)
  // 時段與預約分頁讀（load-calendar-slots.ts）
  b.range = vi.fn(() => b)
  return b
}

const SLOT = {
  id: 'slot-1',
  start_at: '2026-12-02T04:00:00.000Z',
  end_at: '2026-12-02T05:00:00.000Z',
  status: 'available',
  member_id: 'm-self',
  service_id: 'svc-1',
  services: { name: '一對一課程', max_capacity: 1 },
}

function useClient() {
  h.client = fakeAdmin(
    {
      tenant_members: () =>
        builder({
          data: [
            { id: 'm-self', role: 'owner', display_name: null, invited_email: null, user_id: 'u1' },
            {
              id: 'm-other',
              role: 'staff',
              display_name: '陳教練',
              invited_email: null,
              user_id: 'u2',
            },
          ],
          error: null,
        }),
      availability_slots: () => builder({ data: [SLOT], error: null }),
      bookings: () => builder({ data: [], error: null }),
      services: () => builder({ data: [], error: null }),
      unavailable_events: () => builder({ data: [], error: null }),
    },
    {
      // 第 2 階段：行事曆頁多查審核中請假申請的預約 id（時段視窗的「請假申請」標記），
      // 由資料庫函式 team_pending_leave_booking_ids 提供，不直接讀請假申請表
      team_pending_leave_booking_ids: () => builder({ data: [], error: null }),
    },
  )
}

const EVENT_ROWS = [
  {
    id: 'e-self',
    title: '新春桌球體驗營',
    start_at: '2026-12-02T02:00:00.000Z',
    end_at: '2026-12-02T04:00:00.000Z',
    status: 'open',
    host_member_ids: ['m-self'],
    capacity: 12,
  },
  {
    id: 'e-other',
    title: '冬季兩日集訓',
    start_at: '2026-12-02T02:00:00.000Z',
    end_at: '2026-12-03T10:00:00.000Z',
    status: 'closed',
    host_member_ids: ['m-other'],
    capacity: 20,
  },
]

type PanelProps = React.ComponentProps<typeof CalendarPanel>

/** 在頁面回傳的元素樹裡找 CalendarPanel 的 props */
function findPanelProps(node: ReactNode): PanelProps | null {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findPanelProps(child)
      if (found) return found
    }
    return null
  }
  const el = node as ReactElement<{ children?: ReactNode }>
  if (el.type === CalendarPanel) return el.props as unknown as PanelProps
  return findPanelProps(el.props?.children)
}

async function renderPage(searchParams: Record<string, string> = { week: '2026-12-02' }) {
  const tree = await CalendarPage({ searchParams: Promise.resolve(searchParams) })
  const props = findPanelProps(tree)
  expect(props, '頁面上找不到 CalendarPanel').not.toBeNull()
  return props!
}

beforeEach(() => {
  h.enabled = true
  listTenantEventsInRange.mockReset()
  listSignupStatRows.mockReset()
  useClient()
})

describe('行事曆頁：活動功能的開關', () => {
  it('沒開：不查活動與統計，沒有活動、沒有提示，時段照常', async () => {
    h.enabled = false
    const props = await renderPage()
    expect(listTenantEventsInRange).not.toHaveBeenCalled()
    expect(listSignupStatRows).not.toHaveBeenCalled()
    expect(props.events).toEqual([])
    expect(props.eventsLoadFailed).toBe(false)
    expect(props.slots.map((s) => s.id)).toEqual(['slot-1'])
  })
})

describe('行事曆頁：開關打開', () => {
  it('查這一週（台灣日界）的活動；統計只查顯示得到的活動，在伺服器端算好', async () => {
    listTenantEventsInRange.mockResolvedValue(EVENT_ROWS)
    listSignupStatRows.mockResolvedValue([
      {
        event_id: 'e-self',
        status: 'paid',
        headcount: 3,
        hold_expires_at: null,
        refund_state: null,
      },
    ])
    // 只看自己
    const props = await renderPage({ week: '2026-12-02', members: 'm-self' })
    expect(listTenantEventsInRange).toHaveBeenCalledWith(
      h.client,
      'tenant-1',
      '2026-11-29T16:00:00.000Z',
      '2026-12-06T16:00:00.000Z',
    )
    expect(listSignupStatRows).toHaveBeenCalledWith(h.client, ['e-self'])
    expect(props.eventsLoadFailed).toBe(false)
    expect(props.events).toEqual([
      expect.objectContaining({
        id: 'e-self',
        hostLabels: ['我'],
        isOwnHost: true,
        seatsTaken: 3,
        capacity: 12,
      }),
    ])
  })

  it('看全部成員：別的教練帶的活動也出現，名稱用成員名稱', async () => {
    listTenantEventsInRange.mockResolvedValue(EVENT_ROWS)
    listSignupStatRows.mockResolvedValue([])
    const props = await renderPage()
    expect(props.events!.map((e) => [e.id, e.hostLabels, e.isOwnHost])).toEqual([
      ['e-self', ['我'], true],
      ['e-other', ['陳教練'], false],
    ])
  })

  it('活動讀取失敗：時段照常傳下去，帶讀取失敗讓畫面提示', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    listTenantEventsInRange.mockRejectedValue(new AppError('EVENT_READ_FAILED', 'x'))
    const props = await renderPage()
    expect(props.eventsLoadFailed).toBe(true)
    expect(props.events).toEqual([])
    expect(props.slots.map((s) => s.id)).toEqual(['slot-1'])
    expect(listSignupStatRows).not.toHaveBeenCalled()
  })

  it('統計讀取失敗：一樣帶讀取失敗，不顯示人數是 0 的活動', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    listTenantEventsInRange.mockResolvedValue(EVENT_ROWS)
    listSignupStatRows.mockRejectedValue(new AppError('EVENT_READ_FAILED', 'x'))
    const props = await renderPage()
    expect(props.eventsLoadFailed).toBe(true)
    expect(props.events).toEqual([])
    expect(props.slots.map((s) => s.id)).toEqual(['slot-1'])
  })

  it('意外的錯誤也當成讀取失敗，記錄時不寫個資', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    listTenantEventsInRange.mockRejectedValue(new Error('boom 0912345678'))
    const props = await renderPage()
    expect(props.eventsLoadFailed).toBe(true)
    expect(JSON.stringify(spy.mock.calls)).not.toContain('0912345678')
  })
})

describe('行事曆頁：助教看同一教練團隊其他教練的時段（只能看）', () => {
  const OTHER_SLOT = { ...SLOT, id: 'slot-other', member_id: 'm-other' }

  const OVERLAP = { start_at: '2026-12-02T04:30:00.000Z', end_at: '2026-12-02T06:00:00.000Z' }

  async function asStaff(
    searchParams: Record<string, string>,
    unavailable: { own?: unknown[]; team?: unknown[] } = {},
  ) {
    const { requireTenantMember } = await import('@/lib/auth/get-session')
    vi.mocked(requireTenantMember).mockResolvedValueOnce({
      role: 'tenant_staff',
      tenantId: 'tenant-1',
      memberId: 'm-self',
    } as Awaited<ReturnType<typeof requireTenantMember>>)
    const slotBuilders: Array<ReturnType<typeof builder>> = []
    h.client = fakeAdmin(
      {
        availability_slots: () => {
          const b = builder({ data: [SLOT, OTHER_SLOT], error: null })
          slotBuilders.push(b)
          return b
        },
        bookings: () => builder({ data: [], error: null }),
        services: () => builder({ data: [], error: null }),
        unavailable_events: () => builder({ data: unavailable.own ?? [], error: null }),
      },
      {
        team_pending_leave_booking_ids: () => builder({ data: [], error: null }),
        team_unavailable_times: () => builder({ data: unavailable.team ?? [], error: null }),
        tenant_team_member_names: () =>
          builder({
            data: [
              { id: 'm-other', user_id: 'u2', role: 'owner', display_name: '陳教練' },
              { id: 'm-self', user_id: 'u1', role: 'staff', display_name: '王助教' },
            ],
            error: null,
          }),
      },
    )
    h.enabled = false
    const tree = await CalendarPage({ searchParams: Promise.resolve(searchParams) })
    return { props: findPanelProps(tree)!, slotBuilders, tree }
  }

  it('打開行事曆：預設只查自己的時段（行為不變）', async () => {
    const { slotBuilders } = await asStaff({ week: '2026-12-02' })
    expect(slotBuilders[0]!.in).toHaveBeenCalledWith('member_id', ['m-self'])
  })

  it('從「檢視」選全部：查得到其他教練的時段，別人的時段標成不是自己的（時段視窗只能看）', async () => {
    const { props, slotBuilders } = await asStaff({ week: '2026-12-02', members: 'all' })
    expect(slotBuilders[0]!.in).toHaveBeenCalledWith('member_id', ['m-other', 'm-self'])
    const other = props.slots.find((s) => s.id === 'slot-other')!
    expect(other).toMatchObject({ isOwn: false, memberLabel: '陳教練', viewerRole: 'tenant_staff' })
    expect(props.showMemberLabel).toBe(true)
  })

  it('撞到不可用時段：自己的時段帶原因；別的教練的時段只標「不可用時間」，不帶原因（看板第 8 題）', async () => {
    const { props } = await asStaff(
      { week: '2026-12-02', members: 'all' },
      {
        own: [{ id: 'e1', member_id: 'm-self', reason: '看醫生', ...OVERLAP }],
        team: [{ id: 'e2', member_id: 'm-other', ...OVERLAP }],
      },
    )
    expect((h.client as ReturnType<typeof fakeAdmin>).rpc).toHaveBeenCalledWith(
      'team_unavailable_times',
      {
        p_tenant_id: 'tenant-1',
        p_member_ids: ['m-other'],
        p_from: expect.any(String),
        p_to: expect.any(String),
      },
    )
    expect(props.slots.find((s) => s.id === 'slot-1')!.conflictReason).toBe('看醫生')
    expect(props.slots.find((s) => s.id === 'slot-other')!.conflictReason).toBe('不可用時間')
  })

  it('別的教練沒有撞到：沒有 ⚠', async () => {
    const { props } = await asStaff({ week: '2026-12-02', members: 'all' })
    expect(props.slots.find((s) => s.id === 'slot-other')!.conflictReason).toBeNull()
  })
})
