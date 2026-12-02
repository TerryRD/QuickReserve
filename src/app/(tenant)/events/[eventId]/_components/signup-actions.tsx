'use client'

// 一筆報名的動作鈕（示意圖 E8、E8a、E8c）。哪些鈕要出現由 roster-model 的 signupActions 決定，這裡只負責按下去之後的事。
// - 失敗：畫面保留原狀（對話框不關、已填的原因還在），顯示資料庫回來的白話訊息。
// - 轉成正式報名、恢復報名、已收款（逾期的那筆）：資料庫回「會超過名額上限」時跳確認，確認後帶 force 再送一次。
import { useState, type ReactNode } from 'react'
import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import { MoreHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { REFUND_STATE_LABEL_TENANT } from '@/lib/events/event-terms'
import { estimateHoldDeadline } from '@/lib/events/event-status'
import { formatTaipeiDateTime } from '@/lib/taipei-time'
import { cancelSignupAction, setSignupPaidAction, signupTenantAction } from '../roster-actions'
import {
  SIGNUP_ACTION_LABEL,
  formatNtd,
  refundWindowHint,
  willNeedRefund,
  type RosterSignup,
  type SignupAction,
  type SignupActionSet,
} from './roster-model'
import { ReasonField, isReasonValid } from './reason-field'

const GENERIC_FAILURE = '操作失敗，請稍後再試'

export type ActionSignup = Pick<
  RosterSignup,
  'id' | 'code' | 'name' | 'headcount' | 'amount' | 'status' | 'paymentMethod' | 'paidAt'
>

export type ActionEvent = {
  id: string
  startAt: string
  noRefundDays: number
  holdHours: number
  capacity: number
  seatsTaken: number
}

type ActionResult =
  | {
      data?: unknown
      serverError?: { code?: string; message?: string } | undefined
      validationErrors?: unknown
    }
  | undefined

/** 動作的結果：成功、要確認超過名額、或失敗訊息 */
function outcome(res: ActionResult): 'ok' | 'over_capacity' | { error: string } {
  if (res?.data) return 'ok'
  if (res?.serverError?.code === 'OVER_CAPACITY') return 'over_capacity'
  if (res?.serverError?.message) return { error: res.serverError.message }
  if (res?.validationErrors) return { error: '輸入的內容不正確，請重新確認' }
  return { error: GENERIC_FAILURE }
}

const SUCCESS_MESSAGE: Record<SignupAction, string> = {
  mark_paid: '已登記收款',
  unmark_paid: '已取消收款紀錄',
  request_refill: '已請他重填，保留期限已重新計算',
  promote: '已轉成正式報名',
  restore: '已恢復報名',
  cancel: '已取消報名',
  refund_refunded: `已登記為${REFUND_STATE_LABEL_TENANT.refunded}`,
  refund_not_refunded: `已登記為${REFUND_STATE_LABEL_TENANT.not_refunded}`,
  refund_pending: `已改回${REFUND_STATE_LABEL_TENANT.pending}`,
}

/** 會超過名額上限時要先問的動作 */
type OverCapacityAction = 'promote' | 'restore' | 'mark_paid'

function isOverCapacityAction(action: SignupAction): action is OverCapacityAction {
  return action === 'promote' || action === 'restore' || action === 'mark_paid'
}

const OVER_CAPACITY_VERB: Record<OverCapacityAction, string> = {
  promote: '轉成正式報名',
  restore: '恢復報名',
  mark_paid: '登記已收款',
}

type DialogState =
  | { kind: 'promote' }
  | { kind: 'over'; action: OverCapacityAction }
  | { kind: 'refill' }
  | { kind: 'unmark' }
  | { kind: 'cancel' }

export function SignupActions({
  signup,
  event,
  actions,
}: {
  signup: ActionSignup
  event: ActionEvent
  actions: SignupActionSet
}) {
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [moreOpen, setMoreOpen] = useState(false)

  const paid = useAction(setSignupPaidAction)
  const tenant = useAction(signupTenantAction)
  const cancel = useAction(cancelSignupAction)
  const busy = paid.isPending || tenant.isPending || cancel.isPending

  const base = { eventId: event.id, signupId: signup.id }

  function openDialog(next: DialogState) {
    setDialogError(null)
    setDialog(next)
  }

  function closeDialog() {
    setDialog(null)
    setDialogError(null)
    setReason('')
  }

  /** 執行一個動作：成功就關掉對話框；超過名額改問一次；失敗保留原狀並顯示訊息 */
  async function run(action: SignupAction, force = false): Promise<void> {
    let res: ActionResult
    switch (action) {
      case 'mark_paid':
      case 'unmark_paid':
        res = await paid.executeAsync({ ...base, paid: action === 'mark_paid', force })
        break
      case 'cancel':
        res = await cancel.executeAsync({ ...base, reason })
        break
      default:
        res = await tenant.executeAsync({ ...base, action, force })
    }
    const result = outcome(res)
    if (result === 'ok') {
      toast.success(SUCCESS_MESSAGE[action])
      closeDialog()
      return
    }
    if (result === 'over_capacity' && isOverCapacityAction(action) && !force) {
      openDialog({ kind: 'over', action })
      return
    }
    const message = result === 'over_capacity' ? GENERIC_FAILURE : result.error
    // 對話框開著就在對話框裡顯示，同時跳提示；畫面保留原狀
    if (dialog) setDialogError(message)
    toast.error(message)
  }

  function press(action: SignupAction) {
    setMoreOpen(false)
    switch (action) {
      case 'promote':
        openDialog({ kind: 'promote' })
        return
      case 'request_refill':
        openDialog({ kind: 'refill' })
        return
      case 'unmark_paid':
        openDialog({ kind: 'unmark' })
        return
      case 'cancel':
        setReason('')
        openDialog({ kind: 'cancel' })
        return
      default:
        void run(action)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {actions.primary.map((a) => (
        <Button
          key={a}
          size="sm"
          variant={a === 'refund_not_refunded' ? 'outline' : 'default'}
          disabled={busy}
          onClick={() => press(a)}
        >
          {SIGNUP_ACTION_LABEL[a]}
        </Button>
      ))}
      {actions.more.length > 0 && (
        <Popover open={moreOpen} onOpenChange={setMoreOpen}>
          <PopoverTrigger
            render={
              <Button size="sm" variant="ghost" disabled={busy} aria-label="更多動作">
                <MoreHorizontal />
                更多
              </Button>
            }
          />
          <PopoverContent align="end" className="w-52 gap-1 p-1.5">
            {actions.more.map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => press(a)}
                className={`font-cjk rounded-lg px-3 py-2 text-left text-sm hover:bg-muted ${
                  a === 'cancel' ? 'text-destructive' : ''
                }`}
              >
                {SIGNUP_ACTION_LABEL[a]}
              </button>
            ))}
          </PopoverContent>
        </Popover>
      )}

      <AlertDialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open && !busy) closeDialog()
        }}
      >
        <AlertDialogContent>
          {dialog && (
            <DialogBody
              dialog={dialog}
              signup={signup}
              event={event}
              reason={reason}
              onReasonChange={setReason}
              busy={busy}
              error={dialogError}
              onConfirm={(action, force) => void run(action, force)}
            />
          )}
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function DialogBody({
  dialog,
  signup,
  event,
  reason,
  onReasonChange,
  busy,
  error,
  onConfirm,
}: {
  dialog: DialogState
  signup: ActionSignup
  event: ActionEvent
  reason: string
  onReasonChange: (v: string) => void
  busy: boolean
  error: string | null
  onConfirm: (action: SignupAction, force?: boolean) => void
}) {
  const who = `${signup.code} ${signup.name}（${signup.headcount} 人）`
  let title: string
  let body: ReactNode
  let confirmLabel: string
  let confirm: () => void
  let confirmDisabled = false
  let destructive = false

  switch (dialog.kind) {
    case 'promote': {
      title = `把 ${who}轉成正式報名？`
      if (signup.paymentMethod === 'transfer') {
        const until = estimateHoldDeadline(event.startAt, event.holdHours, new Date())
        body = (
          <>
            <p>
              會替他保留名額到 <b>{formatTaipeiDateTime(until)}</b>，請提醒他打開報名連結付款。
            </p>
            <p>
              他打開原本的報名連結，就會看到收款帳號與保留期限。系統不會通知他，請電話中直接告訴他。
            </p>
          </>
        )
      } else {
        body = (
          <>
            <p>轉過去就是「已報名」。</p>
            {signup.paymentMethod === 'onsite' && (
              <p>請告訴他當天要準備 {formatNtd(signup.amount)}。</p>
            )}
            <p>系統不會通知他，請電話中直接告訴他。</p>
          </>
        )
      }
      confirmLabel = '轉成正式報名'
      confirm = () => onConfirm('promote')
      break
    }
    case 'over': {
      const after = event.seatsTaken + signup.headcount
      const left = Math.max(0, event.capacity - event.seatsTaken)
      const verb = OVER_CAPACITY_VERB[dialog.action]
      title = `把 ${who}${verb}？`
      body = (
        <p>
          <b className="text-destructive">會超過名額上限。</b>目前只空出 {left} 個名額，這筆有{' '}
          {signup.headcount} 人，{verb}會變成 {after} / {event.capacity}。
        </p>
      )
      confirmLabel = `仍要${verb}`
      confirm = () => onConfirm(dialog.action, true)
      break
    }
    case 'refill':
      title = `請 ${signup.code} ${signup.name} 重填末 5 碼？`
      body = (
        <p>
          這筆會回到「待付款」，末 5 碼清空，保留期限從現在重新算。系統不會通知他，請直接告訴他。
        </p>
      )
      confirmLabel = '請他重填'
      confirm = () => onConfirm('request_refill')
      break
    case 'unmark':
      title = `取消 ${signup.code} ${signup.name} 的收款紀錄？`
      body = (
        <p>按錯時用。這筆會回到按「已收款」之前的狀態；原本是待付款的，保留期限從現在重新算。</p>
      )
      confirmLabel = '取消收款紀錄'
      confirm = () => onConfirm('unmark_paid')
      break
    case 'cancel': {
      title = `取消 ${who}的報名？`
      const hint = refundWindowHint(
        signup,
        { start_at: event.startAt, no_refund_days: event.noRefundDays },
        new Date(),
      )
      const refund = willNeedRefund(signup)
      body = (
        <>
          {refund && (
            <p>
              {signup.status === 'paid'
                ? `這筆已收款 ${formatNtd(signup.amount)}。`
                : `這筆已填末 5 碼（可能已經轉帳），應收 ${formatNtd(signup.amount)}。`}
            </p>
          )}
          {hint && <p className="rounded-lg bg-muted px-3 py-2 text-foreground">{hint}</p>}
          <ReasonField
            value={reason}
            onChange={onReasonChange}
            disabled={busy}
            label="取消原因＊"
            placeholder="例如：本人來電說不能參加"
            note={
              <>
                <b>報名者看得到這段原因</b>（在他的報名結果頁）。
              </>
            }
          />
          {refund && (
            <p>
              取消後這筆會列為「{REFUND_STATE_LABEL_TENANT.pending}」。你實際處理完，再按「
              {REFUND_STATE_LABEL_TENANT.refunded}」或「{REFUND_STATE_LABEL_TENANT.not_refunded}
              」登記。
            </p>
          )}
        </>
      )
      confirmLabel = '取消報名'
      confirm = () => onConfirm('cancel')
      confirmDisabled = !isReasonValid(reason)
      destructive = true
      break
    }
  }

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>{title}</AlertDialogTitle>
      </AlertDialogHeader>
      <AlertDialogDescription render={<div />} className="font-cjk flex flex-col gap-3 text-left">
        {body}
      </AlertDialogDescription>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={busy}>返回</AlertDialogCancel>
        <Button
          disabled={busy || confirmDisabled}
          onClick={confirm}
          className={
            destructive ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90' : ''
          }
        >
          {busy ? '處理中…' : confirmLabel}
        </Button>
      </AlertDialogFooter>
    </>
  )
}
