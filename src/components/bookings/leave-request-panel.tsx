import type { JSX, ReactNode } from 'react'
import Link from 'next/link'
import { Badge } from '@/components/ui/badge'
import type { Viewer } from '@/lib/booking-terms'
import { leaveStatusForViewer } from '@/lib/leave-request'
import {
  formatTaipeiDateTime,
  formatTaipeiShortMonthDayTime,
  formatTaipeiSlotRange,
} from '@/lib/taipei-time'

export type LeaveRequestView = {
  id: string
  status: 'pending' | 'approved_reschedule' | 'approved_refund' | 'rejected' | 'withdrawn' | 'void'
  reason: string
  /** note：時段的補充說明（教練端頁面算好傳入，例「王教練的時段（還有名額）」），接在時間後面 */
  requestedSlot: { id: string; startAt: string; endAt: string; note?: string | null } | null
  handledAt: string | null
  handleNote: string | null
  handledBySystem: boolean
  createdAt: string
  /** 已失效時的具體原因（歷程 leave_request.voided 的 detail.cause）；沒有或不認得時用共用判斷的說法 */
  voidCause?: 'booking_cancelled' | 'booking_rescheduled' | 'checked_in' | null
  /** 同意改期後新預約的明細頁路徑；有值時「已改期到…」做成連結 */
  newBookingHref?: string | null
  /** 處理人名稱（由頁面決定稱呼）；只有教練端會顯示 */
  handledByLabel?: string | null
}

export type LeaveRequestPanelProps = {
  viewer: Viewer
  /** 這筆預約的請假申請，新到舊 */
  requests: LeaveRequestView[]
  /** 學員：撤回；教練：處理按鈕。只跟「審核中」的那一筆一起顯示 */
  actions?: ReactNode
}

type BadgeVariant = 'yellow' | 'black' | 'mutedOutline'

const STATUS_VARIANT: Record<LeaveRequestView['status'], BadgeVariant> = {
  pending: 'yellow',
  approved_reschedule: 'black',
  approved_refund: 'black',
  rejected: 'mutedOutline',
  withdrawn: 'mutedOutline',
  void: 'mutedOutline',
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  )
}

/** 想改去的時段；有補充說明時用「 · 」接在時間後面（M8 ①） */
function slotText(slot: NonNullable<LeaveRequestView['requestedSlot']>): string {
  const range = formatTaipeiSlotRange(slot.startAt, slot.endAt)
  const note = slot.note?.trim()
  return note ? `${range} · ${note}` : range
}

/** 失效的具體原因（歷程 leave_request.voided 的 detail.cause）。學員端與教練端說法相同，不提是哪一位成員 */
const VOID_CAUSE_TEXT: Record<NonNullable<LeaveRequestView['voidCause']>, string> = {
  booking_cancelled: '這筆預約已取消',
  booking_rescheduled: '這筆預約已改期',
  checked_in: '這堂課已簽到',
}

function voidCauseText(cause: LeaveRequestView['voidCause']): string | null {
  if (!cause || !Object.hasOwn(VOID_CAUSE_TEXT, cause)) return null
  return VOID_CAUSE_TEXT[cause]
}

/** 「結果」列：沒有要說明的結果時回 null（審核中） */
function resultContent(
  request: LeaveRequestView,
  viewer: Viewer,
  detail: string | null,
  autoRejected: boolean,
): ReactNode {
  switch (request.status) {
    case 'approved_reschedule': {
      const moved = request.requestedSlot
        ? `已改期到 ${formatTaipeiDateTime(request.requestedSlot.startAt, { withYear: true })}`
        : '已改期'
      const href = request.newBookingHref?.trim()
      return (
        <>
          {href ? (
            <Link
              href={href}
              className="underline underline-offset-[3px] hover:text-muted-foreground"
            >
              {moved}
            </Link>
          ) : (
            moved
          )}
          ，這堂的堂數轉到新的預約
        </>
      )
    }
    case 'approved_refund':
      return '這堂課已取消，退回 1 堂'
    case 'rejected':
      // 教練端的系統說明已放在狀態標籤旁（M8），結果只寫照常上課
      return autoRejected && detail && viewer === 'customer'
        ? `${detail}。這堂課照常上課`
        : '這堂課照常上課'
    case 'withdrawn': {
      const who = viewer === 'customer' ? '你' : '學員'
      return request.handledAt
        ? `${who}在 ${formatTaipeiShortMonthDayTime(request.handledAt)} 撤回了這次申請`
        : `${who}撤回了這次申請`
    }
    case 'void': {
      const cause = voidCauseText(request.voidCause)
      return cause ? `這堂課後來有別的變動（${cause}），這次申請不用處理了` : detail
    }
    default:
      return null
  }
}

