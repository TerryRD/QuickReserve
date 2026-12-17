// 預約確認頁的畫面（只吃 props、不查資料；查詢在 page.tsx）。示意圖 M5。
import Link from 'next/link'
import { format, parseISO } from 'date-fns'
import { ArrowLeft, Package } from 'lucide-react'
import { formatTaipeiTime, taipeiDateKey } from '@/lib/taipei-time'
import { SectionHead } from '@/components/ui/section-head'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PrimaryCtaLink } from '@/components/ui/primary-cta'
import { BOOKING_RPC_ERROR_MESSAGE } from '@/lib/booking-rpc-errors'
import BookForm, { type PurchaseOption } from './book-form'
import { BOOK_FORM_TEXT, cancelPolicyText } from './book-text'
import { tenantPageHref } from '@/app/[tenantSlug]/tenant-page-href'

export const UNAVAILABLE_NOTICE = {
  kicker: '無法預約',
  title: '時段已不可預約',
  hint: '該時段可能已被其他學員預約或取消。',
}

export const LOAD_FAILED_NOTICE = {
  kicker: '暫時無法顯示',
  title: '目前無法取得時段資料',
  hint: '請稍後再試。',
}

export const ALREADY_BOOKED_NOTICE = {
  kicker: '已預約',
  title: '您已預約這個時段',
  hint: '可以到「我的預約」查看這筆預約。',
}

/** 時段被帶活動的教練的活動擋住（規格 §13.1）；說明與送出預約被擋時的訊息同一句 */
export const EVENT_BLOCKED_NOTICE = {
  kicker: '無法預約',
  title: '這個時間不能預約',
  hint: BOOKING_RPC_ERROR_MESSAGE.SLOT_EVENT_BLOCKED,
}

const NOTICE_LINK_CLASS =
  'font-mono inline-flex items-center gap-2 rounded-full border border-border bg-card px-4 py-2 text-xs uppercase tracking-wider hover:bg-muted'

/** 不能進入預約表單時的提示卡片（時段已不可預約、讀不到時段資料、已預約這個時段共用同一個版型） */
export function SlotNotice({
  kicker,
  title,
  hint,
  tenantSlug,
  showMyBookingsLink = false,
  serviceId = null,
  rescheduleFrom = null,
}: {
  kicker: string
  title: string
  hint: string
  tenantSlug: string | null
  showMyBookingsLink?: boolean
  /** 回教練頁時帶上的服務與改期參數：改期中回去改選時段，仍要留在改期模式 */
  serviceId?: string | null
  rescheduleFrom?: string | null
}) {
  return (
    <main className="grid min-h-screen place-items-center bg-background p-6">
      <div className="max-w-md rounded-2xl border border-border bg-card p-10 text-center">
        <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
          {kicker}
        </div>
        <h2 className="font-display mt-4 text-2xl uppercase">{title}</h2>
        <p className="font-cjk mt-2 text-sm text-muted-foreground">{hint}</p>
        {(tenantSlug || showMyBookingsLink) && (
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            {tenantSlug && (
              <Link
                href={tenantPageHref(tenantSlug, {
                  service: serviceId,
                  reschedule: rescheduleFrom,
                })}
                className={NOTICE_LINK_CLASS}
              >
                <ArrowLeft className="size-3" /> 回教練頁
              </Link>
            )}
            {showMyBookingsLink && (
              <Link href="/my-bookings" className={NOTICE_LINK_CLASS}>
                查看我的預約
              </Link>
            )}
          </div>
        )}
      </div>
    </main>
  )
}

/** 完全沒有可用的堂數（照現有畫面，不變） */
export function BookNoBalanceView({
  tenant,
  serviceName,
}: {
  tenant: { name: string; slug: string } | null
  serviceName: string | null
}) {
  const tenantSlug = tenant?.slug ?? ''
  return (
    <div className="min-h-screen bg-background">
      <main className="mx-auto max-w-[920px] space-y-7 px-5 py-10 sm:px-10 sm:py-14">
        {tenant && (
          <Link
            href={`/${tenant.slug}`}
            className="font-mono inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.18em] text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3" />
            {tenant.name}
          </Link>
        )}
        <SectionHead
          kicker={`/book · ${tenantSlug}`}
          title="預約確認"
          eng="CONFIRM"
          hint={`您目前沒有 ${serviceName ?? '此服務'} 的剩餘堂數，請先購買。`}
        />
        <EmptyState
          icon={<Package className="size-5" />}
          title="沒有可用的剩餘堂數"
          hint="先購買堂數才能預約"
          cta={<PrimaryCtaLink href={`/${tenantSlug}/packages`}>去購買堂數</PrimaryCtaLink>}
        />
      </main>
    </div>
  )
}

