import Link from 'next/link'
import { Calendar, ClipboardList, User } from 'lucide-react'
import { requireTenantMember } from '@/lib/auth/get-session'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { loadPendingLeaveBookingIds } from '@/lib/leave-request-server'
import { Card, CardContent } from '@/components/ui/card'
import { Pager } from '@/components/ui/pager'
import { bookingsHref, pageRange, pageSummary, parsePage, totalPages } from './booking-paging'
import { TenantBookingActionButtons } from './booking-actions'
import { canActOnBooking, loadTenantMembers, tenantViewer } from './booking-access'
import { FormationLabel, LeaveRequestBadge } from './booking-badges'
import { formatTaipeiSlotRange } from '@/lib/taipei-time'
import {
  STATUS_STYLES,
  cancelSummary,
  countActiveBySlot,
  hidesCancelReason,
  isFormationService,
  listCardActions,
  statusLabel,
  tenantBookingActions,
} from './booking-display'

/** 篩選列的「請假申請」：有審核中請假申請的預約（不是預約狀態，所以另用一個 key） */
const LEAVE_FILTER = 'leave'

type ServiceInfo = {
  name: string
  duration_minutes: number
  min_attendance: number
  cancel_deadline_hours: number
}
type SlotInfo = {
  id: string
  start_at: string
  end_at: string
  member_id: string
  formed_at: string | null
}

function isActive(status: string): boolean {
  return status === 'pending' || status === 'confirmed'
}

