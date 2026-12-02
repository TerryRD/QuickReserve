import { notFound } from 'next/navigation'
import { requireTenantMember } from '@/lib/auth/get-session'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { EVENTS_ENABLED } from '@/lib/events/flags'
import EventForm from '../_components/event-form'
import LoadErrorView from '../_components/load-error'
import { loadEventFormProps } from '../_components/server-data'
import { safeErrorForLog } from '@/lib/events/event-rpc-errors'

export default async function NewEventPage() {
  if (!EVENTS_ENABLED) notFound()
  const session = await requireTenantMember()
  const supabase = await createSupabaseServerClient()
  let props
  try {
    props = await loadEventFormProps(supabase, session, null, new Date())
  } catch (error) {
    console.error('[events] 新增活動頁讀取失敗', safeErrorForLog(error))
    return <LoadErrorView backHref="/events" backLabel="活動" />
  }
  if (!props) notFound()
  return <EventForm {...props} />
}
