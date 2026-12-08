// 活動頁＋報名表單（示意圖 E5）＋查詢我的報名（E7）。網址：/[tenantSlug]/events/[code]
// 每次請求即時產生、不快取；狀態一律經 eventDisplayState，規格 §7 每一列的畫面見 _lib/event-page-view.ts。
// 收款帳號不會出現在這一頁（資料來源 getPublicEventByCode 本身就不含，交給表單的 props 也逐欄挑過）。
import { notFound } from 'next/navigation'
import { Star } from 'lucide-react'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { getTenantBySlug } from '@/lib/auth/get-tenant-context'
import { EVENTS_ENABLED } from '@/lib/events/flags'
import { eventDisplayState } from '@/lib/events/event-status'
import { PAYMENT_METHOD_LABEL } from '@/lib/events/event-terms'
import {
  getPublicEventByCode,
  getPublicEventStats,
  type PublicEvent,
  type PublicQuestion,
} from '@/lib/events/queries'
import { Badge } from '@/components/ui/badge'
import {
  CoachContact,
  NoticeBox,
  PublicShell,
  RefundSection,
  SuspendedNotice,
} from '../_components/page-bits'
import { EVENT_CODE_RE, formatEventRange, formatNtd } from '../_lib/copy'
import { eventPageView, type EventPageState } from '../_lib/event-page-view'
import { toLookupFormProps, toSignupFormProps } from '../_lib/public-props'
import SignupForm from './signup-form'
import LookupForm from './lookup-form'

export const dynamic = 'force-dynamic'

type Loaded = {
  state: EventPageState
  event: PublicEvent | null
  questions: PublicQuestion[]
  seatsTaken: number
}

async function loadEvent(tenantId: string, code: string, now: Date): Promise<Loaded> {
  if (!EVENT_CODE_RE.test(code)) {
    return { state: 'not_found', event: null, questions: [], seatsTaken: 0 }
  }
  try {
    const admin = createSupabaseAdminClient()
    const found = await getPublicEventByCode(admin, tenantId, code)
    if (!found) return { state: 'not_found', event: null, questions: [], seatsTaken: 0 }
    // 只有開放報名的活動需要人數（其他狀態不看名額）
    const stats =
      found.event.status === 'open'
        ? await getPublicEventStats(admin, found.event.id)
        : { seatsTaken: 0, waitlistCount: 0 }
    return {
      state: eventDisplayState({ event: found.event, ...stats, now }),
      event: found.event,
      questions: found.questions,
      seatsTaken: stats.seatsTaken,
    }
  } catch {
    // 讀取失敗：不可顯示成「找不到」或「額滿」
    return { state: 'read_failed', event: null, questions: [], seatsTaken: 0 }
  }
}

export default async function EventSignupPage({
  params,
}: {
  params: Promise<{ tenantSlug: string; code: string }>
}) {
  if (!EVENTS_ENABLED) notFound()
  const { tenantSlug, code } = await params
  const tenant = await getTenantBySlug(tenantSlug)
  if (!tenant) notFound()
  if (tenant.status === 'suspended') return <SuspendedNotice />

  const { state, event, questions, seatsTaken } = await loadEvent(tenant.id, code, new Date())
  const view = eventPageView({
    state,
    cancelReason: event?.cancel_reason,
    signupsPurgedAt: event?.signups_purged_at,
    capacity: event?.capacity,
    seatsTaken,
  })

  return (
    <PublicShell>
      {event && view.showEventInfo && (
        <section className="mb-8">
          <div className="mb-5 flex flex-wrap items-center gap-2">
            <Badge variant="yellow" icon={<Star className="size-3" />}>
              EVENT
            </Badge>
            <span className="font-mono text-[11px] tracking-[0.12em] text-muted-foreground">
              /{tenant.slug}
            </span>
          </div>
          <h1 className="font-display font-cjk text-[32px] font-black leading-tight sm:text-[44px]">
            {event.title}
          </h1>
          <div className="mt-2 flex flex-wrap items-baseline gap-3">
            <span className="font-cjk text-sm font-bold">{tenant.name}</span>
            <span className="font-mono text-[11px] font-bold uppercase tracking-[0.15em] text-muted-foreground">
              —— 教練 / COACH
            </span>
          </div>
          <dl className="font-cjk mt-6 grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 text-sm">
            <dt className="text-muted-foreground">時間</dt>
            <dd>{formatEventRange(event.start_at, event.end_at)}</dd>
            {event.location && (
              <>
                <dt className="text-muted-foreground">地點</dt>
                <dd className="break-words">{event.location}</dd>
              </>
            )}
            <dt className="text-muted-foreground">費用</dt>
            <dd>
              {event.payment_method === 'free' ? (
                '免費'
              ) : (
                <>
                  <b>{formatNtd(event.fee)}</b>／人・{PAYMENT_METHOD_LABEL[event.payment_method]}
                </>
              )}
            </dd>
            {view.seatsText && (
              <>
                <dt className="text-muted-foreground">名額</dt>
                <dd>{view.seatsText}</dd>
              </>
            )}
          </dl>
          {event.description && (
            <p className="font-cjk mt-5 whitespace-pre-line break-words text-sm leading-relaxed text-foreground/85">
              {event.description}
            </p>
          )}
        </section>
      )}

      {event && view.showEventInfo && (
        <div className="mb-8">
          <div className="hidden sm:block">
            <RefundSection
              paymentMethod={event.payment_method}
              startAt={event.start_at}
              noRefundDays={event.no_refund_days}
              refundNote={event.refund_note}
            />
          </div>
          <div className="sm:hidden">
            <RefundSection
              paymentMethod={event.payment_method}
              startAt={event.start_at}
              noRefundDays={event.no_refund_days}
              refundNote={event.refund_note}
              collapsible
            />
          </div>
        </div>
      )}

      {view.notice && !view.showForm && (
        <NoticeBox
          tone={view.notice.tone}
          title={view.notice.title}
          role={view.notice.tone === 'error' ? 'alert' : undefined}
          className="mb-6"
        >
          {view.notice.body}
        </NoticeBox>
      )}

      {event && view.showForm && (
        <section className="relative mb-8 rounded-2xl border border-border bg-card p-5 sm:p-7">
          <h2 className="font-cjk mb-5 text-lg font-bold">
            {view.submitMode === 'waitlist' ? '排候補' : '我要報名'}
          </h2>
          {view.notice && (
            <NoticeBox tone={view.notice.tone} className="mb-5">
              {view.notice.body ?? view.notice.title}
            </NoticeBox>
          )}
          <SignupForm
            {...toSignupFormProps({
              tenantSlug: tenant.slug,
              event,
              questions,
              submitMode: view.submitMode,
            })}
          />
        </section>
      )}

      {event && view.showLookup && <LookupForm {...toLookupFormProps(tenant.slug, event)} />}

      <CoachContact tenantSlug={tenant.slug} lineId={tenant.contact_line_id} />
    </PublicShell>
  )
}
