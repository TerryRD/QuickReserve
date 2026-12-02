// 讀取失敗時的畫面（規格 §7：不可顯示成空的或額滿）。只吃 props。
import Link from 'next/link'

export type LoadErrorViewProps = {
  /** 返回連結 */
  backHref: string
  backLabel: string
}

export default function LoadErrorView({ backHref, backLabel }: LoadErrorViewProps) {
  return (
    <div className="space-y-4">
      <Link href={backHref} className="text-sm text-muted-foreground hover:text-foreground">
        ← {backLabel}
      </Link>
      <div
        role="alert"
        className="rounded-2xl border bg-card p-10 text-center text-sm text-muted-foreground"
      >
        目前無法取得資料，請稍後再試
      </div>
    </div>
  )
}
