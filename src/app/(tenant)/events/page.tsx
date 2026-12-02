import { notFound } from 'next/navigation'
import { requireTenantMember } from '@/lib/auth/get-session'
import { getTenantContext } from '@/lib/auth/get-tenant-context'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { EVENTS_ENABLED } from '@/lib/events/flags'
import { listTenantEvents } from '@/lib/events/queries'
import type { EventStatus, PaymentMethod } from '@/lib/events/event-terms'
import EventListView, { type EventListViewProps } from './_components/event-list-view'
import {
  buildEventCards,
  computeEventStats,
  eventTab,
  parseEventListTab,
} from './_components/event-list-logic'
import { loadSignupStatRows } from './_components/server-data'
import { safeErrorForLog } from '@/lib/events/event-rpc-errors'

export default async function EventsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>
}) {
  if (!EVENTS_ENABLED) notFound()
  const session = await requireTenantMember()
  const tab = parseEventListTab((await searchParams).tab)

  let props: EventListViewProps
  try {
    const supabase = await createSupabaseServerClient()
    const [tenant, rows] = await Promise.all([
      getTenantContext(session.tenantId),
      listTenantEvents(supabase, session.tenantId),
    ])
    const now = new Date()
    const events = rows.map((r) => ({
      ...r,
      status: r.status as EventStatus,
      payment_method: r.payment_method as PaymentMethod,
      fee: Number(r.fee),
    }))
    const inTabIds = events.filter((e) => eventTab(e, now) === tab).map((e) => e.id)
    const stats = computeEventStats(await loadSignupStatRows(supabase, inTabIds), now)
    props = {
      tab,
      loadError: false,
      hasAnyEvent: events.length > 0,
      cards: buildEventCards({ events, stats, tab, tenantSlug: tenant.slug, now }),
    }
  } catch (error) {
    console.error('[events] 活動清單讀取失敗', safeErrorForLog(error))
    props = { tab, loadError: true, hasAnyEvent: false, cards: [] }
  }

  return <EventListView {...props} />
}
