// 名單匯出（規格 §5.11、示意圖 E8b）：/events/<活動 id>/export?filter=all|active|waitlist|cancelled
// 順序：功能開關 → 登入且是教練團隊成員 → event_signups_refresh → 讀資料 → 產生 CSV。
// 任何一步失敗都回錯誤狀態碼與白話訊息，不回空白或一半的檔案；回應不快取。
import { z } from 'zod'
import { EVENTS_ENABLED } from '@/lib/events/flags'
import { safeErrorForLog } from '@/lib/events/event-rpc-errors'
import { getSession } from '@/lib/auth/get-session'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { loadRoster } from '../_components/roster-data'
import { filterSignups, parseRosterFilter } from '../_components/roster-model'
import { buildRosterCsv, rosterContentDisposition, rosterFileName } from '../_components/roster-csv'

export const dynamic = 'force-dynamic'

const EXPORT_FAILED_MESSAGE = '匯出失敗，請稍後再試'
const NOT_FOUND_MESSAGE = '找不到這場活動'

function textResponse(message: string, status: number): Response {
  return new Response(message, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
): Promise<Response> {
  if (!EVENTS_ENABLED) return textResponse(NOT_FOUND_MESSAGE, 404)

  const session = await getSession()
  if (!session) return textResponse('請先登入', 401)
  if (
    (session.role !== 'tenant_owner' && session.role !== 'tenant_staff') ||
    !session.tenantId ||
    !session.memberId
  ) {
    return textResponse('沒有權限匯出這份名單', 403)
  }

  const { eventId } = await params
  if (!z.string().uuid().safeParse(eventId).success) return textResponse(NOT_FOUND_MESSAGE, 404)
  const filter = parseRosterFilter(new URL(request.url).searchParams.get('filter') ?? undefined)

  const now = new Date()
  const supabase = await createSupabaseServerClient()
  const result = await loadRoster(supabase, session.tenantId, eventId, now)
  if (result.kind === 'not_found') return textResponse(NOT_FOUND_MESSAGE, 404)
  if (result.kind === 'error') return textResponse(EXPORT_FAILED_MESSAGE, 500)

  const { event, questions, signups } = result.data
  // 報名資料滿 90 天已刪除：沒有名單可以匯出（規格 §15.1「滿 90 天刪除後」匯出＝藏）
  if (event.signups_purged_at) return textResponse('報名資料已刪除，沒有名單可以匯出', 410)

  let csv: string
  try {
    csv = buildRosterCsv(filterSignups(signups, filter), questions)
  } catch (err) {
    console.error('[events-roster] 產生匯出檔失敗', event.id, safeErrorForLog(err))
    return textResponse(EXPORT_FAILED_MESSAGE, 500)
  }

  return new Response(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': rosterContentDisposition(rosterFileName(event.title, now), now),
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
