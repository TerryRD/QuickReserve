import type { ReactNode } from 'react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { requireTenantMember } from '@/lib/auth/get-session'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { Card, CardContent } from '@/components/ui/card'
import { formatTaipeiDateTime, formatTaipeiTime } from '@/lib/taipei-time'
import { loadTenantMembers, tenantViewer } from '../../booking-access'
import { buildRescheduleDays, rescheduleBlockedReason } from './reschedule-options'
import RescheduleForm from './reschedule-form'

function Row({
  label,
  children,
  className,
}: {
  label: string
  children: ReactNode
  className?: string
}) {
  return (
    <div className={`flex gap-3 ${className ?? ''}`}>
      <dt className="w-16 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 break-words">{children}</dd>
    </div>
  )
}

function Notice({ children }: { children: ReactNode }) {
  return <div className="rounded-md bg-slate-50 px-3 py-2.5 text-sm text-slate-600">{children}</div>
}

/** 教練代改期（示意圖 M10）：入口是明細頁、預約管理清單的卡片、行事曆時段視窗的學員名單 */
export default async function TenantRescheduleBookingPage({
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
      'id, status, customer_id, service_id, cancel_deadline_at, customers(display_name), services(name, duration_minutes, max_capacity, cancel_deadline_hours), availability_slots(id, start_at, end_at, member_id), customer_purchases(expires_at)',
    )
    .eq('id', bookingId)
    .eq('tenant_id', session.tenantId)
    .maybeSingle()
  if (error) {
    console.error('[bookings] 讀取預約失敗', error)
    throw new Error('讀取預約失敗')
  }
  if (!booking) notFound()

  const customer = booking.customers as { display_name: string | null } | null
  const service = booking.services as {
    name: string
    duration_minutes: number
    max_capacity: number
    cancel_deadline_hours: number
  } | null
  const slot = booking.availability_slots as {
    id: string
    start_at: string
    end_at: string
    member_id: string
  } | null
  const purchase = booking.customer_purchases as { expires_at: string | null } | null
  if (!slot || !service) {
    console.error('[bookings] 代改期讀不到時段或服務', { bookingId })
    throw new Error('讀取預約失敗')
  }

  const now = new Date()
  const blockedReason = rescheduleBlockedReason(
    tenantViewer(session, slot.member_id),
    {
      status: booking.status,
      startAt: slot.start_at,
      cancelDeadlineAt: booking.cancel_deadline_at,
      deadlineHours: service.cancel_deadline_hours,
      // 有沒有請假申請不影響能不能代改期
      hasPendingLeave: false,
    },
    now,
  )

  const header = (
    <>
      <Link
        href={`/bookings/${booking.id}`}
        className="text-sm text-muted-foreground hover:text-foreground"
      >
        ← 預約明細
      </Link>
      <header>
        <h1 className="text-2xl font-bold tracking-tight">代改期</h1>
        <p className="mt-1 hidden text-sm text-muted-foreground sm:block">
          幫學員把這筆預約改到另一個時段
        </p>
      </header>
    </>
  )

  if (blockedReason) {
    return (
      <div className="space-y-6">
        {header}
        <Notice>{blockedReason}</Notice>
      </div>
    )
  }

  const nowIso = now.toISOString()
  // 候選時段：教練自己的權限讀得到整個租戶的時段。同一個服務、還沒開課、可預約狀態、不是原時段；
  // 堂數有到期日時，上課時間不可晚於到期日（資料庫的 PURCHASE_EXPIRES_BEFORE_CLASS）。
  let slotQuery = supabase
    .from('availability_slots')
    .select('id, start_at, end_at, member_id')
    .eq('tenant_id', session.tenantId)
    .eq('service_id', booking.service_id)
    .in('status', ['available', 'pending'])
    .gt('start_at', nowIso)
    .neq('id', slot.id)
    .order('start_at', { ascending: true })
  if (purchase?.expires_at) slotQuery = slotQuery.lte('start_at', purchase.expires_at)

  // 已佔名額：一次查這個服務所有未開課時段的佔位預約（算法與資料庫 slot_taken_count 相同；資料庫那邊的算法改了，這裡要跟著改），
  // 不必每個時段各呼叫一次。同時用來排除這位學員已經預約過、或被記過學員臨時取消的時段。
  const takenQuery = supabase
    .from('bookings')
    .select('slot_id, customer_id, availability_slots!inner(start_at)')
    .eq('tenant_id', session.tenantId)
    .eq('service_id', booking.service_id)
    .gt('availability_slots.start_at', nowIso)
    .or('status.neq.cancelled,cancel_category.eq.late_cancel')

  const [members, slotsResult, takenResult] = await Promise.all([
    loadTenantMembers(supabase, session.tenantId),
    slotQuery,
    takenQuery,
  ])
  if (slotsResult.error || takenResult.error) {
    console.error('[bookings] 讀取可改期時段失敗', slotsResult.error ?? takenResult.error)
    throw new Error('讀取可改期時段失敗')
  }

  const memberNames = new Map(members.map((m) => [m.id, m.name]))
  const days = buildRescheduleDays(slotsResult.data ?? [], takenResult.data ?? [], {
    customerId: booking.customer_id,
    maxCapacity: service.max_capacity,
    memberNames,
  })
  const originalCoach = memberNames.get(slot.member_id)

  return (
    <div className="space-y-6">
      {header}

      <Card>
        <CardContent className="p-5">
          <dl className="flex flex-col gap-1.5 text-sm">
            <Row label="學員">{customer?.display_name ?? '匿名學員'}</Row>
            <Row label="服務" className="hidden sm:flex">
              {service.name} · {service.duration_minutes} 分
            </Row>
            <Row label="原時段">
              {formatTaipeiDateTime(slot.start_at)}–{formatTaipeiTime(slot.end_at)}
              {originalCoach && <span className="hidden sm:inline"> · {originalCoach}</span>}
            </Row>
          </dl>
        </CardContent>
      </Card>

      {days.length === 0 ? (
        <Notice>目前沒有可以改去的時段</Notice>
      ) : (
        <RescheduleForm bookingId={booking.id} days={days} />
      )}
    </div>
  )
}
