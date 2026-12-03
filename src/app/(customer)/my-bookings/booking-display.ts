// 學員端「我的預約」卡片與預約明細頁共用的顯示文字（純函式，不碰資料庫）。日期格式見 @/lib/taipei-time
import { CANCEL_CATEGORY_LABEL, classDispositionText } from '@/lib/booking-terms'

/** 學員能不能自己改期或取消：待確認／已確認且尚未開課（畫面判斷；資料庫函式才是最終把關） */
export function canCustomerChangeBooking(
  status: string,
  startAt: string | null | undefined,
  now: Date,
): boolean {
  return (
    (status === 'pending' || status === 'confirmed') &&
    !!startAt &&
    new Date(startAt).getTime() > now.getTime()
  )
}

export type CancelInfo = {
  category: string | null
  reason: string | null
  actorRole: string | null
  disposition: string | null
}

function isKnownCategory(category: string | null): category is keyof typeof CANCEL_CATEGORY_LABEL {
  return !!category && Object.hasOwn(CANCEL_CATEGORY_LABEL, category)
}

/** 是否為改版前取消、沒有詳細紀錄的預約 */
export function isLegacyCancel(category: string | null): boolean {
  return !isKnownCategory(category) || category === 'legacy'
}

const isCoach = (role: string | null) => role === 'owner' || role === 'staff'

/**
 * 已取消卡片的灰底說明：「取消類別・誰決定的」（示意圖 M1：「請假・教練同意」）。原因不放卡片，完整原因在明細頁看。
 * 類別名稱本身已說明是誰決定的（您取消、教練取消、教練拒絕），只寫類別。改版前的取消沒有紀錄，回傳 null。
 * cancelEvents：這筆預約的取消歷程（看得出是不是關閉時段）；沒有或讀取失敗時只寫「教練取消」。
 */
export function cancelSummaryLine(
  c: CancelInfo,
  cancelEvents?: readonly { event: string; detail: Record<string, unknown> | null }[] | 'error',
): string | null {
  if (!isKnownCategory(c.category) || c.category === 'legacy') return null
  switch (c.category) {
    case 'customer':
      return '您取消'
    case 'rescheduled':
      return c.actorRole === 'customer'
        ? '您改期'
        : isCoach(c.actorRole)
          ? '教練改期'
          : CANCEL_CATEGORY_LABEL.rescheduled
    case 'leave':
      return isCoach(c.actorRole)
        ? `${CANCEL_CATEGORY_LABEL.leave}・教練同意`
        : CANCEL_CATEGORY_LABEL.leave
    case 'coach_cancelled': {
      const slotClosed =
        Array.isArray(cancelEvents) &&
        cancelEvents.some((e) => e.event === 'booking.cancelled' && e.detail?.via === 'slot_closed')
      return slotClosed
        ? `${CANCEL_CATEGORY_LABEL.coach_cancelled}・關閉時段`
        : CANCEL_CATEGORY_LABEL.coach_cancelled
    }
    case 'late_cancel':
      return '臨時取消・教練登記'
    case 'under_min':
      return `${CANCEL_CATEGORY_LABEL.under_min}・系統自動取消`
    case 'confirm_expired':
      return `${CANCEL_CATEGORY_LABEL.confirm_expired}・系統自動取消`
    default:
      return CANCEL_CATEGORY_LABEL[c.category]
  }
}

/** 已取消卡片的堂數結果：已退回 1 堂／不退回／已改期；改版前的取消只寫「已取消」 */
export function cancelOutcomeText(c: Pick<CancelInfo, 'category' | 'disposition'>): string {
  if (isLegacyCancel(c.category)) return '已取消'
  if (c.category === 'rescheduled' || c.disposition === 'transferred') return '已改期'
  if (c.disposition === 'refunded' || c.disposition === 'forfeited')
    return classDispositionText(c.disposition)
  return '已取消'
}

type ListResult<T> = { data: T[] | null; error: unknown }
type CountResult = { count: number | null; error: unknown }

/** 「我的預約」頁的查詢結果整理成畫面狀態：任一查詢失敗就整頁改顯示讀取失敗，不以空清單或 0 冒充（B6.9） */
export type MyBookingsView<T> =
  | {
      ok: true
      bookings: T[]
      pendingCount: number
      completedCount: number
      cancelledCount: number
    }
  | { ok: false; failures: { query: string; error: unknown }[] }

export function resolveMyBookingsView<T>(res: {
  bookings: ListResult<T>
  pending: CountResult
  completed: CountResult
  cancelled: CountResult
}): MyBookingsView<T> {
  const failures: { query: string; error: unknown }[] = []
  const bookings = res.bookings.error ? null : res.bookings.data
  if (!bookings) failures.push({ query: 'bookings', error: res.bookings.error })
  const count = (key: 'pending' | 'completed' | 'cancelled'): number | null => {
    const r = res[key]
    if (r.error || r.count === null) {
      failures.push({ query: `${key} count`, error: r.error })
      return null
    }
    return r.count
  }
  const pendingCount = count('pending')
  const completedCount = count('completed')
  const cancelledCount = count('cancelled')
  if (!bookings || pendingCount === null || completedCount === null || cancelledCount === null)
    return { ok: false, failures }
  return { ok: true, bookings, pendingCount, completedCount, cancelledCount }
}
