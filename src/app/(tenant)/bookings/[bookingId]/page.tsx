import type { ReactNode } from 'react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { requireTenantMember } from '@/lib/auth/get-session'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { cancelReasonWithLeave } from '@/lib/leave-request'
import { loadPendingLeaveBookingIds } from '@/lib/leave-request-server'
import { getBookingTimeline, type TimelineEntry } from '@/lib/activity-log'
import { AppError } from '@/lib/errors'
import type { ActorRole } from '@/lib/booking-terms'
import { Card, CardContent } from '@/components/ui/card'
import { BookingTimeline } from '@/components/bookings/booking-timeline'
import { CancelRecord } from '@/components/bookings/cancel-record'
import { LeaveRequestPanel, type LeaveRequestView } from '@/components/bookings/leave-request-panel'
import { TenantBookingActionButtons } from '../booking-actions'
import {
  canActOnBooking,
  loadTenantMembers,
  tenantViewer,
  type MemberInfo,
} from '../booking-access'
import { LeaveRequestBadge } from '../booking-badges'
import { formatTaipeiDateTime, formatTaipeiSlotRange } from '@/lib/taipei-time'
import {
  STATUS_STYLES,
  asCategory,
  asDisposition,
  detailPageActions,
  hidesCancelReason,
  statusLabel,
  tenantBookingActions,
} from '../booking-display'
import {
  needsTakenCount,
  requestedSlotState,
  rescheduleChoice,
  toLeaveRequestView,
  type LeaveRequestRow,
  type RequestedSlotState,
} from './leave-request-view'
import LeaveResolveActions from './leave-resolve-actions'

const TIMELINE_FAILED_MESSAGE = '目前無法取得預約歷程，請稍後再試'
const ACTOR_ROLES: readonly string[] = ['customer', 'owner', 'staff', 'system']

type SlotTime = { start_at: string } | null

/**
 * 取消人的名稱（bookings.cancelled_by 對應的使用者）。學員用預約上的學員名稱；成員用成員清單。
 * 系統取消、查不到（例如助教看不到其他成員）時回傳 null，畫面只顯示身分。
 */
function cancelActorDisplayName(
  role: ActorRole | null,
  cancelledBy: string | null,
  ctx: { customerId: string; customerName: string | null; members: MemberInfo[] },
): string | null {
  if (!role || role === 'system' || !cancelledBy) return null
  if (role === 'customer') return cancelledBy === ctx.customerId ? ctx.customerName : null
  return ctx.members.find((m) => m.userId === cancelledBy)?.name ?? null
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="w-16 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 break-words">{children}</dd>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardContent className="space-y-3 p-5">
        <h2 className="text-sm font-semibold">{title}</h2>
        {children}
      </CardContent>
    </Card>
  )
}

