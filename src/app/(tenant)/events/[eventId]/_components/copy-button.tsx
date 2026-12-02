'use client'

// 複製到剪貼簿（複製全部電話、複製候補電話、複製連結）。
// 全站目前沒有複製的共用元件（計畫 Task C 8 會由 C 建立）；在那之前名單頁先用最簡單的寫法，之後改用共用元件。
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'

const COPY_FAILED_MESSAGE = '沒辦法自動複製，請改用手動選取後複製'

export function CopyButton({
  text,
  label,
  successMessage,
  emptyMessage,
  variant = 'outline',
  size = 'sm',
}: {
  /** 要複製的內容（或按下去才算的函式，例如要用到網址的）；是空字串時按下去只顯示 emptyMessage */
  text: string | (() => string)
  label: string
  successMessage: string
  emptyMessage?: string
  variant?: 'outline' | 'default' | 'ghost'
  size?: 'sm' | 'default'
}) {
  async function handleClick() {
    const value = typeof text === 'function' ? text() : text
    if (value === '') {
      toast.error(emptyMessage ?? '沒有可以複製的內容')
      return
    }
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable')
      await navigator.clipboard.writeText(value)
      toast.success(successMessage)
    } catch {
      toast.error(COPY_FAILED_MESSAGE)
    }
  }

  return (
    <Button type="button" variant={variant} size={size} onClick={handleClick}>
      {label}
    </Button>
  )
}
