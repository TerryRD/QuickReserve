// 活動清單（示意圖 E1）。只吃 props，不查資料。
import Link from 'next/link'
import { CalendarDays, Plus } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { cn } from '@/lib/utils'
import CopyButton from './copy-button'
import PaymentMissingNotice from './payment-missing-notice'
import {
  EVENT_LIST_TABS,
  type EventCardData,
  type EventListTab,
  type StatusTone,
} from './event-list-logic'

export type EventListViewProps = {
  tab: EventListTab
  cards: EventCardData[]
  /** 讀取失敗：顯示錯誤，不可顯示成「還沒有活動」 */
  loadError: boolean
  /** 這個教練團隊有沒有任何一場活動（決定空的時候顯示哪一種說法） */
  hasAnyEvent: boolean
  /** 登入者是不是 Owner（收款帳號警告的說法不同） */
  isOwner: boolean
}

const TONE: Record<StatusTone, string> = {
  ok: 'bg-emerald-100 text-emerald-800',
  warn: 'bg-amber-100 text-amber-800',
  off: 'bg-slate-200 text-slate-700',
  muted: 'bg-slate-100 text-slate-500',
}

function Pill({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', className)}>
      {children}
    </span>
  )
}

function NewEventLink({ className }: { className?: string }) {
  return (
    <Link href="/events/new" className={cn(buttonVariants({ size: 'lg' }), className)}>
      <Plus className="mr-1 size-4" />
      新增活動
    </Link>
  )
}

export default function EventListView({
  tab,
  cards,
  loadError,
  hasAnyEvent,
  isOwner,
}: EventListViewProps) {
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">活動</h1>
          <p className="mt-1 text-sm text-muted-foreground">辦一次性的團體活動，開放大家報名</p>
        </div>
        <NewEventLink />
      </header>

      <nav aria-label="活動分類" className="flex flex-wrap gap-1">
        {EVENT_LIST_TABS.map((t) => (
          <Link
            key={t.id}
            href={t.id === 'active' ? '/events' : `/events?tab=${t.id}`}
            aria-current={t.id === tab ? 'page' : undefined}
            className={cn(
              'rounded-full border px-3 py-1.5 text-xs transition',
              t.id === tab
                ? 'border-primary bg-primary font-medium text-primary-foreground'
                : 'border-border bg-background text-muted-foreground hover:bg-muted',
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {loadError ? (
        <div
          role="alert"
          className="rounded-2xl border bg-card p-10 text-center text-sm text-muted-foreground"
        >
          目前無法取得活動資料，請稍後再試
        </div>
      ) : cards.length === 0 ? (
        hasAnyEvent ? (
          <EmptyState
            icon={<CalendarDays className="size-5" />}
            title="這個分類沒有活動"
            hint="切換上面的分類看看其他活動。"
          />
        ) : (
          <EmptyState
            icon={<CalendarDays className="size-5" />}
            title="還沒有活動"
            hint="建立一場活動，把連結貼到群組就能開始收報名。"
            cta={<NewEventLink />}
          />
        )
      ) : (
        <ul className="space-y-3">
          {cards.map((c) => (
            <li
              key={c.id}
              className="rounded-2xl border bg-card p-4 sm:p-5"
              data-testid="event-card"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h2 className="mr-1 text-base font-semibold break-all">{c.title}</h2>
                    <Pill className={TONE[c.statusTone]}>{c.statusLabel}</Pill>
                    {c.toVerifyCount > 0 && (
                      <Pill className="bg-amber-100 text-amber-800">待核對 {c.toVerifyCount}</Pill>
                    )}
                    {c.waitlistCount > 0 && (
                      <Pill className="bg-sky-100 text-sky-800">候補 {c.waitlistCount} 筆</Pill>
                    )}
                    {c.refundPendingCount > 0 && (
                      <Pill className="bg-red-100 text-red-700">
                        待處理退款 {c.refundPendingCount} 筆
                      </Pill>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                    <span>{c.rangeText}</span>
                    <span>
                      報名 {c.seatsTaken} / {c.capacity}
                    </span>
                    <span>{c.feeText}</span>
                  </div>
                  {c.paymentMissing && (
                    <PaymentMissingNotice kind="live_missing" isOwner={isOwner} className="mt-2" />
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                  {c.publicPath && (
                    <CopyButton
                      value={c.publicPath}
                      absolutePath
                      label="複製連結"
                      successMessage="已複製報名連結"
                    />
                  )}
                  {c.rosterHref && (
                    <Link href={c.rosterHref} className={buttonVariants({ size: 'sm' })}>
                      名單
                    </Link>
                  )}
                  <Link
                    href={c.editHref}
                    className="px-2 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                  >
                    編輯
                  </Link>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
