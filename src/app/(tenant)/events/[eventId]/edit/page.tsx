import { notFound } from 'next/navigation'
import { requireTenantMember } from '@/lib/auth/get-session'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { EVENTS_ENABLED } from '@/lib/events/flags'
import EventForm from '../../_components/event-form'
import LoadErrorView from '../../_components/load-error'
import { loadEventFormProps } from '../../_components/server-data'
import { safeErrorForLog } from '@/lib/events/event-rpc-errors'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function EditEventPage({ params }: { params: Promise<{ eventId: string }> }) {
  if (!EVENTS_ENABLED) notFound()
  const session = await requireTenantMember()
  const { eventId } = await params
  if (!UUID_RE.test(eventId)) notFound()
  const supabase = await createSupabaseServerClient()
  let props
  try {
    props = await loadEventFormProps(supabase, session, eventId, new Date())
  } catch (error) {
    console.error('[events] 編輯活動頁讀取失敗', safeErrorForLog(error))
    return <LoadErrorView backHref="/events" backLabel="活動" />
  }
  if (!props) notFound()
  return <EventForm key={props.eventId} {...props} />
}
