'use client'

// 名單頁上方的活動動作（示意圖 E8、E8c）：複製連結、複製全部電話、停止報名／重新開放、編輯、取消活動。
// 哪些鈕要出現由 roster-model 的 eventActions 決定。失敗時畫面保留原狀並顯示訊息。
// 停止報名／重新開放用 B 包的 changeEventStatusAction（成功後它會更新名單頁 /events/〈id〉 的快取）；取消活動用名單頁自己的。
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { REFUND_STATE_LABEL_TENANT, SIGNUP_STATUS_LABEL_TENANT } from '@/lib/events/event-terms'
import { changeEventStatusAction, checkBookingConflictsAction } from '@/app/(tenant)/events/actions'
import BookingConflictsNotice, {
  type ConflictCheckState,
} from '@/app/(tenant)/events/_components/booking-conflicts-notice'
import {
  conflictCheckNeeded,
  type TimeAndHosts,
} from '@/app/(tenant)/events/_components/event-form-logic'
import { formatEventRangeShort } from '@/app/(tenant)/events/_components/event-list-logic'
import { cancelEventAction } from '../roster-actions'
import { CopyButton } from './copy-button'
import { ReasonField, isReasonValid } from './reason-field'

const GENERIC_FAILURE = '操作失敗，請稍後再試'

type Res =
  | { data?: unknown; serverError?: { message?: string }; validationErrors?: unknown }
  | undefined

function failureMessage(res: Res): string | null {
  if (res?.data) return null
  return (
    res?.serverError?.message ??
    (res?.validationErrors ? '輸入的內容不正確，請重新確認' : GENERIC_FAILURE)
  )
}

