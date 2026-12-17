// 「我的預約」清單的畫面（只吃 props、不查資料；查詢在 my-bookings-content.tsx）。示意圖 M1。
import Link from 'next/link'
import { Calendar } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Badge, StatusBadge, type StatusType } from '@/components/ui/badge'
import { KpiCard } from '@/components/ui/kpi-card'
import { DateStrip, type DateStripGroup } from '@/components/bookings/date-strip'
import { formatTaipeiTime, taipeiParts } from '@/lib/taipei-time'
import BookingChangeActions from './booking-change-actions'
import CheckinButton from './checkin-button'
import type { CustomerBookingActionView, CustomerBookingNotes } from './customer-booking-rules'

const STATUS_TYPES: ReadonlyArray<StatusType> = [
  'pending',
  'confirmed',
  'cancelled',
  'completed',
  'no_show',
]
function asStatus(s: string): StatusType {
  return (STATUS_TYPES as readonly string[]).includes(s) ? (s as StatusType) : 'pending'
}

/** 一張卡片要顯示的資料（由 my-bookings-content.tsx 查好、算好） */
export type MyBookingCardData = {
  id: string
  status: string
  customerNotes: string | null
  checkedInAt: string | null
  serviceId: string
  tenant: { name: string; slug: string } | null
  service: { name: string; durationMinutes: number } | null
  slot: { startAt: string; endAt: string } | null
  /** 已取消卡片的灰底說明（cancelSummaryLine）；不是已取消或沒有紀錄時為 null */
  cancelSummary: string | null
  /** 已取消卡片的堂數結果（customerCancelOutcome） */
  cancelOutcome: string | null
  /** 現在能做什麼（customerBookingActions） */
  view: CustomerBookingActionView
  /** 成班說明與按鈕旁的說明（customerBookingNotes） */
  notes: CustomerBookingNotes
  /** 現在可以簽到（canCheckIn） */
  canCheckin: boolean
}

function groupKey(slotStart: string | undefined, status: string, now: Date): string {
  if (status === 'cancelled' || status === 'completed') return '已過'
  if (!slotStart) return '其他'
  const start = new Date(slotStart)
  const diffMs = start.getTime() - now.getTime()
  const dayMs = 24 * 3600 * 1000
  if (start < now) return '已過'
  if (diffMs < dayMs) return '今日'
  if (diffMs < 7 * dayMs) return '本週'
  return '之後'
}

const GROUP_ORDER = ['今日', '本週', '之後', '已過', '其他']

const groupKeyMap: Record<string, DateStripGroup> = {
  今日: 'today',
  本週: 'thisWeek',
  之後: 'later',
  已過: 'past',
  其他: 'past',
}

/** 卡片上的一句說明（成班資訊、為什麼只能請假、請假進度） */
function NoteLine({ children }: { children: string }) {
  return (
    <div className="font-cjk rounded-xl bg-muted px-3 py-2 text-xs leading-relaxed text-muted-foreground">
      {children}
    </div>
  )
}

