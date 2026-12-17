import Link from 'next/link'
import { ArrowLeft, Calendar, X } from 'lucide-react'
import { cn } from '@/lib/utils'

/** 改期模式的提示文字（第 2 階段：改期後新預約立即成立） */
export const RESCHEDULE_BANNER_TITLE = '改期模式 · 選好新時段送出後，原預約會取消，新預約立即成立'

export function RescheduleBanner({
  originalSlotLabel,
  serviceName,
  exitHref,
  className,
}: {
  originalSlotLabel: string
  serviceName: string
  exitHref: string
  className?: string
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-accent bg-accent/30 p-5 sm:items-center',
        className,
      )}
    >
      <div className="flex items-start gap-3 sm:items-center">
        <Calendar className="mt-0.5 size-5 shrink-0 text-foreground sm:mt-0" aria-hidden />
        <div className="space-y-1">
          <div className="font-cjk text-sm font-semibold">{RESCHEDULE_BANNER_TITLE}</div>
          <div className="font-cjk text-xs text-muted-foreground">
            正在改期:<span className="font-mono mx-1">{originalSlotLabel}</span> · {serviceName}
          </div>
        </div>
      </div>
      <Link
        href={exitHref}
        className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider text-muted-foreground hover:text-foreground"
      >
        退出改期 <X className="size-3" />
      </Link>
    </div>
  )
}

/**
 * 原預約不能自己改期時的提示（計畫任務 21 Step 3、示意圖 M5）：
 * 一進改期模式就先說明並帶回預約明細，不讓學員白選時段。公開頁與預約確認頁共用。
 */
export function RescheduleBlockedNotice({
  title = '這筆預約目前不能自己改期',
  reason,
  detailHref,
}: {
  title?: string
  reason: string
  /** 回預約明細的連結；找不到原預約時為 null，改成回我的預約 */
  detailHref: string | null
}) {
  return (
    <main className="grid min-h-screen place-items-center bg-background p-6">
      <div className="max-w-md rounded-2xl border border-border bg-card p-10 text-center">
        <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
          無法改期
        </div>
        <h2 className="font-display font-cjk mt-4 text-2xl">{title}</h2>
        <p className="font-cjk mt-2 text-sm text-muted-foreground">{reason}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Link
            href={detailHref ?? '/my-bookings'}
            className="font-mono inline-flex items-center gap-2 rounded-full border border-border bg-card px-4 py-2 text-xs uppercase tracking-wider hover:bg-muted"
          >
            <ArrowLeft className="size-3" /> {detailHref ? '回預約明細' : '查看我的預約'}
          </Link>
        </div>
      </div>
    </main>
  )
}
