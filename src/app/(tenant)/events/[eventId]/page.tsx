// 教練端：一場活動的名單與對帳（示意圖 E8、E8a、E8b、E8c；規格 §5.4～§5.11、§12.1）。
// 網址參數：view=cards|table（預設卡片）、filter=all|active|waitlist|cancelled（一次選一個）。
// 進頁面先呼叫 event_signups_refresh，再讀活動、題目、名單。任何讀取失敗都顯示錯誤，不顯示成 0 或空名單。
import type { ReactNode } from 'react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, Users } from 'lucide-react'
import { z } from 'zod'
import { requireTenantMember } from '@/lib/auth/get-session'
import { getTenantContext } from '@/lib/auth/get-tenant-context'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { EVENTS_ENABLED } from '@/lib/events/flags'
import { safeErrorForLog } from '@/lib/events/event-rpc-errors'
import { EVENT_READ_FAILED_MESSAGE, getEventSeatsTakenForMember } from '@/lib/events/queries'
import {
  NOT_PROMOTED_LABEL,
  PAYMENT_METHOD_LABEL,
  REFUND_STATE_LABEL_TENANT,
  SIGNUP_STATUS_LABEL_TENANT,
  type EventStatus,
  type PaymentMethod,
} from '@/lib/events/event-terms'
import {
  isPurgeWarningDue,
  purgeDate,
  seatsLeft,
  tenantEventStatusLabel,
} from '@/lib/events/event-status'
import { formatAnswer } from '@/lib/events/questions'
import {
  formatTaipeiDate,
  formatTaipeiDateTime,
  formatTaipeiSlotRange,
  taipeiDateKey,
} from '@/lib/taipei-time'
import { EmptyState } from '@/components/ui/empty-state'
import { KpiCard } from '@/components/ui/kpi-card'
import { loadRoster } from './_components/roster-data'
import {
  ROSTER_FILTERS,
  ROSTER_FILTER_LABEL,
  eventActions,
  filterSignups,
  formatNtd,
  parsePurgeSummary,
  parseRosterFilter,
  parseRosterView,
  phoneListText,
  rosterStats,
  signupActions,
  signupGroup,
  signupStatusText,
  sortActiveForCards,
  type RosterFilter,
  type RosterSignup,
  type RosterView,
} from './_components/roster-model'
import { SignupCard } from './_components/signup-card'
import { EventActions } from './_components/event-actions'
import { ExportButton } from './_components/export-button'
import { CopyButton } from './_components/copy-button'
import { RosterTable, type TableRow } from './_components/roster-table'
import type { ActionEvent } from './_components/signup-actions'

function rosterHref(eventId: string, view: RosterView, filter: RosterFilter): string {
  const params = new URLSearchParams()
  if (view !== 'cards') params.set('view', view)
  if (filter !== 'all') params.set('filter', filter)
  const qs = params.toString()
  return `/events/${eventId}${qs ? `?${qs}` : ''}`
}

function eventTimeRange(start: string, end: string): string {
  return taipeiDateKey(start) === taipeiDateKey(end)
    ? formatTaipeiSlotRange(start, end)
    : `${formatTaipeiDateTime(start, { withYear: true })}–${formatTaipeiDateTime(end)}`
}

function BackLink() {
  return (
    <Link
      href="/events"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-4" />
      活動
    </Link>
  )
}

function ReadError() {
  return (
    <div className="space-y-6">
      <BackLink />
      <div
        role="alert"
        className="rounded-2xl border border-destructive/30 bg-destructive/5 p-6 text-sm text-destructive"
      >
        {EVENT_READ_FAILED_MESSAGE}
      </div>
    </div>
  )
}

function Notice({ tone, children }: { tone: 'warn' | 'info' | 'danger'; children: ReactNode }) {
  const cls =
    tone === 'danger'
      ? 'border-destructive/30 bg-destructive/5'
      : tone === 'warn'
        ? 'border-amber-300 bg-amber-50 dark:bg-amber-950/30'
        : 'border-border bg-muted/50'
  return (
    <div
      className={`font-cjk flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-3 text-sm ${cls}`}
    >
      {children}
    </div>
  )
}