export function BookingCard({
  b,
  cancelReasons,
}: {
  b: MyBookingCardData
  cancelReasons: string[] | null
}) {
  const { tenant, service, slot } = b
  const isCancelledOrCompleted = b.status === 'cancelled' || b.status === 'completed'
  const hasActions = b.view.kind !== 'none'

  const start = slot ? taipeiParts(slot.startAt) : null
  const day = start?.day
  const month = start ? String(start.month).padStart(2, '0') : ''
  const year = start?.year
  const weekday = start?.weekday ?? ''
  const time = slot ? formatTaipeiTime(slot.startAt) : ''

  const statusText =
    b.status === 'completed'
      ? b.checkedInAt
        ? `已簽到 · ${formatTaipeiTime(b.checkedInAt)}`
        : '已出席 · 期待下次見面'
      : b.status === 'cancelled'
        ? (b.cancelOutcome ?? '')
        : b.status === 'no_show'
          ? '未出席 · 不退回此堂'
          : ''

  return (
    <div
      className={`flex flex-col overflow-hidden rounded-2xl border border-border bg-card sm:flex-row ${
        isCancelledOrCompleted ? 'opacity-70' : ''
      }`}
    >
      <div className="flex w-full shrink-0 flex-row items-center gap-3.5 border-b border-border bg-muted px-5 py-4 sm:w-[132px] sm:flex-col sm:items-start sm:gap-1.5 sm:border-b-0 sm:border-r sm:px-[18px] sm:py-6">
        <div className="flex items-baseline gap-1.5">
          <span className="font-display text-[32px] font-normal leading-none sm:text-[44px]">
            {day ?? '—'}
          </span>
          <span className="font-mono text-[11px] tracking-[0.1em] text-muted-foreground">
            /{month}
          </span>
        </div>
        {start && (
          <>
            <div className="font-cjk text-[11px] tracking-[0.05em] text-muted-foreground">
              {year} · 週{weekday}
            </div>
            <div className="font-display text-[18px] font-normal tracking-[0.02em] sm:mt-auto sm:text-[22px]">
              {time}
            </div>
          </>
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-2.5 px-5 py-4 sm:px-6 sm:py-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="font-mono mb-1 text-[10.5px] uppercase tracking-[0.12em] text-muted-foreground">
              {tenant ? (
                <Link
                  href={`/${tenant.slug}`}
                  className="underline-offset-2 hover:text-foreground hover:underline"
                >
                  {tenant.name}
                </Link>
              ) : (
                '—'
              )}
              {service?.durationMinutes != null && <> · {service.durationMinutes} MIN</>}
            </div>
            <h3 className="font-display font-cjk text-lg font-black leading-tight sm:text-[22px]">
              {service?.name ?? '—'}
            </h3>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {b.view.kind === 'leave_pending' && <Badge variant="yellow">請假申請審核中</Badge>}
            <StatusBadge status={asStatus(b.status)} />
          </div>
        </div>

        {b.customerNotes && (
          <div className="font-cjk rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">
            <span className="font-mono mr-1 uppercase tracking-wider text-foreground/70">
              NOTE ·
            </span>
            {b.customerNotes}
          </div>
        )}

        {b.cancelSummary && (
          <div
            className="font-cjk truncate rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground"
            title={b.cancelSummary}
          >
            {b.cancelSummary}
          </div>
        )}

        {b.notes.formation && <NoteLine>{b.notes.formation}</NoteLine>}
        {b.notes.action && <NoteLine>{b.notes.action}</NoteLine>}

        <div className="mt-2 flex flex-wrap items-center gap-2">
          {b.canCheckin && <CheckinButton bookingId={b.id} />}
          {hasActions ? (
            <BookingChangeActions
              view={b.view}
              bookingId={b.id}
              tenantSlug={tenant?.slug ?? null}
              serviceId={b.serviceId}
              booking={
                slot && service
                  ? { serviceName: service.name, startAt: slot.startAt, endAt: slot.endAt }
                  : null
              }
              cancelReasons={cancelReasons}
            />
          ) : (
            !b.canCheckin &&
            statusText && (
              <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground">
                {statusText}
              </span>
            )
          )}
          <Link
            href={`/my-bookings/${b.id}`}
            className={cn(
              buttonVariants({
                variant: 'ghost',
                size: 'sm',
                className: 'ml-auto text-muted-foreground',
              }),
            )}
          >
            查看明細
          </Link>
        </div>
      </div>
    </div>
  )
}

export type MyBookingsViewProps = {
  now: Date
  bookings: MyBookingCardData[]
  pendingCount: number
  completedCount: number
  cancelledCount: number
  cancelReasons: string[] | null
}

/** KPI 卡片＋依時間分組的預約清單 */
export function MyBookingsView({
  now,
  bookings,
  pendingCount,
  completedCount,
  cancelledCount,
  cancelReasons,
}: MyBookingsViewProps) {
  const weekAhead = new Date(now.getTime() + 7 * 24 * 3600 * 1000)
  const thisWeekCount = bookings.filter((b) => {
    if (b.status !== 'pending' && b.status !== 'confirmed') return false
    const start = b.slot?.startAt
    if (!start) return false
    const t = new Date(start)
    return t >= now && t <= weekAhead
  }).length

  const grouped: Record<string, MyBookingCardData[]> = {}
  for (const b of bookings) {
    const key = groupKey(b.slot?.startAt, b.status, now)
    grouped[key] = grouped[key] ?? []
    grouped[key].push(b)
  }

  return (
    <>
      <section className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="本週" value={thisWeekCount} unit="筆" hint="未來 7 天" />
        {/* 第 2 階段用堂數預約直接成立，這個數字幾乎永遠是 0；示意圖 M1 說明這次不動它（等第 3 階段一起看） */}
        <KpiCard
          label="待回覆"
          value={pendingCount}
          unit="筆"
          hint="等教練確認"
          accent={pendingCount > 0}
        />
        <KpiCard label="已出席" value={completedCount} unit="筆" />
        <KpiCard label="已取消" value={cancelledCount} unit="筆" />
      </section>

      {bookings.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-dashed border-border bg-muted/40 p-16 text-center">
          <Calendar className="mx-auto size-10 text-muted-foreground" />
          <div className="font-mono mt-4 text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
            NO BOOKINGS
          </div>
          <p className="font-cjk mt-2 text-sm text-muted-foreground">
            尚無預約紀錄。透過教練的專屬連結即可預約。
          </p>
        </div>
      ) : (
        <div className="space-y-10">
          {GROUP_ORDER.filter((g) => grouped[g] && grouped[g].length > 0).map((g) => {
            const items = grouped[g]!
            return (
              <section key={g} className="space-y-3.5">
                <DateStrip groupKey={groupKeyMap[g] ?? 'past'} count={items.length} />
                <div className="flex flex-col gap-3">
                  {items.map((b) => (
                    <BookingCard key={b.id} b={b} cancelReasons={cancelReasons} />
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      )}
    </>
  )
}

/** 讀取失敗時整塊顯示（不顯示成空清單） */
export function MyBookingsLoadFailed() {
  return (
    <div className="mt-8 rounded-2xl border border-dashed border-border bg-muted/40 p-16 text-center">
      <Calendar className="mx-auto size-10 text-muted-foreground" />
      <p className="font-cjk mt-4 text-sm text-muted-foreground">目前無法取得預約，請稍後再試</p>
    </div>
  )
}