export default async function TenantBookingDetailPage({
  params,
}: {
  params: Promise<{ bookingId: string }>
}) {
  const session = await requireTenantMember()
  const { bookingId } = await params
  if (!z.string().uuid().safeParse(bookingId).success) notFound()

  const supabase = await createSupabaseServerClient()
  const { data: booking, error } = await supabase
    .from('bookings')
    .select(
      'id, status, customer_id, customer_notes, cancel_deadline_at, cancel_category, cancel_reason, leave_source, cancel_actor_role, cancelled_by, cancelled_at, class_disposition, rescheduled_from_booking_id, customers(display_name), services(name, duration_minutes, cancel_deadline_hours), availability_slots(start_at, end_at, member_id), customer_purchases!bookings_purchase_id_fkey(classes_total, classes_used)',
    )
    .eq('id', bookingId)
    .eq('tenant_id', session.tenantId)
    .maybeSingle()
  if (error) {
    console.error('[bookings] 讀取預約明細失敗', error)
    throw new Error('讀取預約明細失敗')
  }
  if (!booking) notFound()

  const customer = booking.customers as { display_name: string | null } | null
  const service = booking.services as {
    name: string
    duration_minutes: number
    cancel_deadline_hours: number
  } | null
  const slot = booking.availability_slots as {
    start_at: string
    end_at: string
    member_id: string
  } | null
  const purchase = booking.customer_purchases as {
    classes_total: number
    classes_used: number
  } | null

  // 是否為這個時段的教練（或 Owner）：在伺服器端依時段的負責成員判斷
  const canAct = canActOnBooking(session, slot?.member_id)

  const [members, rescheduledFrom, rescheduledTo, timeline, leaveResult] = await Promise.all([
    loadTenantMembers(supabase, session.tenantId),
    booking.rescheduled_from_booking_id
      ? supabase
          .from('bookings')
          .select('id, availability_slots(start_at)')
          .eq('id', booking.rescheduled_from_booking_id)
          .eq('tenant_id', session.tenantId)
          .maybeSingle()
      : null,
    supabase
      .from('bookings')
      .select('id, availability_slots(start_at)')
      .eq('rescheduled_from_booking_id', booking.id)
      .eq('tenant_id', session.tenantId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    canAct
      ? getBookingTimeline(supabase, booking.id, { withActorNames: true }).then(
          (entries): { entries: TimelineEntry[] } | { error: string } => ({ entries }),
          (e: unknown) => ({ error: e instanceof AppError ? e.message : TIMELINE_FAILED_MESSAGE }),
        )
      : null,
    // 這筆預約所有的請假申請，新到舊，連同想改去的時段。
    // 讀取規則（leave_requests）：Owner 讀整個教練團隊的、助教只讀自己時段的（terry 2026-12-03）。
    // 助教看別人時段的預約讀不到申請內容，「請假申請」標記改由 loadPendingLeaveBookingIds 判斷（見下方 hasPendingLeave）
    supabase
      .from('leave_requests')
      .select(
        'id, status, reason, requested_slot_id, handled_at, handled_by, handle_note, handled_by_system, created_at, requested_slot:availability_slots(id, start_at, end_at, member_id, status, services(max_capacity))',
      )
      .eq('booking_id', booking.id)
      .order('created_at', { ascending: false }),
  ])
  if (rescheduledFrom?.error || rescheduledTo.error) {
    console.error('[bookings] 讀取改期關聯失敗', rescheduledFrom?.error ?? rescheduledTo.error)
    throw new Error('讀取改期關聯失敗')
  }
  // 讀取失敗就整頁顯示錯誤，不當成沒有請假申請
  if (leaveResult.error) {
    console.error('[bookings] 讀取請假申請失敗', leaveResult.error)
    throw new Error('讀取請假申請失敗')
  }
  const leaveRows = (leaveResult.data ?? []) as unknown as LeaveRequestRow[]
  // 有附時段卻讀不到那個時段（時段被刪除時資料庫會清空 requested_slot_id，所以這不是「沒有指定」）
  if (leaveRows.some((r) => r.requested_slot_id && !r.requested_slot)) {
    console.error('[bookings] 讀取請假申請想改去的時段失敗', { bookingId: booking.id })
    throw new Error('讀取請假申請失敗')
  }
  const pendingRow = leaveRows.find((r) => r.status === 'pending')
  // 看得到申請內容的人（Owner、自己的時段）用申請本身；其他人（助教看別人的時段）只問「有沒有審核中的申請」，
  // 讀取失敗會丟錯、整頁顯示錯誤，不當成沒有請假申請
  const hasPendingLeave = canAct
    ? !!pendingRow
    : (await loadPendingLeaveBookingIds(supabase, session.tenantId)).has(booking.id)

  const now = new Date()
  // 最下方的按鈕組（示意圖 M8 ④）：開課後整列不顯示；「處理請假」不出按鈕（處理區塊就在這一頁）
  const allowedActions =
    slot && service
      ? tenantBookingActions(
          tenantViewer(session, slot.member_id),
          {
            status: booking.status,
            startAt: slot.start_at,
            cancelDeadlineAt: booking.cancel_deadline_at,
            deadlineHours: service.cancel_deadline_hours,
            hasPendingLeave,
          },
          now,
        )
      : []
  const actions = detailPageActions(allowedActions)
  // 處理區塊（M8 ①②）：有審核中的申請、而且看的人現在可以處理（Owner 或自己的時段、開課前）
  const canResolveLeave = !!pendingRow && allowedActions.includes('handle_leave')

  // 審核中申請想改去的時段現在能不能改過去。已佔名額直接問資料庫 slot_taken_count
  // （與資料庫的判斷是同一支函式，不在程式裡另寫一份算法；那支函式改了這裡自然跟著變）。
  const pendingSlot = pendingRow?.requested_slot ?? null
  let pendingSlotState: RequestedSlotState | null = null
  if (pendingSlot) {
    let taken: { takenCount: number; maxCapacity: number } | null = null
    if (needsTakenCount(pendingSlot, now)) {
      const { data: takenCount, error: takenError } = await supabase.rpc('slot_taken_count', {
        p_slot_id: pendingSlot.id,
      })
      const maxCapacity = pendingSlot.services?.max_capacity
      if (takenError || typeof takenCount !== 'number' || typeof maxCapacity !== 'number') {
        console.error('[bookings] 讀取想改去的時段名額失敗', takenError)
        throw new Error('讀取請假申請失敗')
      }
      taken = { takenCount, maxCapacity }
    }
    pendingSlotState = requestedSlotState(pendingSlot, now, taken)
  }

  const leaveViewContext = {
    memberNameByUserId: new Map(
      members.flatMap((m) => (m.userId ? [[m.userId, m.name] as const] : [])),
    ),
    memberNameById: new Map(members.map((m) => [m.id, m.name])),
    pendingSlotState,
    // 歷程讀不到時（歷程區塊會顯示讀取失敗）不傳失效原因，元件用共用的說法
    timeline: timeline && 'entries' in timeline ? timeline.entries : null,
    rescheduledToBookingId: rescheduledTo.data?.id ?? null,
  }
  const leaveViews: LeaveRequestView[] = leaveRows.flatMap((row) => {
    const view = toLeaveRequestView(row, leaveViewContext)
    return view ? [view] : []
  })

  const slotCoach = slot ? members.find((m) => m.id === slot.member_id) : undefined
  const fromStart = (rescheduledFrom?.data?.availability_slots as SlotTime)?.start_at
  const toStart = (rescheduledTo.data?.availability_slots as SlotTime)?.start_at

  const cancelCategory = booking.status === 'cancelled' ? asCategory(booking.cancel_category) : null
  const cancelActorRole =
    booking.cancel_actor_role && ACTOR_ROLES.includes(booking.cancel_actor_role)
      ? (booking.cancel_actor_role as ActorRole)
      : null
  const cancelActorName = cancelCategory
    ? cancelActorDisplayName(cancelActorRole, booking.cancelled_by, {
        customerId: booking.customer_id,
        customerName: customer?.display_name ?? null,
        members,
      })
    : null

  return (
    <div className="space-y-6">
      <Link href="/bookings" className="text-sm text-muted-foreground hover:text-foreground">
        ← 預約管理
      </Link>

      <header>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight">
            {customer?.display_name ?? '匿名學員'}
          </h1>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
              STATUS_STYLES[booking.status] ?? STATUS_STYLES.pending
            }`}
          >
            {statusLabel(booking.status)}
          </span>
          {hasPendingLeave && <LeaveRequestBadge />}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {service?.name} · {service?.duration_minutes} 分
          {slot && ` · ${formatTaipeiSlotRange(slot.start_at, slot.end_at)}`}
        </p>
      </header>

      {/* 助教看別人時段的預約：只有標題旁的「請假申請」標記，不顯示申請內容（原因、處理說明）與處理區 */}
      <LeaveRequestPanel
        viewer="tenant"
        requests={canAct ? leaveViews : []}
        actions={
          canResolveLeave && pendingRow ? (
            <LeaveResolveActions
              requestId={pendingRow.id}
              reschedule={rescheduleChoice(pendingSlot, pendingSlotState)}
            />
          ) : undefined
        }
      />

      <Section title="預約資料">
        <dl className="flex flex-col gap-1.5 text-sm">
          <Row label="時段教練">{slotCoach?.name ?? '—'}</Row>
          <Row label="使用堂數">
            {purchase
              ? `${purchase.classes_total} 堂課的其中 1 堂（剩餘 ${Math.max(
                  purchase.classes_total - purchase.classes_used,
                  0,
                )} 堂）`
              : '—'}
          </Row>
          <Row label="取消期限">
            {booking.cancel_deadline_at ? formatTaipeiDateTime(booking.cancel_deadline_at) : '—'}
          </Row>
          {booking.customer_notes && <Row label="學員備註">{booking.customer_notes}</Row>}
          {rescheduledFrom?.data && (
            <Row label="改期">
              <Link
                href={`/bookings/${rescheduledFrom.data.id}`}
                className="underline underline-offset-2"
              >
                {fromStart
                  ? `由 ${formatTaipeiDateTime(fromStart)} 的預約改期而來`
                  : '由另一筆預約改期而來'}
              </Link>
            </Row>
          )}
          {rescheduledTo.data && (
            <Row label="改期">
              <Link
                href={`/bookings/${rescheduledTo.data.id}`}
                className="underline underline-offset-2"
              >
                {toStart ? `已改期到 ${formatTaipeiDateTime(toStart)}` : '已改期到另一筆預約'}
              </Link>
            </Row>
          )}
        </dl>
      </Section>

      {cancelCategory && (
        <Section title="取消紀錄">
          <CancelRecord
            viewer="tenant"
            category={cancelCategory}
            reason={
              // 助教看別人時段、因請假（或改期）取消的預約：不顯示原因（見 hidesCancelReason）。
              // 請假造成的取消，原因從被同意的請假申請讀（資料庫不再複製到預約，見 cancelReasonWithLeave）
              hidesCancelReason(tenantViewer(session, slot?.member_id), booking)
                ? null
                : cancelReasonWithLeave(booking, leaveRows)
            }
            actorRole={cancelActorRole}
            cancelledAt={booking.cancelled_at}
            disposition={asDisposition(booking.class_disposition)}
            actorName={cancelActorName}
          />
        </Section>
      )}

      {canAct && timeline ? (
        <>
          <Section title="歷程">
            {'entries' in timeline ? (
              <BookingTimeline entries={timeline.entries} viewer="tenant" />
            ) : (
              <p className="text-sm text-rose-600">{timeline.error}</p>
            )}
          </Section>
          {actions.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <TenantBookingActionButtons bookingId={booking.id} actions={actions} />
            </div>
          )}
        </>
      ) : (
        <div className="rounded-md bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
          只有這個時段的教練或 Owner 可以查看歷程和操作這筆預約。
        </div>
      )}
    </div>
  )
}
