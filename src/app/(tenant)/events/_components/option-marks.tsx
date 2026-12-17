// 示意圖 E2、E2a 的選項樣式（.opt）：一行一個、外框、左邊圓點（單選）或方塊（多選）。
import { cn } from '@/lib/utils'

/** 示意圖的 .opt：一行一個、有外框 */
export const optRow =
  'mb-1.5 flex items-center gap-2 rounded-lg border bg-background px-2.5 py-2 text-sm'

/** 單選的圓點；選到時是粗框 */
export function RadioDot({ on = false }: { on?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'size-3.5 shrink-0 rounded-full',
        on ? 'border-[4.5px] border-foreground' : 'border-[1.5px] border-muted-foreground/60',
      )}
    />
  )
}

/** 多選的方塊 */
export function CheckSquare() {
  return (
    <span
      aria-hidden
      className="size-3.5 shrink-0 rounded-[3px] border-[1.5px] border-muted-foreground/60"
    />
  )
}
