'use client'

// 建立、改活動時間或教練、開放報名、重新開放時，撞到已經有人預約的時段（示意圖 E9 下半）。
// 只提醒、不擋。表單與名單頁共用這個元件。
import { Button } from '@/components/ui/button'
import { formatTaipeiTime, taipeiParts } from '@/lib/taipei-time'
import type { BookingConflict } from './event-form-logic'

export type ConflictCheckState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'found'; conflicts: BookingConflict[] }
  /** 查詢失敗：不可當成沒有撞到 */
  | { kind: 'error' }

export type BookingConflictsNoticeProps = {
  state: Exclude<ConflictCheckState, { kind: 'idle' } | { kind: 'checking' }>
  /** 帶活動的教練的名字，例：「王教練、陳教練」；沒有名字可顯示時給空字串（括號裡只留時間） */
  hostNames: string
  /** 活動時間，例：「12/20（日）10:00–12:00」 */
  rangeText: string
  pending: boolean
  onChangeTime: () => void
  onProceed: () => void
  /** 照樣繼續的按鈕文字；沒給就是「知道了，照樣儲存」 */
  proceedLabel?: string
}

const DEFAULT_PROCEED_LABEL = '知道了，照樣儲存'

function shortRange(startAt: string, endAt: string): string {
  const p = taipeiParts(startAt)
  return `${p.month}/${p.day} ${formatTaipeiTime(startAt)}–${formatTaipeiTime(endAt)}`
}

export default function BookingConflictsNotice({
  state,
  hostNames,
  rangeText,
  pending,
  onChangeTime,
  onProceed,
  proceedLabel = DEFAULT_PROCEED_LABEL,
}: BookingConflictsNoticeProps) {
  const where = [hostNames, rangeText].filter(Boolean).join('，')
  return (
    <div
      role="alert"
      className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"
      data-testid="booking-conflicts"
    >
      {state.kind === 'error' ? (
        <p>
          <b>目前無法確認有沒有撞到既有預約</b>，請稍後再試。
        </p>
      ) : (
        <>
          <p>
            <b>這段時間已經有 {state.conflicts.length} 筆預約</b>
            {where && `（${where}）`}
          </p>
          <ul className="mt-2 list-disc space-y-0.5 pl-5">
            {state.conflicts.map((c) => (
              <li key={c.bookingId}>
                {[
                  shortRange(c.startAt, c.endAt),
                  c.serviceName ?? '服務',
                  c.customerName ?? '學員',
                ].join('　')}
              </li>
            ))}
          </ul>
          <p className="mt-2">
            這些預約照常有效，系統不會自動取消。你可以改活動時間，或自己去處理這些預約。
          </p>
        </>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={onChangeTime} disabled={pending}>
          改活動時間
        </Button>
        <Button type="button" onClick={onProceed} disabled={pending}>
          {proceedLabel}
        </Button>
      </div>
    </div>
  )
}