export default async function TenantBookingsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; page?: string }>
}) {
  const session = await requireTenantMember()
  const { status: filter, page: rawPage } = await searchParams
  const supabase = await createSupabaseServerClient()

  // 審核中請假申請的預約 id（卡片標記與「請假申請」篩選都用）。只有標記，不含原因與處理說明：
  // 助教看別人時段的卡片也有標記，但沒有任何按鈕（terry 2026-12-03）。
  // 讀取失敗就整頁顯示錯誤，不當成沒有請假申請（loadPendingLeaveBookingIds 會丟錯）。
  const pendingLeaveIds = await loadPendingLeaveBookingIds(supabase, session.tenantId)

  // 一頁 20 筆（booking-paging.ts）：排序是建立時間新的在前，最後用 id 排，分頁之間才不會重複或漏掉；
  // 同時請資料庫算這個篩選總共幾筆（「共幾筆」與總頁數用）。
  const loadBookings = async (page: number) => {
    const { from, to } = pageRange(page)
    let query = supabase
      .from('bookings')
      .select(
        'id, status, customer_notes, customer_id, created_at, cancel_deadline_at, cancel_category, cancel_reason, leave_source, class_disposition, customers(display_name), services(name, duration_minutes, min_attendance, cancel_deadline_hours), availability_slots(id, start_at, end_at, member_id, formed_at)',
        { count: 'exact' },
      )
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
    if (filter === LEAVE_FILTER) query = query.in('id', [...pendingLeaveIds])
    else if (filter && filter !== 'all') query = query.eq('status', filter)
    const { data, error, count } = await query.range(from, to)
    // 起始列超過總筆數時，資料庫回「範圍超出」（PGRST103），不是空清單＋總筆數：回 null 交給下面改讀
    if (error?.code === 'PGRST103' && page > 1) return null
    // 讀取失敗或算不出總筆數：整頁顯示讀取失敗，不當成沒有預約、不顯示錯的頁數
    if (error || !data || typeof count !== 'number') {
      console.error('[bookings] 讀取預約失敗', error)
      throw new Error('讀取預約失敗')
    }
    return { rows: data, total: count }
  }
  // 「請假申請」篩選沒有任何審核中的申請時，不必再查預約
  const skipBookings = filter === LEAVE_FILTER && pendingLeaveIds.size === 0
  let page = parsePage(rawPage)
  // 讀第 1 頁不會超出範圍，一定有結果（失敗會丟錯）
  const loadFirstPage = async () => (await loadBookings(1))!
  let loaded = skipBookings ? { rows: [], total: 0 } : await loadBookings(page)
  let loadedPage = page
  // 超出範圍：先讀第 1 頁拿到總筆數
  if (!loaded) {
    loadedPage = 1
    loaded = await loadFirstPage()
  }
  let { rows: bookings, total } = loaded
  // 網址的頁數超過最後一頁（例如預約被取消後少了一頁，或手動改網址）：改顯示最後一頁，不顯示空白
  if (!skipBookings && page > totalPages(total)) {
    page = totalPages(total)
    if (page !== loadedPage) {
      let last = await loadBookings(page)
      // 讀最後一頁之間剛好有人取消、又超出範圍：改顯示第 1 頁，頁碼也跟著改
      if (!last) {
        page = 1
        last = await loadFirstPage()
      }
      ;({ rows: bookings, total } = last)
    }
  }
  const paging = pageSummary(page, total, bookings.length)

  // 團班尚未成班的時段要顯示「尚未成班（有效人數/開班人數）」：一次查完這些時段的有效預約，
  // 算法與資料庫 slot_active_count 相同（待確認＋已確認）；資料庫那邊的算法改了，這裡要跟著改。已成班的只顯示「已成班」，不用查人數。
  const unformedSlotIds = [
    ...new Set(
      bookings.flatMap((b) => {
        const slot = b.availability_slots as SlotInfo | null
        const service = b.services as ServiceInfo | null
        return isActive(b.status) &&
          slot &&
          !slot.formed_at &&
          isFormationService(service?.min_attendance)
          ? [slot.id]
          : []
      }),
    ),
  ]
  let activeCounts = new Map<string, number>()
  if (unformedSlotIds.length > 0) {
    const { data: activeRows, error: countError } = await supabase
      .from('bookings')
      .select('slot_id, status')
      .in('slot_id', unformedSlotIds)
      .in('status', ['pending', 'confirmed'])
    if (countError) {
      console.error('[bookings] 讀取成班人數失敗', countError)
      throw new Error('讀取成班人數失敗')
    }
    activeCounts = countActiveBySlot(activeRows ?? [])
  }

  // 助教看到別人時段的預約時，要標出是誰的時段
  const memberNames =
    session.role === 'tenant_staff'
      ? new Map((await loadTenantMembers(supabase, session.tenantId)).map((m) => [m.id, m.name]))
      : null

  const filters = [
    { key: 'all', label: '全部' },
    { key: 'pending', label: statusLabel('pending') },
    { key: 'confirmed', label: statusLabel('confirmed') },
    { key: LEAVE_FILTER, label: '請假申請' },
    { key: 'completed', label: statusLabel('completed') },
    { key: 'no_show', label: statusLabel('no_show') },
    { key: 'cancelled', label: statusLabel('cancelled') },
  ]
  const activeFilter = filter ?? 'all'
  const now = new Date()

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">預約管理</h1>
        <p className="mt-1 text-sm text-muted-foreground">確認、取消、查看所有預約</p>
      </header>

      <div className="flex flex-wrap gap-1">
        {filters.map((f) => (
          <a
            key={f.key}
            href={bookingsHref(f.key, 1)}
            className={`rounded-full border px-3 py-1.5 text-xs transition ${
              activeFilter === f.key
                ? 'border-primary bg-primary text-primary-foreground font-medium'
                : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
            }`}
          >
            {f.label}
          </a>
        ))}
      </div>

      {paging.total > 0 && (
        <p className="-mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <span>
            共 <b className="text-foreground">{paging.total}</b> 筆
            {paging.totalPages > 1 && `，這一頁是第 ${paging.firstNo}～${paging.lastNo} 筆`}
          </span>
          <span className="text-xs">依預約建立時間，新的在前</span>
        </p>
      )}

      {bookings.length === 0 ? (
        <Card>
          <CardContent className="p-12 text-center">
            <ClipboardList className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-3 text-sm text-muted-foreground">尚無預約</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {bookings.map((b) => {
            const customer = b.customers as { display_name: string | null } | null
            const service = b.services as ServiceInfo | null
            const slot = b.availability_slots as SlotInfo | null
            const canAct = canActOnBooking(session, slot?.member_id)
            const hasPendingLeave = pendingLeaveIds.has(b.id)
            const actions =
              slot && service
                ? listCardActions(
                    tenantBookingActions(
                      tenantViewer(session, slot.member_id),
                      {
                        status: b.status,
                        startAt: slot.start_at,
                        cancelDeadlineAt: b.cancel_deadline_at,
                        deadlineHours: service.cancel_deadline_hours,
                        hasPendingLeave,
                      },
                      now,
                    ),
                  )
                : []
            const showFormation =
              isActive(b.status) && !!slot && isFormationService(service?.min_attendance)
            const slotOwnerName =
              !canAct && memberNames && slot ? (memberNames.get(slot.member_id) ?? null) : null
            // 助教看別人時段、因請假（或改期）取消的預約：不顯示原因，類別與堂數照常（見 hidesCancelReason）
            const summary =
              b.status === 'cancelled'
                ? cancelSummary(
                    hidesCancelReason(tenantViewer(session, slot?.member_id), b)
                      ? { ...b, cancel_reason: null }
                      : b,
                  )
                : null
            return (
              <Card key={b.id}>
                <CardContent className="p-5">
                  {/* 手機寬度按鈕排到資料下方（示意圖 M7 手機版），寬螢幕維持在右側 */}
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="inline-flex items-center gap-1.5 text-base font-semibold">
                          <User className="h-4 w-4 text-slate-400" />
                          {customer?.display_name ?? '匿名學員'}
                        </h3>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            STATUS_STYLES[b.status] ?? STATUS_STYLES.pending
                          }`}
                        >
                          {statusLabel(b.status)}
                        </span>
                        {hasPendingLeave && <LeaveRequestBadge />}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                        <span>
                          {service?.name} · {service?.duration_minutes} 分
                        </span>
                        {slot && (
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="h-3.5 w-3.5" />
                            {formatTaipeiSlotRange(slot.start_at, slot.end_at)}
                            {slotOwnerName && ` · ${slotOwnerName}的時段`}
                          </span>
                        )}
                        {showFormation && slot && service && (
                          <FormationLabel
                            active={activeCounts.get(slot.id) ?? 0}
                            min={service.min_attendance}
                            formedAt={slot.formed_at}
                          />
                        )}
                      </div>
                      {b.customer_notes && (
                        <div className="mt-2 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">
                          學員備註：{b.customer_notes}
                        </div>
                      )}
                      {summary && (
                        <div
                          className="mt-2 truncate rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600"
                          title={summary}
                        >
                          {summary}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end">
                      <TenantBookingActionButtons bookingId={b.id} actions={actions} />
                      <Link
                        href={`/bookings/${b.id}`}
                        className="px-2 text-xs text-slate-500 underline underline-offset-2 hover:text-slate-700"
                      >
                        明細
                      </Link>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {paging.totalPages > 1 && (
        <Pager
          page={paging.page}
          totalPages={paging.totalPages}
          prevHref={paging.hasPrev ? bookingsHref(activeFilter, paging.page - 1) : null}
          nextHref={paging.hasNext ? bookingsHref(activeFilter, paging.page + 1) : null}
        />
      )}
    </div>
  )
}
