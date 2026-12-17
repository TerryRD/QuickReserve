'use client'

// 「匯出」：向 /events/<id>/export 取檔，成功才存檔；失敗顯示伺服器回來的白話訊息，
// 不會存到空白或只有一半的檔案（規格 §7「匯出失敗」）。
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { RosterFilter } from './roster-model'

const EXPORT_FAILED_MESSAGE = '匯出失敗，請稍後再試'

/** 從 Content-Disposition 取出檔名（優先用 UTF-8 的 filename*） */
function fileNameFrom(header: string | null): string {
  const star = header?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  if (star) {
    try {
      return decodeURIComponent(star)
    } catch {
      // 落到下面的後備檔名
    }
  }
  return header?.match(/filename="([^"]+)"/i)?.[1] ?? 'event-roster.csv'
}

export function ExportButton({
  eventId,
  filter,
  variant = 'outline',
}: {
  eventId: string
  filter: RosterFilter
  variant?: 'outline' | 'default'
}) {
  const [busy, setBusy] = useState(false)

  async function handleClick() {
    setBusy(true)
    try {
      const url = `/events/${eventId}/export${filter === 'all' ? '' : `?filter=${filter}`}`
      const res = await fetch(url, { cache: 'no-store' })
      if (!res.ok) {
        const text = (await res.text().catch(() => '')).trim()
        // 伺服器回的是給使用者看的白話訊息；太長或空的就用通用訊息
        toast.error(text && text.length <= 100 ? text : EXPORT_FAILED_MESSAGE)
        return
      }
      const blob = await res.blob()
      const href = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = href
      a.download = fileNameFrom(res.headers.get('Content-Disposition'))
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(href), 1000)
    } catch {
      toast.error(EXPORT_FAILED_MESSAGE)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Button size="sm" variant={variant} disabled={busy} onClick={() => void handleClick()}>
      {busy ? '匯出中…' : '匯出'}
    </Button>
  )
}
