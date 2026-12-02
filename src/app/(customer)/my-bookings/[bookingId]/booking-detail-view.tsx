// 學員的預約明細頁畫面（只吃 props、不查資料；查詢在 page.tsx）。示意圖 M2。
import type { ReactNode } from 'react'
import Link from 'next/link'
import { StatusBadge, type StatusType } from '@/components/ui/badge'
import { BookingTimeline } from '@/components/bookings/booking-timeline'
import { CancelRecord } from '@/components/bookings/cancel-record'
import { LeaveRequestPanel, type LeaveRequestView } from '@/components/bookings/leave-request-panel'
import type { TimelineEntry } from '@/lib/activity-log'
import type { ActorRole, CancelCategory, ClassDisposition } from '@/lib/booking-terms'
import { formatTaipeiDateTime, formatTaipeiSlotRange } from '@/lib/taipei-time'
import BookingChangeActions from '../booking-change-actions'
import WithdrawLeaveButton from '../withdraw-leave-button'
import type { CustomerCancelOutcome } from '../cancel-outcome'
import type { CustomerBookingActionView, CustomerBookingNotes } from '../customer-booking-rules'
import type { ContactRow } from './contact-rows'

const RESCHEDULE_FAILED_MESSAGE = '目前無法取得改期資料，請稍後再試'
export const LEAVE_LOAD_FAILED_MESSAGE = '目前無法取得請假申請，請稍後再試'

type RelatedBooking = { id: string; startAt: string | null }
/** 改期的另一筆預約：查詢失敗時為 ok: false，不以「沒有改期」頂替（B6.9） */
export type RelatedResult = { ok: true; booking: RelatedBooking | null } | { ok: false }

export type BookingDetailViewProps = {
  booking: {
    id: string
    status: StatusType
    serviceId: string
    customerNotes: string | null
    cancelDeadlineAt: string | null
    /** 現在已超過取消期限 */
    cancelDeadlinePassed: boolean
  }
  tenant: { name: string; slug: string } | null
  service: { name: string; durationMinutes: number } | null
  slot: { startAt: string; endAt: string } | null
  /** 使用的那筆購買的總堂數 */
  purchaseTotal: number | null
  rescheduledFrom: RelatedResult | null
  rescheduledTo: RelatedResult | null
  /** 已取消時的取消紀錄；其他狀態為 null */
  cancel: {
    category: CancelCategory
    reason: string | null
    actorRole: ActorRole | null
    cancelledAt: string | null
    disposition: ClassDisposition | null
    outcome: CustomerCancelOutcome
    /** 「堂數」那一列的說法（改發補堂時，見 cancelRecordClassText）；其他情形為 null，照 disposition 寫 */
    classText?: string | null
  } | null
  contactRows: ContactRow[]
  timeline: { ok: true; entries: TimelineEntry[] } | { ok: false; message: string }
  /** 這筆預約的請假申請（新到舊）；讀取失敗為 'error' */
  leaveRequests: LeaveRequestView[] | 'error'
  view: CustomerBookingActionView
  notes: CustomerBookingNotes
  cancelReasons: string[] | null
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="font-mono text-[11px] font-bold tracking-[0.14em] text-muted-foreground">
        {title}
      </h2>
      {children}
    </section>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  )
}

function relatedLink(result: RelatedResult, text: (when: string) => string, fallback: string) {
  if (!result.ok) return <span className="text-muted-foreground">{RESCHEDULE_FAILED_MESSAGE}</span>
  if (!result.booking) return fallback
  const when = result.booking.startAt ? formatTaipeiDateTime(result.booking.startAt) : null
  return (
    <Link
      href={`/my-bookings/${result.booking.id}`}
      className="underline underline-offset-[3px] hover:text-muted-foreground"
    >
      {when ? text(when) : fallback}
    </Link>
  )
}

/** 堂數結果要看歷程才知道的兩種：退不了、歷程讀不到。取消紀錄的「堂數」改顯示這一句 */
function needsOutcomeLine(outcome: CustomerCancelOutcome): boolean {
  return outcome.kind === 'refund_failed' || outcome.kind === 'unknown'
}

