// 清單底部的換頁列：「‹ 上一頁｜第 x 頁，共 y 頁｜下一頁 ›」。
// 換頁是一般連結（頁數記在網址），瀏覽器返回鍵會回到原來那一頁。只有 1 頁時呼叫端不要顯示。
// 手機：兩個按鈕各佔一半寬、高 40px，大拇指好按（示意圖 https://claude.ai/artifact/1bnPWsZQBGSyV4fZYZHj3L）。
import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { buttonVariants } from './button'
import { cn } from '@/lib/utils'

const BUTTON = cn(
  buttonVariants({ variant: 'pill-outline' }),
  'h-10 min-w-0 flex-1 basis-0 gap-1 px-4 font-semibold sm:max-w-40',
)
const DISABLED = cn(BUTTON, 'pointer-events-none opacity-40')

export function Pager({
  page,
  totalPages,
  prevHref,
  nextHref,
}: {
  page: number
  totalPages: number
  /** 沒有上一頁時給 null（按鈕變灰、按不下去） */
  prevHref: string | null
  /** 沒有下一頁時給 null */
  nextHref: string | null
}) {
  return (
    <nav aria-label="換頁" className="flex items-center justify-center gap-3">
      {prevHref ? (
        <Link href={prevHref} className={BUTTON}>
          <ChevronLeft />
          上一頁
        </Link>
      ) : (
        <span className={DISABLED} aria-disabled="true">
          <ChevronLeft />
          上一頁
        </span>
      )}
      <span
        className="shrink-0 text-sm whitespace-nowrap text-muted-foreground"
        aria-current="page"
      >
        第 <b className="text-foreground">{page}</b> 頁，共 {totalPages} 頁
      </span>
      {nextHref ? (
        <Link href={nextHref} className={BUTTON}>
          下一頁
          <ChevronRight />
        </Link>
      ) : (
        <span className={DISABLED} aria-disabled="true">
          下一頁
          <ChevronRight />
        </span>
      )}
    </nav>
  )
}
