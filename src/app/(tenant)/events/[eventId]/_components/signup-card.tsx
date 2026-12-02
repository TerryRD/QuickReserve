// 卡片檢視的一筆報名（示意圖 E8、E8a、E8c）。伺服器端元件；動作鈕是瀏覽器端的 SignupActions。
import { Phone } from 'lucide-react'
import { REFUND_STATE_LABEL_TENANT, type SignupStatus } from '@/lib/events/event-terms'
import { formatTwMobile } from '@/lib/events/phone'
import { formatTaipeiMonthDayTime } from '@/lib/taipei-time'
import { formatNtd, type RosterSignup, type SignupActionSet } from './roster-model'
import { SignupActions, type ActionEvent } from './signup-actions'

// 狀態標籤的顏色沿用預約管理（待處理琥珀、完成綠、已取消與不佔名額的灰）
const STATUS_TONE: Record<SignupStatus, string> = {
  transfer_reported: 'bg-amber-100 text-amber-800',
  awaiting_transfer: 'bg-amber-100 text-amber-800',
  registered: 'bg-emerald-100 text-emerald-800',
  paid: 'bg-emerald-100 text-emerald-800',
  waitlisted: 'bg-sky-100 text-sky-800',
  expired: 'bg-slate-100 text-slate-500',
  cancelled: 'bg-slate-100 text-slate-500',
}

const REFUND_TONE = {
  pending: 'bg-amber-100 text-amber-800',
  refunded: 'bg-emerald-100 text-emerald-800',
  not_refunded: 'bg-slate-100 text-slate-600',
} as const

function byWho(name: string | null): string {
  return name ? `${name} ` : ''
}

/** 「由候補轉入（王教練 12/18 10:30）」；查不到是誰轉的就只寫時間 */
function promotedText(promotedAt: string, byName: string | null): string {
  return `由候補轉入（${byWho(byName)}${formatTaipeiMonthDayTime(promotedAt)}）`
}

/** 卡片上的一行說明（末 5 碼、保留期限、誰按了已收款、取消原因…） */
export function detailLine(s: RosterSignup): string | null {
  const parts: string[] = []
  switch (s.effectiveStatus) {
    case 'transfer_reported':
      parts.push(`末 5 碼 ${s.transferLast5 ?? ''}`, `應收 ${formatNtd(s.amount)}`)
      if (s.transferReportedAt) parts.push(`${formatTaipeiMonthDayTime(s.transferReportedAt)} 填`)
      break
    case 'awaiting_transfer':
      if (s.holdExpiresAt) parts.push(`保留到 ${formatTaipeiMonthDayTime(s.holdExpiresAt)}`)
      parts.push(`應收 ${formatNtd(s.amount)}`)
      if (s.promotedAt) parts.push(promotedText(s.promotedAt, s.promotedByName))
      break
    case 'registered':
      if (s.paymentMethod === 'onsite') parts.push(`應收 ${formatNtd(s.amount)}`)
      if (s.promotedAt) parts.push(promotedText(s.promotedAt, s.promotedByName))
      break
    case 'paid':
      if (s.transferLast5) parts.push(`末 5 碼 ${s.transferLast5}`)
      parts.push(formatNtd(s.amount))
      if (s.paidAt) {
        parts.push(`${byWho(s.paidByName)}${formatTaipeiMonthDayTime(s.paidAt)} 按已收款`)
      }
      break
    case 'expired':
      return s.holdExpiresAt
        ? `保留到 ${formatTaipeiMonthDayTime(s.holdExpiresAt)}，沒有填末 5 碼`
        : '保留期限已過，沒有填末 5 碼'
    case 'waitlisted':
      return null
    case 'cancelled': {
      if (s.refundState) {
        parts.push(`${s.paidAt ? '已收' : '應收'} ${formatNtd(s.amount)}`)
      }
      if (s.cancelledBy === 'self') {
        parts.push(s.refundState ? '報名者自己取消' : '報名者自己取消（還沒付款，沒有退款紀錄）')
      } else {
        if (s.cancelReason) parts.push(`原因：${s.cancelReason}`)
        const when = s.cancelledAt ? `${formatTaipeiMonthDayTime(s.cancelledAt)} ` : ''
        parts.push(
          s.cancelledBy === 'event'
            ? `${when}活動取消`
            : `${s.cancelledByName ?? '教練'} ${when}取消`,
        )
      }
      if (s.refundMarkedAt && (s.refundState === 'refunded' || s.refundState === 'not_refunded')) {
        parts.push(
          `${byWho(s.refundMarkedByName)}${formatTaipeiMonthDayTime(s.refundMarkedAt)} 登記`,
        )
      }
      break
    }
  }
  return parts.length > 0 ? parts.join('・') : null
}

export function SignupCard({
  signup,
  statusText,
  answersSummary,
  actions,
  event,
  positionLabel,
}: {
  signup: RosterSignup
  statusText: string
  /** 回答摘要（「題目：回答」用「／」隔開）；沒有回答是空字串 */
  answersSummary: string
  actions: SignupActionSet
  event: ActionEvent
  /** 候補區的「第 N 順位」 */
  positionLabel?: string
}) {
  const detail = detailLine(signup)
  const hasActions = actions.primary.length > 0 || actions.more.length > 0
  return (
    <div
      data-testid="signup-card"
      data-signup-code={signup.code}
      className="rounded-2xl border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {positionLabel && (
              <span className="text-xs font-medium text-muted-foreground">{positionLabel}</span>
            )}
            <span className="font-mono text-sm font-semibold">{signup.code}</span>
            <span className="font-cjk text-base font-semibold">{signup.name}</span>
            <span className="text-sm text-muted-foreground">・{signup.headcount} 人</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_TONE[signup.effectiveStatus]}`}
            >
              {statusText}
            </span>
            {signup.refundState && (
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${REFUND_TONE[signup.refundState]}`}
              >
                {REFUND_STATE_LABEL_TENANT[signup.refundState]}
              </span>
            )}
          </div>
          <a
            href={`tel:${signup.phone}`}
            className="inline-flex items-center gap-1 font-mono text-sm text-muted-foreground hover:text-foreground"
          >
            <Phone className="size-3.5" />
            {formatTwMobile(signup.phone)}
          </a>
          {detail && <p className="font-cjk text-sm text-muted-foreground">{detail}</p>}
          {answersSummary && (
            <p className="font-cjk line-clamp-2 break-words text-xs text-muted-foreground">
              {answersSummary}
            </p>
          )}
        </div>
        {hasActions && (
          <div className="shrink-0">
            <SignupActions
              signup={{
                id: signup.id,
                code: signup.code,
                name: signup.name,
                headcount: signup.headcount,
                amount: signup.amount,
                status: signup.status,
                paymentMethod: signup.paymentMethod,
                paidAt: signup.paidAt,
              }}
              event={event}
              actions={actions}
            />
          </div>
        )}
      </div>
    </div>
  )
}
