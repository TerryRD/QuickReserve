// 明細頁：leave_requests 的資料列 → 請假申請區塊（LeaveRequestPanel）要的形狀（純函式）。
import type { LeaveRequestView } from '@/components/bookings/leave-request-panel'

export type LeaveRequestRow = {
  id: string
  status: string
  reason: string
  requested_slot_id: string | null
  handled_at: string | null
  handle_note: string | null
  handled_by_system: boolean
  created_at: string
  requested_slot: { id: string; start_at: string; end_at: string } | null
}

/** 歷程 leave_request.voided（subject_id＝申請 id，detail.cause＝失效原因） */
export type VoidedEvent = { subjectId: string; detail: Record<string, unknown> | null }

const STATUSES: ReadonlyArray<LeaveRequestView['status']> = [
  'pending',
  'approved_reschedule',
  'approved_refund',
  'rejected',
  'withdrawn',
  'void',
]
const VOID_CAUSES: ReadonlyArray<NonNullable<LeaveRequestView['voidCause']>> = [
  'booking_cancelled',
  'booking_rescheduled',
  'checked_in',
]

function isStatus(value: string): value is LeaveRequestView['status'] {
  return (STATUSES as readonly string[]).includes(value)
}

/**
 * 歷程的「送出請假申請」只記想改去的時段 id；用請假申請查到的時段時間補進 detail.requested_start_at，
 * 歷程就會寫「送出請假申請（想改到 12/6 14:00）」（示意圖 M2）。查不到時段（沒附、或讀不到）時原樣不動。
 */
export function withRequestedStartTimes<
  T extends { event: string; detail: Record<string, unknown> },
>(entries: readonly T[], rows: readonly LeaveRequestRow[]): T[] {
  const startById = new Map<string, string>()
  for (const r of rows)
    if (r.requested_slot) startById.set(r.requested_slot.id, r.requested_slot.start_at)
  return entries.map((e) => {
    if (e.event !== 'leave_request.submitted') return e
    const slotId = e.detail.requested_slot_id
    const startAt = typeof slotId === 'string' ? startById.get(slotId) : undefined
    return startAt ? { ...e, detail: { ...e.detail, requested_start_at: startAt } } : e
  })
}

/**
 * 依送出時間新到舊排列。不認得的狀態不顯示（記錄供排查），不把狀態代碼露出來。
 * newBookingHref：同意改期後新預約的明細頁（這筆預約被改期出去的那一筆）；沒有時為 null。
 */
export function toLeaveRequestViews(
  rows: readonly LeaveRequestRow[],
  voided: readonly VoidedEvent[],
  newBookingHref: string | null,
): LeaveRequestView[] {
  const views: LeaveRequestView[] = []
  for (const r of rows) {
    if (!isStatus(r.status)) {
      console.error('[my-bookings] 無法辨識的請假申請狀態', r.id, r.status)
      continue
    }
    const cause = voided.find((v) => v.subjectId === r.id)?.detail?.cause
    const voidCause =
      typeof cause === 'string' && (VOID_CAUSES as readonly string[]).includes(cause)
        ? (cause as LeaveRequestView['voidCause'])
        : null
    views.push({
      id: r.id,
      status: r.status,
      reason: r.reason,
      // TODO(3b→司令)：想改去的時段後來額滿或關閉時，學員讀不到那個時段（時段的讀取規則），
      // 這裡只能傳 null，區塊會寫成「沒有指定」。要正確顯示需要資料庫多給一支查詢或放寬讀取規則。
      requestedSlot: r.requested_slot
        ? {
            id: r.requested_slot.id,
            startAt: r.requested_slot.start_at,
            endAt: r.requested_slot.end_at,
          }
        : null,
      handledAt: r.handled_at,
      handleNote: r.handle_note,
      handledBySystem: r.handled_by_system,
      createdAt: r.created_at,
      voidCause,
      newBookingHref: r.status === 'approved_reschedule' ? newBookingHref : null,
    })
  }
  return views.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
}