export type BookConfirmViewProps = {
  slotId: string
  tenant: { name: string; slug: string } | null
  slot: { startAt: string; endAt: string }
  service: {
    name: string
    durationMinutes: number
    price: number | null
    /** 讀不到時不顯示取消政策（不用寫死的時數頂替） */
    cancelDeadlineHours: number | null
  } | null
  rescheduleFrom: string | null
  /** 回教練頁時帶上的服務（改期中回去仍停在同一個服務） */
  serviceId?: string | null
  purchases: PurchaseOption[]
  defaultPurchaseId: string | null
  expiredNotice: { hint: string; otherSlotsHref: string; packagesHref: string } | null
}

export function BookConfirmView({
  slotId,
  tenant,
  slot,
  service,
  rescheduleFrom,
  serviceId = null,
  purchases,
  defaultPurchaseId,
  expiredNotice,
}: BookConfirmViewProps) {
  const tenantSlug = tenant?.slug ?? ''
  const policy =
    service?.cancelDeadlineHours != null ? cancelPolicyText(service.cancelDeadlineHours) : null

  return (
    <div className="min-h-screen bg-background">
      <main className="mx-auto max-w-[920px] space-y-7 px-5 py-10 sm:px-10 sm:py-14">
        {tenant && (
          <Link
            href={tenantPageHref(tenant.slug, { service: serviceId, reschedule: rescheduleFrom })}
            className="font-mono inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.18em] text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3" />
            {tenant.name}
          </Link>
        )}

        <SectionHead
          kicker={`/book · ${tenantSlug}`}
          title={rescheduleFrom ? '改期確認' : '預約確認'}
          eng="CONFIRM"
          hint={
            expiredNotice
              ? undefined
              : rescheduleFrom
                ? BOOK_FORM_TEXT.rescheduleHint
                : BOOK_FORM_TEXT.hint
          }
        />

        {rescheduleFrom && (
          <div className="rounded-2xl bg-accent px-4 py-3 font-cjk text-xs text-accent-foreground">
            {BOOK_FORM_TEXT.rescheduleNotice}
          </div>
        )}

        {/* Slot detail card */}
        <Card className="p-7">
          <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
            {format(parseISO(taipeiDateKey(slot.startAt)), 'EEEE, MMM dd')}
          </div>
          <div className="font-display mt-1 text-5xl leading-none tracking-tight">
            {formatTaipeiTime(slot.startAt)}
            <span className="text-muted-foreground/60 ml-3 text-2xl">
              –{formatTaipeiTime(slot.endAt)}
            </span>
          </div>
          <div className="font-cjk mt-3 text-base">
            {service?.name} · {service?.durationMinutes} 分鐘
          </div>
          {service?.price ? (
            <div className="mt-4 border-t border-dashed border-border pt-4">
              <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                PRICE
              </div>
              <div className="font-display mt-1 text-lg">
                NT$ {Number(service.price).toLocaleString()}
              </div>
            </div>
          ) : null}
        </Card>

        {/* Cancellation policy */}
        {policy && !expiredNotice && (
          <div className="rounded-2xl border border-border bg-muted/40 p-5">
            <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
              POLICY · 取消政策
            </div>
            <p className="font-cjk mt-2 text-xs leading-relaxed text-muted-foreground">
              {policy.before} <strong className="text-foreground">{policy.strong}</strong>{' '}
              {policy.after}
            </p>
          </div>
        )}

        {/* Submit (preserves existing server action via BookForm) */}
        <BookForm
          slotId={slotId}
          rescheduleFrom={rescheduleFrom}
          purchases={purchases}
          defaultPurchaseId={defaultPurchaseId}
          expiredNotice={expiredNotice}
        />
      </main>
    </div>
  )
}
