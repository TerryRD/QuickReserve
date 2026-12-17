'use client'

import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

type Props = Omit<ComponentProps<'button'>, 'type' | 'role' | 'onClick' | 'onChange'> & {
  checked: boolean
  onCheckedChange: (next: boolean) => void
}

/**
 * 滑動開關（開＝黑底、關＝灰底）。樣式同「重複」規則頁的啟用開關。
 * 沒有看得到的文字時，請帶 aria-label 讓報讀軟體知道在開關什麼。
 */
export function Switch({ checked, onCheckedChange, disabled, className, ...props }: Props) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'relative h-6 w-11 shrink-0 rounded-full transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50',
        checked ? 'bg-foreground' : 'bg-muted-foreground/40',
        className,
      )}
      {...props}
    >
      <span
        aria-hidden
        className={cn(
          'absolute top-0.5 left-0 block h-5 w-5 rounded-full bg-background shadow transition-transform',
          checked ? 'translate-x-5' : 'translate-x-0.5',
        )}
      />
    </button>
  )
}
