'use client'

// 複製到剪貼簿的小按鈕（複製連結、複製全部電話）。
// 全站還沒有共用的複製元件：公開端（C）之後會建立共用元件，到時候 B 改用它、刪掉這個檔。
import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'

export type CopyButtonProps = {
  /** 要複製的文字；absolutePath 為 true 時是站內路徑，複製時補上目前網站的網址 */
  value: string
  absolutePath?: boolean
  label: string
  successMessage: string
  disabled?: boolean
  size?: 'sm' | 'default'
}

export function copyText(value: string, absolutePath: boolean, origin: string): string {
  return absolutePath ? new URL(value, origin).href : value
}

export default function CopyButton({
  value,
  absolutePath = false,
  label,
  successMessage,
  disabled,
  size = 'sm',
}: CopyButtonProps) {
  async function onClick() {
    try {
      if (!navigator.clipboard) throw new Error('clipboard unavailable')
      await navigator.clipboard.writeText(copyText(value, absolutePath, window.location.origin))
      toast.success(successMessage)
    } catch {
      toast.error('複製失敗，請手動選取後複製')
    }
  }
  return (
    <Button type="button" variant="outline" size={size} onClick={onClick} disabled={disabled}>
      <Copy className="mr-1 size-3.5" />
      {label}
    </Button>
  )
}