export function EventActions({
  eventId,
  title,
  publicPath,
  actions,
  activePhones,
  waitlistPhones,
  counts,
  schedule,
}: {
  eventId: string
  title: string
  /** 活動頁的路徑（/〈教練網址〉/events/〈代碼〉）；草稿沒有對外連結時是 null */
  publicPath: string | null
  actions: { close: boolean; reopen: boolean; cancel: boolean }
  /** 正式報名的電話（一行一支） */
  activePhones: string
  /** 候補的電話（一行一支） */
  waitlistPhones: string
  counts: { active: number; waitlist: number; paid: number; toVerify: number }
  /** 資料庫裡這場活動現在存的時間與帶活動的教練（重新開放前查撞期用） */
  schedule: TimeAndHosts
}) {
  const router = useRouter()
  const [cancelOpen, setCancelOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [cancelError, setCancelError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<ConflictCheckState>({ kind: 'idle' })

  const openAction = useAction(changeEventStatusAction)
  const cancelAction = useAction(cancelEventAction)
  const checkAction = useAction(checkBookingConflictsAction)
  const busy = openAction.isPending || cancelAction.isPending || checkAction.isPending

  // 查撞期（只提醒、不擋）：沒有撞到回 true；有撞到或查詢失敗留下提醒、回 false
  async function conflictsClear(): Promise<boolean> {
    setConflict({ kind: 'checking' })
    const res = await checkAction.executeAsync({
      hostMemberIds: [...schedule.hostMemberIds],
      startAt: schedule.startAt,
      endAt: schedule.endAt,
    })
    if (!res?.data) {
      setConflict({ kind: 'error' })
      return false
    }
    if (res.data.conflicts.length > 0) {
      setConflict({ kind: 'found', conflicts: res.data.conflicts })
      return false
    }
    setConflict({ kind: 'idle' })
    return true
  }

  async function setOpen(open: boolean, checked = false) {
    const action = open ? 'reopen' : 'close'
    if (!checked && conflictCheckNeeded(action, schedule, schedule) && !(await conflictsClear()))
      return
    const res = await openAction.executeAsync({ eventId, to: open ? 'open' : 'closed' })
    if (res?.data) setConflict({ kind: 'idle' })
    const failed = failureMessage(res)
    if (failed) toast.error(failed)
    else toast.success(open ? '已重新開放報名' : '已停止報名')
  }

  async function cancelEvent() {
    setCancelError(null)
    const res = await cancelAction.executeAsync({ eventId, reason })
    const failed = failureMessage(res)
    if (failed) {
      // 對話框不關、原因保留
      setCancelError(failed)
      toast.error(failed)
      return
    }
    toast.success('已取消活動')
    setCancelOpen(false)
    setReason('')
  }

  const refundCount = counts.paid + counts.toVerify

  return (
    <div className="flex flex-wrap items-center gap-2">
      {publicPath && (
        <CopyButton
          text={() => `${window.location.origin}${publicPath}`}
          label="複製連結"
          successMessage="已複製活動連結"
        />
      )}
      <CopyButton
        text={activePhones}
        label="複製全部電話"
        successMessage="已複製正式報名的電話"
        emptyMessage="還沒有正式報名的電話"
      />
      {actions.close && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void setOpen(false)}>
          停止報名
        </Button>
      )}
      {actions.reopen && (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void setOpen(true)}>
          {conflict.kind === 'checking' ? '檢查中…' : '重新開放'}
        </Button>
      )}
      {(conflict.kind === 'found' || conflict.kind === 'error') && (
        <div className="w-full">
          <BookingConflictsNotice
            state={conflict}
            hostNames=""
            rangeText={formatEventRangeShort(schedule.startAt, schedule.endAt)}
            pending={busy}
            onChangeTime={() => router.push(`/events/${eventId}/edit`)}
            onProceed={() => void setOpen(true, true)}
            proceedLabel="知道了，照樣開放報名"
          />
        </div>
      )}
      <Link
        href={`/events/${eventId}/edit`}
        className={buttonVariants({ size: 'sm', variant: 'outline' })}
      >
        編輯
      </Link>
      {actions.cancel && (
        <Button
          size="sm"
          variant="destructive"
          disabled={busy}
          onClick={() => {
            setCancelError(null)
            setCancelOpen(true)
          }}
        >
          取消活動
        </Button>
      )}

      <AlertDialog
        open={cancelOpen}
        onOpenChange={(open) => {
          if (!open && busy) return
          setCancelOpen(open)
          if (!open) {
            setReason('')
            setCancelError(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>確定要取消「{title}」嗎？</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogDescription
            render={<div />}
            className="font-cjk flex flex-col gap-3 text-left"
          >
            <p>
              <b className="text-foreground">系統不會通知報名者，請自行聯絡。</b>
              已報名 {counts.active} 筆、{SIGNUP_STATUS_LABEL_TENANT.waitlisted} {counts.waitlist}{' '}
              筆。
            </p>
            <div className="flex flex-wrap gap-2">
              <CopyButton
                text={activePhones}
                label="複製全部電話"
                successMessage="已複製正式報名的電話"
                emptyMessage="還沒有正式報名的電話"
              />
              <CopyButton
                text={waitlistPhones}
                label="複製候補電話"
                successMessage="已複製候補的電話"
                emptyMessage="沒有候補的電話"
              />
            </div>
            {refundCount > 0 && (
              <p>
                <b className="text-foreground">
                  {refundCount} 筆付過錢的報名（{SIGNUP_STATUS_LABEL_TENANT.paid} {counts.paid} 筆、
                  {SIGNUP_STATUS_LABEL_TENANT.transfer_reported} {counts.toVerify} 筆）會列為
                  {REFUND_STATE_LABEL_TENANT.pending}
                </b>
                ，處理完再逐筆登記。
              </p>
            )}
            <ReasonField
              value={reason}
              onChange={setReason}
              disabled={busy}
              label={
                <>
                  取消原因＊
                  <span className="font-normal text-muted-foreground">
                    （報名的人打開報名頁會看到）
                  </span>
                </>
              }
              placeholder="例如：場地臨時整修"
            />
          </AlertDialogDescription>
          {cancelError && (
            <p role="alert" className="text-sm text-destructive">
              {cancelError}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>返回</AlertDialogCancel>
            <Button
              disabled={busy || !isReasonValid(reason)}
              onClick={() => void cancelEvent()}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {cancelAction.isPending ? '處理中…' : '取消活動'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
