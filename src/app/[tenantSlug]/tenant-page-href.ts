/**
 * 教練公開頁的網址：/{tenantSlug}?service=…&date=…&reschedule=…
 *
 * 改期模式靠網址上的 reschedule 參數維持；任何一個回到教練頁的連結少帶它，
 * 學員就會悄悄退出改期，之後選的時段變成一筆新預約（原預約沒取消、又多扣一堂）。
 * 所以公開頁與預約確認頁上「回教練頁」的連結一律用這支組，不要手寫字串。
 * 只有「退出改期」按鈕是故意不帶 reschedule。
 */
export function tenantPageHref(
  tenantSlug: string,
  params: {
    service?: string | null
    date?: string | null
    reschedule?: string | null
  } = {},
): string {
  const usp = new URLSearchParams()
  if (params.service) usp.set('service', params.service)
  if (params.date) usp.set('date', params.date)
  if (params.reschedule) usp.set('reschedule', params.reschedule)
  const query = usp.toString()
  return query ? `/${tenantSlug}?${query}` : `/${tenantSlug}`
}