export function BookingDetailView({
  booking: b,
  tenant,
  service,
  slot,
  purchaseTotal,
  rescheduledFrom,
  rescheduledTo,
  cancel,
  contactRows,
  timeline,
  leaveRequests,
  view,
  notes,
  cancelReasons,
}: BookingDetailViewProps) {
  const showBottom = view.kind === 'self' || view.kind === 'leave' || view.kind === 'unavailable'
  const showLeaveSection = leaveRequests === 'error' || leaveRequests.length > 0

  return (
    <div className="min-h-screen bg-background">
      <main className="mx-auto max-w-[800px] px-5 py-10 sm:px-10 sm:py-12">
        <Link
          href="/my-bookings"
          className="font-cjk text-sm text-muted-foreground hover:text-foreground"
        >
          ← 我的預約
        </Link>

        <div className="mt-4 flex flex-col gap-6 rounded-2xl border border-border bg-card px-5 py-5 sm:px-6 sm:py-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="font-mono mb-1 text-[10.5px] uppercase tracking-[0.12em] text-muted-foreground">
                {tenant?.name ?? '—'}
                {service?.durationMinutes != null && <> · {service.durationMinutes} MIN</>}
              </div>
              <h1 className="font-display font-cjk text-[22px] font-black leading-tight">
                {service?.name ?? '—'}
              </h1>
            </div>
            <StatusBadge status={b.status} />
          </div>

          <Section title="預約資料">
            <dl className="font-cjk grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              <Row label="上課時間">
                {slot ? formatTaipeiSlotRange(slot.startAt, slot.endAt) : '—'}
              </Row>
              <Row label="教練">
                {tenant ? (
                  <Link
                    href={`/${tenant.slug}`}
                    className="underline underline-offset-[3px] hover:text-muted-foreground"
                  >
                    {tenant.name}
                  </Link>
                ) : (
                  '—'
                )}
              </Row>
              {notes.formation && <Row label="成班">{notes.formation}</Row>}
              {purchaseTotal !== null && (
                <Row label="使用堂數">{purchaseTotal} 堂課的其中 1 堂</Row>
              )}
              {b.cancelDeadlineAt && (
                <Row label="取消期限">
                  {formatTaipeiDateTime(b.cancelDeadlineAt, { withYear: true })}
                  {b.cancelDeadlinePassed ? '（已過）' : ' 前可自行取消'}
                </Row>
              )}
              {rescheduledFrom && (
                <Row label="改期">
                  {relatedLink(
                    rescheduledFrom,
                    (when) => `由 ${when} 的預約改期而來`,
                    '由另一筆預約改期而來',
                  )}
                </Row>
              )}
              {rescheduledTo && (
                <Row label="改期">
                  {relatedLink(rescheduledTo, (when) => `已改期到 ${when}`, '已改期到新的時段')}
                </Row>
              )}
              {b.customerNotes && <Row label="我的備註">{b.customerNotes}</Row>}
            </dl>
          </Section>

          {showLeaveSection && (
            <Section title="請假申請">
              {leaveRequests === 'error' ? (
                <p className="font-cjk text-sm text-muted-foreground">
                  {LEAVE_LOAD_FAILED_MESSAGE}
                </p>
              ) : (
                <LeaveRequestPanel
                  viewer="customer"
                  requests={leaveRequests}
                  actions={
                    view.kind === 'leave_pending' ? (
                      <WithdrawLeaveButton requestId={view.requestId} />
                    ) : undefined
                  }
                />
              )}
            </Section>
          )}

          {cancel && (
            <Section title="取消紀錄">
              <CancelRecord
                viewer="customer"
                category={cancel.category}
                reason={cancel.reason}
                actorRole={cancel.actorRole}
                cancelledAt={cancel.cancelledAt}
                // 退不了或讀不到歷程時，「堂數」不顯示「不退回／已退回」，改在下面寫清楚
                disposition={needsOutcomeLine(cancel.outcome) ? null : cancel.disposition}
                // 改發補堂時不可寫成「已退回 1 堂」
                classText={
                  cancel.outcome.kind === 'makeup'
                    ? (cancel.classText ?? cancel.outcome.text)
                    : null
                }
              />
              {needsOutcomeLine(cancel.outcome) && (
                <p className="font-cjk text-sm text-muted-foreground">{cancel.outcome.text}</p>
              )}
            </Section>
          )}

          {contactRows.length > 0 && (
            <Section title="聯絡教練">
              <dl className="font-cjk grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                {contactRows.map((row) => (
                  <Row key={row.key} label={row.label}>
                    {/* 長 Email／LINE ID 沒有空白也要能斷行，避免手機版橫向溢出 */}
                    {row.href ? (
                      <a
                        href={row.href}
                        className="underline underline-offset-[3px] hover:text-muted-foreground"
                      >
                        <span className="break-all">{row.value}</span>
                      </a>
                    ) : (
                      <span className="break-all">{row.value}</span>
                    )}
                  </Row>
                ))}
              </dl>
            </Section>
          )}

          <Section title="歷程">
            {timeline.ok ? (
              <BookingTimeline entries={timeline.entries} viewer="customer" />
            ) : (
              <p className="font-cjk text-sm text-muted-foreground">{timeline.message}</p>
            )}
          </Section>

          {showBottom && (
            <div className="flex flex-col gap-3 border-t border-border pt-5">
              {notes.action && (
                <p className="font-cjk rounded-xl bg-muted px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                  {notes.action}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <BookingChangeActions
                  view={view}
                  bookingId={b.id}
                  tenantSlug={tenant?.slug ?? null}
                  serviceId={b.serviceId}
                  booking={
                    slot && service
                      ? { serviceName: service.name, startAt: slot.startAt, endAt: slot.endAt }
                      : null
                  }
                  cancelReasons={cancelReasons}
                  showWithdraw={false}
                />
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
