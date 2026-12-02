'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PrimaryCta, PrimaryCtaLink } from '@/components/ui/primary-cta'
import { SectionHead } from '@/components/ui/section-head'
import { formatTaipeiDate } from '@/lib/taipei-time'
import { cn } from '@/lib/utils'
import { createBookingAction } from './actions'
import { BOOK_FORM_TEXT } from './book-text'

export type PurchaseOption = {
  id: string
  /** 顯示名稱（purchaseDisplayName：補堂寫「補堂 1 堂」） */
  name: string
  classes_total: number
  classes_used: number
  expires_at: string | null
  /** 到期日不早於上課時間，這堂課可以用 */
  usable: boolean
}

export default function BookForm({
  slotId,
  rescheduleFrom,
  purchases,
  defaultPurchaseId,
  expiredNotice,
}: {
  slotId: string
  rescheduleFrom?: string | null
  purchases: PurchaseOption[]
  /** 預設選的：最快到期、而且到期日不早於上課時間的那一筆；一筆都不能用時為 null */
  defaultPurchaseId: string | null
  /** 每一筆的到期日都早於上課時間時的說明與連結（示意圖 M5 ③）；此時不顯示送出按鈕 */
  expiredNotice: { hint: string; otherSlotsHref: string; packagesHref: string } | null
}) {
  const [customerNotes, setCustomerNotes] = useState('')
  const [selectedPurchaseId, setSelectedPurchaseId] = useState(defaultPurchaseId)
  const { execute, isPending } = useAction(createBookingAction, {
    onError: ({ error }) =>
      toast.error(error.serverError?.message ?? (rescheduleFrom ? '改期失敗' : '預約失敗')),
  })
  const canSubmit = !!rescheduleFrom || (!expiredNotice && selectedPurchaseId !== null)

  return (
    <form
      className="space-y-7"
      onSubmit={(e) => {
        e.preventDefault()
        if (!canSubmit) return
        execute({
          slotId,
          customerNotes: customerNotes || null,
          rescheduleFrom: rescheduleFrom ?? null,
          purchaseId: rescheduleFrom ? null : selectedPurchaseId,
        })
      }}
    >
      {!rescheduleFrom && (
        <>
          <section>
            {!expiredNotice && (
              <SectionHead
                kicker="PACKAGE · 剩餘堂數"
                title="本次將扣除"
                eng="DEDUCT"
                hint="預設使用最快到期的；可以改選其他可用的堂數。"
              />
            )}
            <div className="grid gap-3">
              {purchases.map((p) => {
                const remaining = p.classes_total - p.classes_used
                const total = p.classes_total
                const percent = total > 0 ? (remaining / total) * 100 : 0
                return (
                  <label
                    key={p.id}
                    className={cn(
                      'flex items-center gap-4 rounded-2xl border border-border bg-card p-5 transition-colors',
                      p.usable
                        ? 'cursor-pointer has-[:checked]:border-foreground has-[:checked]:bg-accent has-[:checked]:text-accent-foreground'
                        : 'cursor-not-allowed opacity-60',
                    )}
                  >
                    <input
                      type="radio"
                      name="package"
                      value={p.id}
                      checked={p.id === selectedPurchaseId}
                      disabled={!p.usable}
                      onChange={() => setSelectedPurchaseId(p.id)}
                      className="size-4 accent-foreground"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-cjk truncate text-sm font-semibold">{p.name}</div>
                      <div className="font-mono mt-1 text-xs tracking-wider text-muted-foreground">
                        {remaining}/{total} 堂
                        {p.expires_at ? (
                          <>
                            {' · '}期限 {formatTaipeiDate(p.expires_at)}
                          </>
                        ) : null}
                      </div>
                      {!p.usable && (
                        <div className="font-cjk mt-1 text-xs text-destructive">
                          {BOOK_FORM_TEXT.expiresBeforeClass}
                        </div>
                      )}
                      <div className="bg-muted mt-2 h-1 overflow-hidden rounded-full">
                        <div className="bg-foreground h-full" style={{ width: `${percent}%` }} />
                      </div>
                    </div>
                    <div className="font-display text-2xl leading-none">{remaining}</div>
                  </label>
                )
              })}
            </div>
          </section>

          {expiredNotice ? (
            <div className="rounded-2xl border border-border bg-muted/40 p-5 text-center">
              <p className="font-cjk text-sm font-semibold">{BOOK_FORM_TEXT.allExpiredTitle}</p>
              <p className="font-cjk mt-1 text-xs text-muted-foreground">{expiredNotice.hint}</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Link
                  href={expiredNotice.otherSlotsHref}
                  className="font-mono inline-flex items-center rounded-full border border-border bg-card px-4 py-2 text-xs tracking-wider hover:bg-muted"
                >
                  改選其他時段
                </Link>
                <PrimaryCtaLink href={expiredNotice.packagesHref}>去購買堂數</PrimaryCtaLink>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="notes" className="font-mono text-[11px] uppercase tracking-wider">
                備註（選填） NOTES
              </Label>
              <Input
                id="notes"
                value={customerNotes}
                onChange={(e) => setCustomerNotes(e.target.value)}
                placeholder="例如：第一次上課、想學發球..."
                className="font-cjk h-12 rounded-xl border-2 border-border bg-background px-4 text-sm"
              />
            </div>
          )}
        </>
      )}
      {canSubmit && (
        <>
          <PrimaryCta type="submit" disabled={isPending} className="w-full justify-between">
            {isPending
              ? rescheduleFrom
                ? '改期中...'
                : '送出中...'
              : rescheduleFrom
                ? '確認改期'
                : BOOK_FORM_TEXT.submit}
          </PrimaryCta>
          <p className="font-cjk text-center text-xs text-muted-foreground">
            {rescheduleFrom ? BOOK_FORM_TEXT.rescheduleFootnote : BOOK_FORM_TEXT.footnote}
          </p>
        </>
      )}
    </form>
  )
}
