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
import { loadRescheduleCandidateSlots, loadRescheduleTakenRows } from './load-reschedule-candidates'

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
      'id, status, customer_id, service_id, cancel_deadline_at, customers(display_name), services(name, duration_minutes, max_capacity, cancel_deadline_hours), availability_slots(id, start_at, end_at, member_id), customer_purchases!bookings_purchase_id_fkey(expires_at)',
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

  // 候選時段與它們的已佔名額都分頁讀到底（見 load-reschedule-candidates.ts）；任何一頁失敗都丟錯，整頁讀取失敗。
  // 名額一次查完所有候選時段，不必每個時段各呼叫一次。
  const loadCandidates = async () => {
    const candidates = await loadRescheduleCandidateSlots({
      supabase,
      tenantId: session.tenantId,
      serviceId: booking.service_id,
      originalSlotId: slot.id,
      nowIso: now.toISOString(),
      purchaseExpiresAt: purchase?.expires_at ?? null,
    })
    const takenRows = await loadRescheduleTakenRows({
      supabase,
      tenantId: session.tenantId,
      slotIds: candidates.map((c) => c.id),
    })
    return { candidates, takenRows }
  }
  const [members, { candidates, takenRows }] = await Promise.all([
    loadTenantMembers(supabase, session.tenantId),
    loadCandidates(),
  ])

  const memberNames = new Map(members.map((m) => [m.id, m.name]))
  const days = buildRescheduleDays(candidates, takenRows, {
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
