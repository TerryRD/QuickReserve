// 公開頁 /[tenantSlug] 的「活動」區塊（示意圖 E4，規格 §13）。
// 只列開放報名與停止報名、還沒結束的活動；沒有就整塊不顯示；
// 讀取失敗顯示「目前無法取得資料」，不可當成沒有活動（規格 §7、§15.1 最後一列）。
// 呼叫端要先確認 EVENTS_ENABLED，關閉時不放這個元件（也就不會查活動）。
import type { ReactNode } from 'react'
import Link from 'next/link'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { eventDisplayState } from '@/lib/events/event-status'
import { getPublicEventStats, listPublicOpenEvents } from '@/lib/events/queries'
import { SectionHead } from '@/components/ui/section-head'
import { eventCardStatusText } from '../_lib/event-page-view'
import { toEventCardData, type EventCardData } from '../_lib/public-props'
import { READ_FAILED_MESSAGE, eventPagePath, formatEventRange, formatFee } from '../_lib/copy'

/** 讀取活動與每場的人數；任何一步失敗就丟錯 */
export async function loadPublicEventCards(tenantId: string, now: Date): Promise<EventCardData[]> {
  const admin = createSupabaseAdminClient()
  const events = await listPublicOpenEvents(admin, tenantId, now)
  const stats = await Promise.all(
    events.map((e) =>
      // 停止報名的不必算名額（顯示「報名已截止」）
      e.status === 'open'
        ? getPublicEventStats(admin, e.id)
        : Promise.resolve({ seatsTaken: 0, waitlistCount: 0 }),
    ),
  )
  return events.map((e, i) => {
    const s = stats[i]!
    const state = eventDisplayState({ event: e, ...s, now })
    return toEventCardData(e, eventCardStatusText(state, e.capacity, s.seatsTaken))
  })
}

function SectionFrame({ children }: { children: ReactNode }) {
  return (
    <section
      id="events"
      className="border-t border-border px-5 py-12 sm:px-10 sm:py-16 lg:px-[72px]"
    >
      <SectionHead
        kicker="SECTION / 02"
        title="活動"
        eng="EVENTS"
        hint="不用註冊，填姓名電話就能報名。"
      />
      {children}
    </section>
  )
}

export function EventCard({
  card,
  index,
  tenantSlug,
}: {
  card: EventCardData
  index: number
  tenantSlug: string
}) {
  const no = String(index + 1).padStart(2, '0')
  return (
    <Link
      href={eventPagePath(tenantSlug, card.code)}
      className="group relative flex flex-col gap-2 rounded-2xl border border-border bg-card p-6 transition-shadow hover:shadow-[0_8px_24px_-18px_rgba(0,0,0,0.25)]"
    >
      <span
        aria-hidden
        className="font-display pointer-events-none absolute right-5 top-4 text-7xl leading-none opacity-10"
      >
        {no}
      </span>
      <div className="font-mono flex items-center gap-2 text-[10.5px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
        <span className="h-0.5 w-3.5 rounded bg-accent" />
        EVENT / {no}
      </div>
      <h3 className="font-display font-cjk text-[20px] font-black leading-tight">{card.title}</h3>
      <div className="font-cjk text-sm leading-relaxed text-muted-foreground">
        <div>{formatEventRange(card.startAt, card.endAt, { withYear: false })}</div>
        {card.location && <div>{card.location}</div>}
      </div>
      <div className="mt-auto flex items-baseline justify-between gap-3 border-t border-dashed border-border pt-3">
        <span className="font-cjk text-[12px] font-semibold tracking-wide text-muted-foreground">
          {card.statusText}
        </span>
        <span className="font-display border-b-[3px] border-accent pb-px text-[22px] leading-none">
          {formatFee(card.fee)}
        </span>
      </div>
    </Link>
  )
}

export default async function PublicEventsSection({
  tenantId,
  tenantSlug,
}: {
  tenantId: string
  tenantSlug: string
}) {
  let cards: EventCardData[]
  try {
    cards = await loadPublicEventCards(tenantId, new Date())
  } catch {
    return (
      <SectionFrame>
        <p
          role="alert"
          className="font-cjk rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground"
        >
          {READ_FAILED_MESSAGE}
        </p>
      </SectionFrame>
    )
  }
  if (cards.length === 0) return null

  return (
    <SectionFrame>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card, i) => (
          <EventCard key={card.code} card={card} index={i} tenantSlug={tenantSlug} />
        ))}
      </div>
    </SectionFrame>
  )
}