function LeaveRequestItem({
  request,
  viewer,
  actions,
}: {
  request: LeaveRequestView
  viewer: Viewer
  actions?: ReactNode
}) {
  const display = leaveStatusForViewer(request, viewer)
  const result = resultContent(request, viewer, display.detail, display.autoRejected)
  const note = request.handleNote?.trim()
  // 撤回的時間已寫在「結果」裡，不再另列處理時間
  const showHandledAt = request.handledAt !== null && request.status !== 'withdrawn'
  // 處理人只給教練端看（M8）；學員端一律不顯示
  const handledBy = viewer === 'tenant' ? request.handledByLabel?.trim() : undefined
  const tenantAutoNote = viewer === 'tenant' && display.autoRejected ? display.detail : null

  return (
    <li className="font-cjk flex flex-col gap-1.5 rounded-xl border border-border bg-card px-3.5 py-3 text-[13px]">
      <div className="flex items-center justify-between gap-2 font-bold">
        <span>請假申請</span>
        <span className="flex flex-wrap items-center justify-end gap-1.5">
          <Badge variant={STATUS_VARIANT[request.status]}>{display.label}</Badge>
          {tenantAutoNote && (
            <span className="text-xs font-normal text-muted-foreground">（{tenantAutoNote}）</span>
          )}
        </span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <Row label={viewer === 'customer' ? '原因' : '學員原因'}>{request.reason}</Row>
        <Row label="想改去">
          {request.requestedSlot
            ? slotText(request.requestedSlot)
            : viewer === 'customer'
              ? '沒有指定'
              : '學員沒有指定'}
        </Row>
        <Row label="送出時間">{formatTaipeiShortMonthDayTime(request.createdAt)}</Row>
        {result && <Row label="結果">{result}</Row>}
        {note && <Row label={viewer === 'customer' ? '教練的說明' : '處理說明'}>{note}</Row>}
        {showHandledAt && request.handledAt && (
          <Row label={handledBy ? '處理人' : '處理時間'}>
            {handledBy ? `${handledBy} · ` : ''}
            {formatTaipeiShortMonthDayTime(request.handledAt)}
            {request.handledBySystem ? '（系統）' : ''}
          </Row>
        )}
      </dl>
      {/* 教練端的提示由明細頁放在 actions 區，這裡不重複 */}
      {display.isPending && viewer === 'customer' && (
        <p className="text-xs text-muted-foreground">教練在開課前沒處理，就視為不同意。</p>
      )}
      {viewer === 'customer' && request.status === 'rejected' && !display.autoRejected && (
        <p className="text-xs text-muted-foreground">
          這筆預約不能再送請假申請。有問題請直接聯絡教練。
        </p>
      )}
      {display.isPending && actions && <div className="flex flex-wrap gap-2 pt-1">{actions}</div>}
    </li>
  )
}

/**
 * 請假申請區塊（學員端與教練端明細頁共用，示意圖 M2 ③、M8）。
 * requests 依新到舊傳入，照傳入順序顯示；沒有申請時不顯示。
 * 學員端只寫「教練」，不出現 Owner／助教。
 */
export function LeaveRequestPanel({
  viewer,
  requests,
  actions,
}: LeaveRequestPanelProps): JSX.Element | null {
  if (requests.length === 0) return null

  return (
    <ul className="flex flex-col gap-2.5">
      {requests.map((request) => (
        <LeaveRequestItem key={request.id} request={request} viewer={viewer} actions={actions} />
      ))}
    </ul>
  )
}
