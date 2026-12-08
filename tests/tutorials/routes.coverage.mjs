/**
 * 純 JS 版路由清單（與 routes.ts 的 ALL_ROUTES 等價），供 Node 編排腳本載入。
 * 若修改 routes.ts 的路由，請同步此檔。
 */
export const ALL_ROUTES = [
  { id: '(auth)/login', match: (p) => p === '/login' },
  { id: '(auth)/signup', match: (p) => p === '/signup' },
  { id: 'invite/[token]', match: (p) => p.startsWith('/invite/') },
  { id: '(tenant)/dashboard', match: (p) => p === '/dashboard' },
  { id: '(tenant)/calendar', match: (p) => p === '/calendar' },
  { id: '(tenant)/calendar/availability', match: (p) => p === '/calendar/availability' },
  { id: '(tenant)/calendar/rules', match: (p) => p === '/calendar/rules' },
  { id: '(tenant)/services', match: (p) => p === '/services' },
  { id: '(tenant)/packages', match: (p) => p === '/packages' },
  { id: '(tenant)/packages/pending', match: (p) => p === '/packages/pending' },
  { id: '(tenant)/customers', match: (p) => p === '/customers' },
  { id: '(tenant)/bookings', match: (p) => p === '/bookings' },
  // 預約明細與代改期（第 2 階段包 6 補齊；代改期是第 2 階段的新路由）
  {
    id: '(tenant)/bookings/[bookingId]',
    match: (p) => /^\/bookings\/[^/]+$/.test(p),
  },
  {
    id: '(tenant)/bookings/[bookingId]/reschedule',
    match: (p) => /^\/bookings\/[^/]+\/reschedule$/.test(p),
  },
  { id: '(tenant)/staff', match: (p) => p === '/staff' },
  { id: '(tenant)/notifications', match: (p) => p === '/notifications' },
  {
    id: '(tenant)/events/[eventId]',
    match: (p) => /^\/events\/[^/]+$/.test(p) && p !== '/events/new',
  },
  { id: '(tenant)/settings/profile', match: (p) => p === '/settings/profile' },
  { id: '(tenant)/settings/notifications', match: (p) => p === '/settings/notifications' },
  { id: '(tenant)/settings/account', match: (p) => p === '/settings/account' },
  // 活動報名（教練端建立與設定）
  { id: '(tenant)/events', match: (p) => p === '/events' },
  { id: '(tenant)/events/new', match: (p) => p === '/events/new' },
  {
    id: '(tenant)/events/[eventId]/edit',
    match: (p) => /^\/events\/[^/]+\/edit$/.test(p),
  },
  { id: '(tenant)/settings/payment', match: (p) => p === '/settings/payment' },
  { id: '(customer)/my-bookings', match: (p) => p === '/my-bookings' },
  { id: '(customer)/account/notifications', match: (p) => p === '/account/notifications' },
  { id: '(customer)/my-bookings/[bookingId]', match: (p) => /^\/my-bookings\/[^/]+$/.test(p) },
  { id: '(customer)/my-notifications', match: (p) => p === '/my-notifications' },
  { id: '(customer)/account', match: (p) => p === '/account' },
  { id: '[tenantSlug]', match: (p) => /^\/demo-[^/]+-coach$/.test(p) },
  { id: '[tenantSlug]/packages', match: (p) => /^\/demo-[^/]+-coach\/packages$/.test(p) },
  { id: '[tenantSlug]/purchases', match: (p) => /^\/demo-[^/]+-coach\/purchases$/.test(p) },
  { id: 'book/[slotId]', match: (p) => p.startsWith('/book/') },
  // 活動報名（學員端公開頁與報名後的個人頁）
  {
    id: '[tenantSlug]/events/[code]',
    match: (p) => /^\/demo-[^/]+-coach\/events\/[^/]+$/.test(p),
  },
  {
    id: '[tenantSlug]/events/[code]/s/[token]',
    match: (p) => /^\/demo-[^/]+-coach\/events\/[^/]+\/s\/[^/]+$/.test(p),
  },
  { id: '(platform)/platform/dashboard', match: (p) => p === '/platform/dashboard' },
  { id: '(platform)/platform/tenants', match: (p) => p === '/platform/tenants' },
  {
    id: '(platform)/platform/tenants/[tenantId]',
    match: (p) => /^\/platform\/tenants\/[^/]+$/.test(p) && p !== '/platform/tenants',
  },
  { id: '(platform)/platform/bookings', match: (p) => p === '/platform/bookings' },
  { id: '(platform)/platform/account', match: (p) => p === '/platform/account' },
]

export function routeIdsForPaths(paths) {
  const hit = new Set()
  for (const p of paths) {
    for (const r of ALL_ROUTES) if (r.match(p)) hit.add(r.id)
  }
  return hit
}
