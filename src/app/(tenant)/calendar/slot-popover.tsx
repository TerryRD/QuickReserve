'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import { User, Trash2 } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import ConfirmDialog from '@/components/confirm-dialog'
import CancelReasonDialog from '@/components/bookings/cancel-reason-dialog'
import { BOOKING_STATUS_LABEL, type BookingStatus } from '@/lib/booking-terms'
import { closeSlotAction, deleteSlotAction } from './actions'
import {
  canCloseSlot,
  canDeleteSlot,
  closableBookingCount,
  closeSlotNeedsReason,
  conflictShowsReason,
  formationLabel,
  rosterRowActions,
  showReadOnlyNotice,
  type PopoverSlotFacts,
} from './slot-popover-rules'
import type { SlotRosterEntry } from './slot-roster'
import { slotEventBlock } from './slot-status-badge'

const STATUS_LABEL: Record<string, { label: string; class: string }> = {
  available: { label: '可預約', class: 'bg-blue-100 text-blue-900' },
  pending: { label: '待確認', class: 'bg-amber-100 text-amber-900' },
  booked: { label: '已預約', class: 'bg-emerald-100 text-emerald-900' },
  cancelled: { label: '已取消', class: 'bg-slate-200 text-slate-700' },
}

/** 活動期間不開放預約、而且沒人預約的時段（與「已取消」同一階灰色） */
const BLOCKED_STATUS_LABEL = { label: '不開放預約', class: 'bg-slate-200 text-slate-700' }

// 名單上每位學員的預約狀態標籤
const BOOKING_PILL_CLASS: Record<string, string> = {
  pending: 'bg-amber-100 text-amber-900',
  confirmed: 'bg-emerald-100 text-emerald-900',
  completed: 'bg-slate-100 text-slate-700',
  no_show: 'bg-slate-100 text-slate-500',
}

function bookingPill(entry: SlotRosterEntry): { label: string; class: string } {
  if (entry.lateCancelled) return { label: '學員臨時取消', class: 'bg-slate-200 text-slate-700' }
  const label = Object.hasOwn(BOOKING_STATUS_LABEL, entry.status)
    ? BOOKING_STATUS_LABEL[entry.status as BookingStatus]
    : '其他'
  return { label, class: BOOKING_PILL_CLASS[entry.status] ?? 'bg-slate-100 text-slate-700' }
}

