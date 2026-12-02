// 活動頁與結果頁共用的小區塊（伺服器端畫）：暫停服務、聯絡教練、提示框、取消與退費說明。
import type { ReactNode } from 'react'
import Link from 'next/link'
import { MessageCircle } from 'lucide-react'
import { refundRuleSentence } from '@/lib/events/refund-text'
import type { PaymentMethod } from '@/lib/events/event-terms'
import { cn } from '@/lib/utils'

/** 教練暫停服務中（與 /[tenantSlug] 公開頁的暫停畫面相同） */
export function SuspendedNotice() {
  return (
    <main className="grid min-h-screen place-items-center bg-background p-8">
      <div className="max-w-md rounded-2xl border border-border bg-card p-10 text-center">
        <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
          暫停服務
        </div>
        <h2 className="font-display mt-4 text-2xl uppercase">服務暫停中</h2>
        <p className="font-cjk mt-2 text-sm text-muted-foreground">
          此教練目前不開放預約，請稍後再試。
        </p>
      </div>
    </main>
  )
}

/** 公開端頁面的外框：最窄 375px 也不會左右捲動 */
export function PublicShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <main className="mx-auto w-full max-w-[760px] px-4 py-8 sm:px-8 sm:py-12">{children}</main>
    </div>
  )
}

/** 每一頁下方固定的「有問題請聯絡教練」＋LINE；沒有 LINE 時連到教練的公開頁（規格 §7） */
export function CoachContact({
  tenantSlug,
  lineId,
}: {
  tenantSlug: string
  lineId: string | null
}) {
  return (
    <div className="mt-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-5 py-4">
      <span className="font-cjk text-sm font-medium">有問題請聯絡教練</span>
      {lineId ? (
        <span className="font-mono inline-flex items-center gap-2 rounded-full bg-secondary px-3.5 py-2 text-xs font-medium">
          <MessageCircle className="size-3" aria-hidden />
          LINE：{lineId}
        </span>
      ) : (
        <Link
          href={`/${tenantSlug}`}
          className="font-cjk text-sm font-medium underline underline-offset-4 hover:text-foreground"
        >
          看教練的聯絡方式
        </Link>
      )}
    </div>
  )
}

const TONE_CLASS = {
  ok: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100',
  info: 'border-border bg-muted text-foreground',
  warn: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100',
  waitlist:
    'border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-100',
  error:
    'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-100',
} as const

export type NoticeTone = keyof typeof TONE_CLASS

/** 提示框（示意圖的 okbox、amber、gray） */
export function NoticeBox({
  tone,
  title,
  children,
  className,
  role,
}: {
  tone: NoticeTone
  title?: ReactNode
  children?: ReactNode
  className?: string
  role?: 'alert' | 'status'
}) {
  return (
    <div
      role={role}
      className={cn('font-cjk rounded-xl border px-4 py-3 text-sm', TONE_CLASS[tone], className)}
    >
      {title && <div className="font-semibold">{title}</div>}
      {children && <div className={cn(title && 'mt-1', 'leading-relaxed')}>{children}</div>}
    </div>
  )
}

/** 報名編號的小標（B07） */
export function SignupCodeTag({ code }: { code: string }) {
  return (
    <span className="font-mono mr-2 inline-block rounded-md bg-primary px-2 py-0.5 text-xs font-bold text-primary-foreground">
      {code}
    </span>
  )
}

/**
 * 取消與退費說明（規格 §5.9）。免費活動不顯示；轉帳的第 1 條是系統算出來的固定句型；
 * 現場付款沒有退費條文，只顯示教練的補充文字。
 * collapsible：手機上先只顯示第一行＋「看全部」（示意圖 E5、E6 手機版）。
 */
export function RefundSection({
  paymentMethod,
  startAt,
  noRefundDays,
  refundNote,
  collapsible = false,
}: {
  paymentMethod: PaymentMethod
  startAt: string
  noRefundDays: number
  refundNote: string
  collapsible?: boolean
}) {
  if (paymentMethod === 'free') return null
  const lines = [
    ...(paymentMethod === 'transfer' ? [refundRuleSentence(startAt, noRefundDays)] : []),
    ...refundNote
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean),
  ]
  if (lines.length === 0) return null

  const body = (
    <div className="font-cjk mt-2 space-y-1 text-sm leading-relaxed text-foreground/85">
      {lines.map((l, i) => (
        <p key={i}>{l}</p>
      ))}
    </div>
  )

  if (!collapsible) {
    return (
      <section className="rounded-2xl border border-border bg-card p-5">
        <h2 className="font-cjk text-base font-bold">取消與退費說明</h2>
        {body}
      </section>
    )
  }
  return (
    <details className="group rounded-xl border border-border bg-muted px-4 py-3">
      <summary className="font-cjk cursor-pointer list-none text-sm">
        <b>取消與退費說明</b>
        <span className="ml-2 text-muted-foreground group-open:hidden">
          {lines[0]}…<span className="ml-1 underline underline-offset-4">看全部</span>
        </span>
      </summary>
      {body}
    </details>
  )
}