export default async function EventRosterPage({
  params,
  searchParams,
}: {
  params: Promise<{ eventId: string }>
  searchParams: Promise<{ view?: string | string[]; filter?: string | string[] }>
}) {
  if (!EVENTS_ENABLED) notFound()
  const session = await requireTenantMember()
  const { eventId } = await params
  if (!z.string().uuid().safeParse(eventId).success) notFound()
  const sp = await searchParams
  const view = parseRosterView(sp.view)
  const filter = parseRosterFilter(sp.filter)

  const now = new Date()
  const supabase = await createSupabaseServerClient()
  const result = await loadRoster(supabase, session.tenantId, eventId, now)
  if (result.kind === 'not_found') notFound()
  if (result.kind === 'error') return <ReadError />

  let tenantSlug: string
  try {
    tenantSlug = (await getTenantContext(session.tenantId)).slug
  } catch (err) {
    console.error('[events-roster] 讀取教練團隊失敗', safeErrorForLog(err))
    return <ReadError />
  }

  const { event, questions, signups } = result.data
  // loadRoster 已確認過狀態與付款方式是認得的值
  const eventStatus = event.status as EventStatus
  const paymentMethod = event.payment_method as PaymentMethod
  const fee = Number(event.fee)

  const purgeFields = {
    status: eventStatus,
    end_at: event.end_at,
    cancelled_at: event.cancelled_at,
    signups_purged_at: event.signups_purged_at,
  }

  const header = (
    <header className="space-y-3">
      <BackLink />
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="font-cjk text-2xl font-bold tracking-tight">{event.title}</h1>
        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium">
          {tenantEventStatusLabel({ status: eventStatus, end_at: event.end_at }, now)}
        </span>
      </div>
      <p className="font-cjk text-sm text-muted-foreground">
        {eventTimeRange(event.start_at, event.end_at)}
        {fee > 0
          ? `・${formatNtd(fee)}／人・${PAYMENT_METHOD_LABEL[paymentMethod]}`
          : `・${PAYMENT_METHOD_LABEL.free}`}
        {event.location ? `・${event.location}` : ''}
      </p>
    </header>
  )

  // ---------- 報名資料已滿 90 天刪除：只顯示留下的統計 ----------
  if (event.signups_purged_at) {
    const summary = parsePurgeSummary(event.purge_summary)
    if (!summary) {
      console.error('[events-roster] 刪除後的統計無法辨識', event.id)
      return <ReadError />
    }
    const items: Array<[string, string]> = [
      [`${summary.signupsActive} 筆`, `正式報名・${summary.peopleActive} 人`],
      [`${summary.paidCount} 筆`, `已收款・${formatNtd(summary.paidAmount)}`],
      [`${summary.waitlisted} 筆`, `候補（${NOT_PROMOTED_LABEL}）`],
      [`${summary.cancelled} 筆`, '取消'],
      [`${summary.refunded} 筆`, REFUND_STATE_LABEL_TENANT.refunded],
      [`${summary.refundPending} 筆`, `刪除時仍${REFUND_STATE_LABEL_TENANT.pending}`],
    ]
    return (
      <div className="space-y-6">
        {header}
        <Notice tone="info">
          報名資料已於 {formatTaipeiDate(event.signups_purged_at)} 刪除，只保留統計。
        </Notice>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {items.map(([value, label]) => (
            <div key={label} className="rounded-2xl border border-border bg-card p-4">
              <div className="font-display text-2xl">{value}</div>
              <div className="font-cjk mt-1 text-sm text-muted-foreground">{label}</div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  // ---------- 名單 ----------
  // 已佔名額（與剩餘名額）用資料庫函式算的數字（名額算法只在那裡）；讀不到就顯示錯誤，不當成 0。
  // 其他數字照舊由名單算
  let seatsTaken: number
  try {
    seatsTaken = await getEventSeatsTakenForMember(supabase, event.id)
  } catch {
    // getEventSeatsTakenForMember 已記錄錯誤
    return <ReadError />
  }
  const stats = {
    ...rosterStats(signups, event.capacity, now),
    seatsTaken,
    seatsLeft: seatsLeft(event.capacity, seatsTaken),
  }
  const actionEvent: ActionEvent = {
    id: event.id,
    startAt: event.start_at,
    noRefundDays: event.no_refund_days,
    holdHours: event.transfer_hold_hours,
    capacity: event.capacity,
    seatsTaken: stats.seatsTaken,
  }

  const answersSummary = (s: RosterSignup): string =>
    questions
      .map((q) => {
        const text = formatAnswer(q, s.answers[q.id])
        return text ? `${q.label}：${text}` : ''
      })
      .filter(Boolean)
      .join('／')

  const statusTextOf = (s: RosterSignup) => signupStatusText(s, event.start_at, now)

  const active = signups.filter((s) => signupGroup(s) === 'active')
  const waitlist = signups.filter((s) => signupGroup(s) === 'waitlist')
  const cancelled = signups.filter((s) => signupGroup(s) === 'cancelled')
  const activePhones = phoneListText(active)
  const waitlistPhones = phoneListText(waitlist)
  // 活動取消後：所有報名都變成已取消，「全部電話」是因活動取消而取消的那些人
  const eventCancelledPhones = phoneListText(cancelled.filter((s) => s.cancelledBy === 'event'))

  const showPurgeWarning = isPurgeWarningDue(purgeFields, now)
  const visible = filterSignups(signups, filter)

  const card = (s: RosterSignup, positionLabel?: string) => (
    <SignupCard
      key={s.id}
      signup={s}
      statusText={statusTextOf(s)}
      answersSummary={answersSummary(s)}
      actions={signupActions(s, { status: eventStatus }, now)}
      event={actionEvent}
      positionLabel={positionLabel}
    />
  )

  const tableRows: TableRow[] = visible.map((s) => ({
    ...s,
    statusText: statusTextOf(s),
    answerTexts: questions.map((q) => formatAnswer(q, s.answers[q.id])),
  }))

  const kpis: Array<{ label: string; value: string | number; hint?: string }> = [
    { label: '已佔名額（人）', value: `${stats.seatsTaken} / ${stats.capacity}` },
  ]
  if (paymentMethod === 'transfer') {
    kpis.push({
      label: SIGNUP_STATUS_LABEL_TENANT.transfer_reported,
      value: stats.toVerifyCount,
      hint: '已填末 5 碼',
    })
  }
  if (paymentMethod !== 'free') {
    kpis.push({
      label: SIGNUP_STATUS_LABEL_TENANT.paid,
      value: stats.paidCount,
      hint: formatNtd(stats.paidAmount),
    })
  }
  if (paymentMethod === 'transfer') {
    kpis.push({
      label: SIGNUP_STATUS_LABEL_TENANT.awaiting_transfer,
      value: stats.awaitingCount,
      hint: '保留中',
    })
  }
  kpis.push(
    { label: SIGNUP_STATUS_LABEL_TENANT.waitlisted, value: stats.waitlistCount },
    { label: REFUND_STATE_LABEL_TENANT.pending, value: stats.refundPendingCount },
  )

  return (
    <div className="space-y-6">
      {header}

      <EventActions
        eventId={event.id}
        title={event.title}
        publicPath={eventStatus === 'draft' ? null : `/${tenantSlug}/events/${event.code}`}
        actions={eventActions({ status: eventStatus })}
        activePhones={activePhones}
        waitlistPhones={waitlistPhones}
        counts={{
          active: stats.groupCounts.active,
          waitlist: stats.groupCounts.waitlist,
          paid: stats.paidCount,
          toVerify: stats.toVerifyCount,
        }}
        schedule={{
          startAt: event.start_at,
          endAt: event.end_at,
          hostMemberIds: event.host_member_ids,
        }}
      />

      {eventStatus === 'cancelled' && (
        <Notice tone="danger">
          <span>
            <b>這場活動已取消</b>
            {event.cancel_reason ? `　原因：${event.cancel_reason}` : ''}
          </span>
          <CopyButton
            text={eventCancelledPhones}
            label="複製全部電話"
            successMessage="已複製報名者的電話"
            emptyMessage="沒有報名者的電話"
          />
        </Notice>
      )}

      {showPurgeWarning && (
        <Notice tone="warn">
          <span>
            這場活動的報名資料會在 {formatTaipeiDate(purgeDate(purgeFields))}{' '}
            自動刪除，需要留存請先匯出。
          </span>
          <ExportButton eventId={event.id} filter="all" />
        </Notice>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {kpis.map((k) => (
          <KpiCard key={k.label} label={k.label} value={k.value} hint={k.hint} className="p-4" />
        ))}
      </div>

      {stats.waitlistCount > 0 && stats.seatsLeft > 0 && eventStatus !== 'cancelled' && (
        <Notice tone="warn">
          <span>
            <b>目前空出 {stats.seatsLeft} 個名額</b>，候補還有 {stats.waitlistCount}{' '}
            筆。請打電話給候補的人，再按「轉成正式報名」。
          </span>
          <Link
            href={`${rosterHref(event.id, 'cards', 'waitlist')}#waitlist`}
            className="underline underline-offset-2"
          >
            看候補
          </Link>
        </Notice>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-full border border-border p-0.5">
            {(['cards', 'table'] as const).map((v) => (
              <Link
                key={v}
                href={rosterHref(event.id, v, filter)}
                aria-current={view === v ? 'page' : undefined}
                className={`rounded-full px-3 py-1 text-xs ${
                  view === v ? 'bg-primary font-medium text-primary-foreground' : 'text-foreground'
                }`}
              >
                {v === 'cards' ? '卡片' : '表格'}
              </Link>
            ))}
          </div>
          <div className="flex flex-wrap gap-1">
            {ROSTER_FILTERS.map((f) => (
              <Link
                key={f}
                href={rosterHref(event.id, view, f)}
                aria-current={filter === f ? 'page' : undefined}
                className={`rounded-full border px-3 py-1.5 text-xs transition ${
                  filter === f
                    ? 'border-primary bg-primary font-medium text-primary-foreground'
                    : 'border-border bg-card text-muted-foreground hover:border-foreground/40'
                }`}
              >
                {ROSTER_FILTER_LABEL[f]} {stats.groupCounts[f]}
              </Link>
            ))}
          </div>
        </div>
        <ExportButton eventId={event.id} filter={filter} />
      </div>

      {view === 'table' ? (
        <RosterTable rows={tableRows} columns={questions.map((q) => q.label)} />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<Users className="size-5" />}
          title={signups.length === 0 ? '還沒有人報名' : '沒有符合的報名'}
        />
      ) : (
        <div className="space-y-8">
          {(filter === 'all' || filter === 'active') && active.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-cjk text-base font-semibold">
                正式報名 {active.length} 筆
                <span className="ml-2 text-sm font-normal text-muted-foreground">
                  佔 {stats.seatsTaken} 人（{SIGNUP_STATUS_LABEL_TENANT.expired}的不佔）
                </span>
              </h2>
              <div className="space-y-3">{sortActiveForCards(active).map((s) => card(s))}</div>
            </section>
          )}

          {(filter === 'all' || filter === 'waitlist') && waitlist.length > 0 && (
            <section id="waitlist" className="scroll-mt-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-cjk text-base font-semibold">
                  {SIGNUP_STATUS_LABEL_TENANT.waitlisted} {waitlist.length} 筆
                  <span className="ml-2 text-sm font-normal text-muted-foreground">依順位</span>
                </h2>
                <CopyButton
                  text={waitlistPhones}
                  label="複製候補電話"
                  successMessage="已複製候補的電話"
                />
              </div>
              <p className="font-cjk text-sm">
                <b>目前空出 {stats.seatsLeft} 個名額</b>
                <span className="text-muted-foreground">
                  （已佔 {stats.seatsTaken} / {stats.capacity}）
                </span>
              </p>
              <div className="space-y-3">
                {[...waitlist]
                  .sort((a, b) => a.signupNo - b.signupNo)
                  .map((s) => card(s, `第 ${s.waitlistPosition} 順位`))}
              </div>
              <p className="font-cjk text-xs text-muted-foreground">
                順位照送出時間。第一位聯絡不上，可以先轉第二位。活動開始後還在候補的，顯示「
                {NOT_PROMOTED_LABEL}」，不用處理。
              </p>
            </section>
          )}

          {(filter === 'all' || filter === 'cancelled') && cancelled.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-cjk text-base font-semibold">
                {SIGNUP_STATUS_LABEL_TENANT.cancelled} {cancelled.length} 筆
              </h2>
              <div className="space-y-3">{cancelled.map((s) => card(s))}</div>
            </section>
          )}
        </div>
      )}
    </div>
  )
}
