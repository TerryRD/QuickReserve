import { sanitizeBioHtml } from '@/lib/sanitize'

export default function BioBlock({ html }: { html: string | null | undefined }) {
  const clean = html ? sanitizeBioHtml(html) : ''
  if (!clean.trim()) return null
  return (
    <section className="mt-8">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
        關於
      </h2>
      <article
        className="prose prose-sm max-w-none prose-headings:font-display prose-a:text-primary"
        // 輸出前一律再過濾一次：資料庫的內容不一定經過設定頁
        dangerouslySetInnerHTML={{ __html: clean }}
      />
    </section>
  )
}
