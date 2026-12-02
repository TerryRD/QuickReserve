'use client'

// 複製文字到剪貼簿＋成功提示（全站第一個複製鈕；活動報名的結果頁、教練端名單都會用）。
// text 沒給時複製目前這一頁的網址。瀏覽器不允許寫入剪貼簿時，提示使用者自己長按複製。
import { useState } from 'react'
import { toast } from 'sonner'
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type Props = {
  /** 要複製的文字；不給就複製目前這一頁的網址 */
  text?: string
  /** 按鈕上的字 */
  label?: string
  /** 成功時的提示 */
  copiedMessage?: string
  /** 給螢幕閱讀器的說明（例：「複製帳號」） */
  ariaLabel?: string
  className?: string
  variant?: 'outline' | 'ghost' | 'link'
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return false
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export default function CopyButton({
  text,
  label = '複製',
  copiedMessage = '已複製',
  ariaLabel,
  className,
  variant = 'outline',
}: Props) {
  const [copied, setCopied] = useState(false)

  return (
    <Button
      type="button"
      variant={variant}
      size="sm"
      aria-label={ariaLabel}
      className={cn('font-cjk shrink-0', className)}
      onClick={async () => {
        const value = text ?? window.location.href
        if (await copyText(value)) {
          setCopied(true)
          toast.success(copiedMessage)
          window.setTimeout(() => setCopied(false), 2000)
        } else {
          toast.error('無法自動複製，請長按文字自行複製')
        }
      }}
    >
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      {label}
    </Button>
  )
}