export default function SlotPopover({
  slot,
  timeLabel,
  children,
}: {
  /** 週檢視、清單檢視、「+N」清單共用；page.tsx 才會帶的新欄位都是選填 */
  slot: {
    id: string
    status: string
    serviceName: string | null
    customerName: string | null
    bookingId: string | null
    memberLabel: string
    isOwn: boolean
    conflictReason: string | null
    bookingCount: number
    maxCapacity: number
    /** 擋住這個時段的活動名稱；沒被擋是 null 或沒給 */
    blockedByEventTitle?: string | null
  } & Omit<PopoverSlotFacts, 'status' | 'isOwn' | 'maxCapacity'>
  timeLabel: string
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  // 被活動擋住而且沒人預約：狀態改寫「不開放預約」（灰色）；有預約的狀態照舊，下面另有說明
  const block = slotEventBlock(slot)
  const status =
    block?.kind === 'empty'
      ? BLOCKED_STATUS_LABEL
      : (STATUS_LABEL[slot.status] ?? STATUS_LABEL.available!)
  const now = new Date()

  const { execute: deleteSlot, isPending: deleting } = useAction(deleteSlotAction, {
    onSuccess: () => {
      toast.success('已刪除時段')
      setOpen(false)
    },
    onError: ({ error }) => toast.error(error.serverError?.message ?? '刪除失敗'),
  })

  const { executeAsync: closeSlot, isPending: closing } = useAction(closeSlotAction, {
    onSuccess: () => {
      toast.success('已關閉時段')
      setOpen(false)
    },
    onError: ({ error }) =>
      toast.error(
        error.serverError?.message ??
          (error.validationErrors ? '請確認原因後再送出' : '關閉失敗，請稍後再試'),
      ),
  })

  async function submitClose(reason?: string): Promise<boolean> {
    const result = await closeSlot({ slotId: slot.id, reason })
    return !!result?.data && !result.serverError && !result.validationErrors
  }

  const roster = slot.roster
  const canDelete = canDeleteSlot(slot)
  const canClose = canCloseSlot(slot, now)
  const closableCount = roster ? closableBookingCount(roster) : 0
  const formation = formationLabel(slot)
  const closeTrigger = (
    <Button variant="outline" size="sm" disabled={closing}>
      {closing ? '關閉中...' : '關閉時段'}
    </Button>
  )

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={children as React.ReactElement} />
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <span className="font-display italic">{slot.serviceName ?? '時段'}</span>
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3 py-2">
          <div className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-2">
            <span className="text-sm text-muted-foreground">時間</span>
            <span className="font-mono text-sm font-medium">{timeLabel}</span>
          </div>
          <div className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-2">
            <span className="text-sm text-muted-foreground">負責成員</span>
            <span className="text-sm font-medium">{slot.memberLabel}</span>
          </div>
          <div className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-2">
            <span className="text-sm text-muted-foreground">狀態</span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${status.class}`}>
              {status.label}
            </span>
          </div>
          {slot.maxCapacity > 1 && (
            <div className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-2">
              <span className="text-sm text-muted-foreground">已預約人數</span>
              <span className="text-sm font-medium">
                {slot.bookingCount} / {slot.maxCapacity}
              </span>
            </div>
          )}
          {formation && (
            <div className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-2">
              <span className="text-sm text-muted-foreground">成班</span>
              <span className="text-sm font-medium">{formation}</span>
            </div>
          )}
          {roster
            ? roster.length > 0 && (
                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                    <User className="h-3.5 w-3.5" />
                    {slot.maxCapacity > 1 ? '學員名單' : '學員'}
                  </div>
                  <ul className="space-y-1.5">
                    {roster.map((entry) => {
                      const pill = bookingPill(entry)
                      const actions = rosterRowActions(slot, entry, now)
                      return (
                        <li
                          key={entry.bookingId}
                          data-testid="roster-row"
                          className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-medium">
                                {entry.customerName ?? '匿名學員'}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-xs font-medium ${pill.class}`}
                              >
                                {pill.label}
                              </span>
                              {entry.hasPendingLeave && (
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                                  請假申請
                                </span>
                              )}
                            </div>
                            {entry.lateCancelled && (
                              <div className="mt-0.5 text-xs text-muted-foreground">
                                仍佔 1 個名額
                              </div>
                            )}
                          </div>
                          {(actions.detail || actions.reschedule) && (
                            <div className="flex shrink-0 items-center gap-2">
                              {actions.detail && (
                                <Link
                                  href={`/bookings/${entry.bookingId}`}
                                  className="text-sm text-primary underline-offset-2 hover:underline"
                                >
                                  明細
                                </Link>
                              )}
                              {actions.reschedule && (
                                <Link
                                  href={`/bookings/${entry.bookingId}/reschedule`}
                                  className="inline-flex items-center rounded-lg border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted"
                                >
                                  代改期
                                </Link>
                              )}
                            </div>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )
            : slot.customerName && (
                <div className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-2">
                  <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                    <User className="h-3.5 w-3.5" /> 學員
                  </span>
                  <span className="text-sm font-medium">{slot.customerName}</span>
                </div>
              )}
          {showReadOnlyNotice(slot) && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              這是其他成員的時段，您只能檢視。
            </div>
          )}
          {block?.kind === 'empty' && (
            <div
              data-testid="slot-event-blocked"
              className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground"
            >
              活動「{block.eventTitle}」期間，這個時段不開放預約。活動取消或結束後會自動恢復。
            </div>
          )}
          {block?.kind === 'booked' && (
            <div
              data-testid="slot-event-blocked"
              className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
            >
              ⚠ 這個時間有活動「{block.eventTitle}
              」。已有的預約照常有效，系統不會取消；要不要調整請自己決定。
            </div>
          )}
          {slot.conflictReason &&
            (conflictShowsReason(slot) ? (
              <div
                data-testid="slot-unavailable-conflict"
                className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
              >
                ⚠ 此時段與「不可用事件」衝突（{slot.conflictReason}
                ）。學員端不會看到新預約落進此時段，但既有預約仍會保留 — 請自行決定是否取消。
              </div>
            ) : (
              <div
                data-testid="slot-unavailable-conflict"
                className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
              >
                ⚠ 此時段與不可用時間衝突。
              </div>
            ))}
        </div>

        <DialogFooter>
          {canClose &&
            roster &&
            (closeSlotNeedsReason(roster) ? (
              <CancelReasonDialog
                trigger={closeTrigger}
                title="確定要關閉這個時段嗎？"
                description={
                  <>
                    這個時段有 <b>{closableCount} 筆預約</b>。關閉後會全部取消、各退回 1
                    堂，並通知每位學員，學員會看到您填的原因。
                  </>
                }
                reasonLabel="原因"
                confirmLabel="關閉時段"
                isPending={closing}
                onConfirm={(reason) => submitClose(reason)}
              />
            ) : (
              <ConfirmDialog
                trigger={closeTrigger}
                title="確定要關閉這個時段嗎？"
                description="關閉後學員就不能再預約這個時段。"
                cancelLabel="返回"
                confirmLabel="關閉時段"
                variant="destructive"
                onConfirm={async () => {
                  await submitClose()
                }}
              />
            ))}
          {canDelete && (
            <ConfirmDialog
              trigger={
                <Button variant="outline" size="sm" disabled={deleting}>
                  <Trash2 className="mr-1 h-3.5 w-3.5" />
                  {deleting ? '刪除中...' : '刪除時段'}
                </Button>
              }
              title="確定要刪除此時段嗎？"
              description="刪除後將從行事曆移除。若此時段屬於重複規則，下一輪會重新產生。"
              confirmLabel="刪除"
              variant="destructive"
              onConfirm={() => deleteSlot({ id: slot.id })}
            />
          )}
          {!canDelete && slot.status === 'available' && !slot.isOwn && (
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              關閉
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
