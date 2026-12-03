import { Suspense } from 'react'
import Link from 'next/link'
import { X } from 'lucide-react'
import { requireTenantMember } from '@/lib/auth/get-session'
import { memberDisplayName } from '@/lib/auth/display-name'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { buttonVariants } from '@/components/ui/button'
import { SectionHead } from '@/components/ui/section-head'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import NewSlotDialog from './new-slot-dialog'
import RecurringRuleDialog from './recurring-rule-dialog'
import MemberFilter from './member-filter'
import CalendarPanel from './calendar-panel'
import { calendarRange } from './calendar-range'
import {
  emptySlotBookingSummary,
  summarizeSlotBookings,
  type SlotBookingRow,
  type SlotBookingSummary,
} from './slot-roster'
import type { ViewerRole } from './slot-popover-rules'
import { loadCalendarEvents } from './load-calendar-events'
import { slotBlockingEventTitle } from './calendar-events'

type View = 'week' | 'list' | 'month'

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{
    week?: string
    members?: string
    view?: string
    date?: string
  }>
}) {
  const session = await requireTenantMember()
  const params = await searchParams
  const initialView: View = params.view === 'list' || params.view === 'month' ? params.view : 'week'

  // 週、清單、月檢視的日期範圍一律以台灣日界計算（不受伺服器時區影響）。
  // 抓資料的範圍依檢視而定：月檢視抓滿 6 週的月曆格，其他只抓一週；上界不含。
  const {
    weekStartKey,
    weekEndKey,
    monthStartKey,
    prevWeekKey,
    nextWeekKey,
    fetchStart,
    fetchEndExclusive,
  } = calendarRange({ weekParam: params.week, now: new Date(), view: initialView })

  const supabase = await createSupabaseServerClient()

  let allMembers: Array<{
    id: string
    role: string
    label: string
    isSelf: boolean
  }> = []
  if (session.role === 'tenant_owner') {
    const { data } = await supabase
      .from('tenant_members')
      .select('id, role, display_name, invited_email, user_id')
      .eq('tenant_id', session.tenantId)
      .eq('status', 'active')
      .order('role', { ascending: false })
    allMembers = (data ?? []).map((m) => ({
      id: m.id,
      role: m.role,
      label:
        m.role === 'owner'
          ? '我'
          : (memberDisplayName({ displayName: m.display_name, invitedEmail: m.invited_email }) ??
            'Staff'),
      isSelf: m.id === session.memberId,
    }))
  } else {
    allMembers = [{ id: session.memberId, role: 'staff', label: '我', isSelf: true }]
  }

  const isAll = !params.members || params.members === 'all'
  const selectedIds = isAll
    ? allMembers.map((m) => m.id)
    : params.members!.split(',').filter((id) => allMembers.some((m) => m.id === id))
  const effectiveIds = selectedIds.length > 0 ? selectedIds : [session.memberId]
  const viewingSelfOnly = effectiveIds.length === 1 && effectiveIds[0] === session.memberId
  const hasMemberFilter = !isAll && allMembers.length > 1
  const filterSummary = hasMemberFilter
    ? selectedIds.length === 1
      ? (allMembers.find((m) => m.id === selectedIds[0])?.label ?? '1 位')
      : `${selectedIds.length} 位成員`
    : null

  const { data: slots, error: slotsError } = await supabase
    .from('availability_slots')
    .select(
      'id, start_at, end_at, status, member_id, service_id, formed_at, services(name, max_capacity, min_attendance, cancel_deadline_hours)',
    )
    .in('member_id', effectiveIds)
    .gte('start_at', fetchStart.toISOString())
    .lt('start_at', fetchEndExclusive.toISOString())
    .order('start_at')
  if (slotsError) {
    console.error('[calendar] 讀取時段失敗', slotsError)
    throw new Error('讀取時段失敗')
  }

  // 時段的預約一次查完（所有狀態，含已取消的），人數與名單在 summarizeSlotBookings 算：
  // 已佔名額＝ slot_taken_count、有效人數＝ slot_active_count 的算法（見 slot-roster.ts）。
  const slotIds = (slots ?? []).map((s) => s.id)
  let bookingSummaries = new Map<string, SlotBookingSummary>()
  if (slotIds.length) {
    const [bookingsRes, leaveRes] = await Promise.all([
      supabase
        .from('bookings')
        .select('id, slot_id, status, cancel_category, cancel_deadline_at, customers(display_name)')
        .in('slot_id', slotIds)
        .order('created_at'),
      // 審核中的請假申請。讀取規則：同一個教練團隊的在職成員都讀得到（處理只有 Owner 與該時段的助教）
      supabase
        .from('leave_requests')
        .select('booking_id')
        .eq('tenant_id', session.tenantId)
        .eq('status', 'pending'),
    ])
    if (bookingsRes.error) {
      console.error('[calendar] 讀取預約失敗', bookingsRes.error)
      throw new Error('讀取預約失敗')
    }
    if (leaveRes.error) {
      console.error('[calendar] 讀取請假申請失敗', leaveRes.error)
      throw new Error('讀取請假申請失敗')
    }
    const rows: SlotBookingRow[] = (bookingsRes.data ?? []).map((b) => ({
      id: b.id,
      slot_id: b.slot_id,
      status: b.status,
      cancel_category: b.cancel_category,
      cancel_deadline_at: b.cancel_deadline_at,
      customerName: (b.customers as { display_name: string | null } | null)?.display_name ?? null,
    }))
    bookingSummaries = summarizeSlotBookings(
      rows,
      new Set((leaveRes.data ?? []).map((l) => l.booking_id)),
    )
  }
  const viewerRole: ViewerRole = session.role === 'tenant_owner' ? 'tenant_owner' : 'tenant_staff'

  const { data: services } = await supabase
    .from('services')
    .select('id, name, duration_minutes')
    .eq('is_active', true)
    .order('name')

  // Fetch unavailable events for the active range (per effective member set)
  const { data: rawEvents } = await supabase
    .from('unavailable_events')
    .select('id, member_id, start_at, end_at, reason')
    .in('member_id', effectiveIds)
    .gte('end_at', fetchStart.toISOString())
    .lt('start_at', fetchEndExclusive.toISOString())
  const unavailableEvents = (rawEvents ?? []).map((e) => ({
    id: e.id,
    memberId: e.member_id,
    startAt: e.start_at,
    endAt: e.end_at,
    reason: e.reason,
  }))

  // Week navigation (week view only). For month view we still preserve query
  // params; the user navigates by week even when month-viewing.
  const baseQs = new URLSearchParams()
  if (params.members) baseQs.set('members', params.members)
  if (initialView !== 'week') baseQs.set('view', initialView)
  const buildHref = (week: string | null) => {
    const qs = new URLSearchParams(baseQs)
    if (week) qs.set('week', week)
    else qs.delete('week')
    const s = qs.toString()
    return `/calendar${s ? `?${s}` : ''}`
  }
  const navPrevHref = buildHref(prevWeekKey)
  const navNextHref = buildHref(nextWeekKey)
  const navTodayHref = buildHref(null)
  const navLabel =
    initialView === 'month'
      ? monthStartKey.slice(0, 7).replaceAll('-', '/')
      : `${weekStartKey.replaceAll('-', '/')} – ${weekEndKey.slice(5).replaceAll('-', '/')}`

  // Build the "clear filter" href once for the chip.
  const clearMemberHref = (() => {
    const qs = new URLSearchParams(baseQs)
    qs.delete('members')
    if (params.week) qs.set('week', params.week)
    const s = qs.toString()
    return `/calendar${s ? `?${s}` : ''}`
  })()

  const now = new Date()
  // 活動（開放報名、停止報名）與報名統計：只看「檢視成員」篩選到的教練所帶的；
  // 開關沒開時不查，讀取失敗時時段照常顯示、上方另外提示。
  // 時段要用它標出被活動擋住的（slotBlockingEventTitle），所以先查；兩處用同一個「現在」
  const { events: calendarEvents, loadFailed: eventsLoadFailed } = await loadCalendarEvents({
    supabase,
    tenantId: session.tenantId,
    from: fetchStart,
    to: fetchEndExclusive,
    memberIds: effectiveIds,
    selfMemberId: session.memberId,
    memberLabels: new Map(allMembers.map((m) => [m.id, m.label])),
    now,
  })

  const slotDisplays = (slots ?? []).map((s) => {
    const member = allMembers.find((m) => m.id === s.member_id)
    const summary = bookingSummaries.get(s.id) ?? emptySlotBookingSummary()
    const service = s.services as {
      name: string
      max_capacity: number
      min_attendance: number
      cancel_deadline_hours: number
    } | null
    const conflict = unavailableEvents.find(
      (e) => e.memberId === s.member_id && e.startAt < s.end_at && e.endAt > s.start_at,
    )
    return {
      id: s.id,
      startAt: s.start_at,
      endAt: s.end_at,
      status: s.status as 'available' | 'pending' | 'booked' | 'cancelled',
      serviceName: service?.name ?? null,
      memberLabel: member?.label ?? '',
      memberId: s.member_id,
      isOwn: s.member_id === session.memberId,
      customerName: summary.lastCustomerName,
      bookingId: summary.lastBookingId,
      conflictReason: conflict?.reason ?? (conflict ? '不可用事件' : null),
      // 擋住這個時段的活動名稱（週檢視標「不開放預約」）；已取消的時段不標
      blockedByEventTitle:
        s.status === 'cancelled'
          ? null
          : slotBlockingEventTitle(
              { memberId: s.member_id, startAt: s.start_at, endAt: s.end_at },
              calendarEvents,
              now,
            ),
      // 欄位名稱沿用（三個檢視都讀它），內容是已佔名額（含學員臨時取消），與 slot_taken_count 相同
      bookingCount: summary.takenCount,
      maxCapacity: service?.max_capacity ?? 1,
      // 以下只有時段視窗（slot-popover.tsx）讀
      viewerRole,
      roster: summary.roster,
      activeCount: summary.activeCount,
      minAttendance: service?.min_attendance,
      formedAt: s.formed_at,
      hasBookingHistory: summary.hasBookingHistory,
      cancelDeadlineHours: service?.cancel_deadline_hours,
    }
  })

  return (
    <div className="space-y-5">
      <SectionHead
        kicker="CALENDAR · 行事曆"
        title="行事曆"
        eng="CALENDAR"
        hint={viewingSelfOnly ? '檢視您的時段' : `檢視 ${effectiveIds.length} 位成員的時段`}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {allMembers.length > 1 && (
            <MemberFilter members={allMembers} selectedIds={selectedIds} week={params.week} />
          )}
          {hasMemberFilter && filterSummary && (
            <Link
              href={clearMemberHref}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary px-3 py-1',
                'font-mono text-[10.5px] uppercase tracking-[0.12em] text-foreground',
                'hover:bg-muted',
              )}
              aria-label={`清除成員篩選：${filterSummary}`}
            >
              <span className="text-muted-foreground">MEMBER ·</span>
              <span className="font-cjk normal-case tracking-normal">{filterSummary}</span>
              <X className="size-3 text-muted-foreground" />
            </Link>
          )}
          <div className="flex items-center gap-2 text-sm">
            <Link href={navPrevHref} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              ◄
            </Link>
            <div className="font-mono min-w-44 text-center text-sm tracking-wider">{navLabel}</div>
            <Link href={navTodayHref} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
              {initialView === 'month' ? '本月' : '本週'}
            </Link>
            <Link href={navNextHref} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              ►
            </Link>
          </div>
        </div>
        <div className="flex gap-2">
          {viewingSelfOnly && (
            <>
              <Link
                href="/calendar/rules"
                className={buttonVariants({ variant: 'ghost', size: 'sm' })}
              >
                管理重複規則
              </Link>
              <RecurringRuleDialog services={services ?? []} />
              <NewSlotDialog services={services ?? []} weekStart={weekStartKey} />
            </>
          )}
          {!viewingSelfOnly && (
            <Badge variant="yellow" className="self-center">
              多成員視圖（只能編輯自己的時段）
            </Badge>
          )}
        </div>
      </div>

      <Suspense fallback={null}>
        <CalendarPanel
          initialView={initialView}
          weekStart={weekStartKey}
          monthAnchor={monthStartKey}
          slots={slotDisplays}
          showMemberLabel={!viewingSelfOnly}
          events={calendarEvents}
          eventsLoadFailed={eventsLoadFailed}
        />
      </Suspense>
    </div>
  )
}
