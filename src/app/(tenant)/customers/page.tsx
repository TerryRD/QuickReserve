import Link from 'next/link'
import { Search, Users } from 'lucide-react'
import { requireTenantMember } from '@/lib/auth/get-session'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { readAllPages } from '@/lib/supabase/read-all'
import { SectionHead } from '@/components/ui/section-head'
import { EmptyState } from '@/components/ui/empty-state'
import { cn } from '@/lib/utils'
import {
  formatTaipeiDate,
  formatTaipeiMonthDayTime,
  formatTaipeiShortMonthDayTime,
  taipeiDateKey,
} from '@/lib/taipei-time'
import CustomerRow, {
  type CustomerDrawerData,
  type CustomerRowData,
  type DrawerBooking,
  type DrawerPackage,
} from './customer-row'
import type { StatusType } from '@/components/ui/badge'

type StatusFilter = 'all' | 'active' | 'blocked'

const STATUS_TABS: { key: StatusFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'active', label: '啟用' },
  { key: 'blocked', label: '封鎖' },
]

/** 學員抽屜「近期預約」最多顯示幾筆 */
const RECENT_BOOKINGS_LIMIT = 10

const ALLOWED_BOOKING_STATUSES = new Set<StatusType>([
  'pending',
  'confirmed',
  'cancelled',
  'completed',
  'no_show',
])

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: StatusFilter }>
}) {
  const session = await requireTenantMember()
  const supabase = await createSupabaseServerClient()
  const { q: rawQ, status: rawStatus } = await searchParams
  const q = (rawQ ?? '').trim()
  const status: StatusFilter = rawStatus === 'active' || rawStatus === 'blocked' ? rawStatus : 'all'

  // 1) Tenant customers + nested customer profile
  const { data: customerRows, error: customersError } = await supabase
    .from('tenant_customers')
    .select('customer_id, is_blocked, created_at, customers(id, display_name, phone)')
    .eq('tenant_id', session.tenantId)
    .order('created_at', { ascending: false })
  // 讀取失敗要擋下（整頁顯示讀取失敗），不可顯示成「沒有學員」
  if (customersError) {
    console.error('[customers] 讀取學員失敗', customersError)
    throw new Error('讀取學員失敗')
  }

  // 2) 預約數、最後上課、近期預約：由資料庫加總（20261205100200_booking_aggregates.sql），
  //    不把整個團隊的預約讀回來數（一次最多回 1000 筆，團隊預約一多就會少算）。
  //    函式回一人一列（明細每人最多 RECENT_BOOKINGS_LIMIT 列），人數仍可能超過 1000，所以分頁讀到底。
  //    讀取失敗（含資料庫還沒有函式）就丟錯，不顯示每位學員 0 筆預約。
  const [bookingStats, recentBookings] = await Promise.all([
    readAllPages(
      (from, to) =>
        supabase
          .rpc('tenant_customer_booking_stats', { p_tenant_id: session.tenantId })
          .order('customer_id')
          .range(from, to),
      bookingsReadFailed,
    ),
    readAllPages(
      (from, to) =>
        supabase
          .rpc('tenant_customer_recent_bookings', {
            p_tenant_id: session.tenantId,
            p_limit: RECENT_BOOKINGS_LIMIT,
          })
          .order('customer_id')
          .order('rn')
          .range(from, to),
      bookingsReadFailed,
    ),
  ])

  // 3) Active package purchases (single tenant-wide fetch)
  //    補堂：origin = 'makeup'（20261203100200 的 refund_class 寫入），source_booking_id 指向被退回的那筆預約
  const { data: purchases, error: purchasesError } = await supabase
    .from('customer_purchases')
    .select(
      'id, customer_id, classes_total, classes_used, expires_at, origin, service_packages(name), services(name), source_booking:bookings!customer_purchases_source_booking_id_fkey(availability_slots(start_at))',
    )
    .eq('tenant_id', session.tenantId)
    .eq('approval_status', 'confirmed')
  if (purchasesError) {
    console.error('[customers] 讀取堂數失敗', purchasesError)
    throw new Error('讀取堂數失敗')
  }

  const statsByCustomer = new Map(bookingStats.map((b) => [b.customer_id, b]))
  // 已依學員、名次（上課時間新到舊）排好
  type RecentBooking = (typeof recentBookings)[number]
  const recentByCustomer = new Map<string, RecentBooking[]>()
  for (const b of recentBookings) {
    const list = recentByCustomer.get(b.customer_id) ?? []
    list.push(b)
    recentByCustomer.set(b.customer_id, list)
  }

  // Group active purchases per customer
  type PurchaseRecord = {
    id: string
    customer_id: string
    classes_total: number
    classes_used: number
    expires_at: string | null
    origin: string
    service_packages: { name: string } | null
    services: { name: string } | null
    source_booking: { availability_slots: { start_at: string } | null } | null
  }
  const purchasesByCustomer = new Map<string, PurchaseRecord[]>()
  for (const p of (purchases ?? []) as unknown as PurchaseRecord[]) {
    const list = purchasesByCustomer.get(p.customer_id) ?? []
    list.push(p)
    purchasesByCustomer.set(p.customer_id, list)
  }

  // Build per-customer view-model
  const rows = customerRows ?? []
  const enriched = rows
    .map((r) => {
      const c = r.customers as {
        id: string
        display_name: string | null
        phone: string | null
      } | null
      if (!c) return null

      const displayName = c.display_name ?? '匿名學員'
      const phone = c.phone ?? null
      const isBlocked = r.is_blocked ?? false
      const stats = statsByCustomer.get(c.id)
      const custPurchases = purchasesByCustomer.get(c.id) ?? []

      const totalBookings = stats?.total_bookings ?? 0
      // remaining classes = sum of (total - used) for active purchases
      const remainingClasses = custPurchases.reduce(
        (sum, p) => sum + Math.max(0, p.classes_total - p.classes_used),
        0,
      )

      // 最後上課＝所有預約裡最晚的上課時間（讀不到時段用建立時間），由資料庫算好
      const lastSeenIso = stats?.last_seen_at ?? null
      const lastSeenLabel = lastSeenIso ? formatTaipeiDate(lastSeenIso).slice(5) : null

      const rowData: CustomerRowData = {
        customerId: c.id,
        displayName,
        phone,
        isBlocked,
        totalBookings,
        remainingClasses,
        lastSeenLabel,
      }

      // 抽屜「近期預約」：資料庫已依上課時間新到舊（讀不到時段用建立時間）排好、取前 RECENT_BOOKINGS_LIMIT 筆
      const drawerBookings: DrawerBooking[] = (recentByCustomer.get(c.id) ?? []).map((b) => {
        const startAtLabel = formatTaipeiMonthDayTime(b.start_at ?? b.created_at)
        const bookingStatus = (
          ALLOWED_BOOKING_STATUSES.has(b.status as StatusType)
            ? (b.status as StatusType)
            : 'pending'
        ) as StatusType
        return {
          id: b.booking_id,
          serviceName: b.service_name ?? '—',
          startAtLabel,
          status: bookingStatus,
        }
      })

      const drawerPackages: DrawerPackage[] = custPurchases
        .map((p) => {
          const total = p.classes_total ?? 0
          const used = p.classes_used ?? 0
          const remaining = Math.max(0, total - used)
          const expiresLabel = p.expires_at ? taipeiDateKey(p.expires_at) : '無期限'
          if (p.origin === 'makeup') {
            // 補堂（示意圖 M6）：「補堂 1 堂」＋服務、到期日，來源是哪一堂的退回
            const sourceStart = p.source_booking?.availability_slots?.start_at ?? null
            return {
              id: p.id,
              name: `補堂 ${total} 堂`,
              remaining,
              total,
              expiresLabel,
              serviceName: p.services?.name ?? null,
              sourceLabel: sourceStart
                ? `來源：${formatTaipeiShortMonthDayTime(sourceStart)} 的退回`
                : null,
            }
          }
          const pkgName =
            p.service_packages?.name ??
            (p.services?.name ? `${p.services.name} · ${total} 堂` : `${total} 堂課`)
          return {
            id: p.id,
            name: pkgName,
            remaining,
            total,
            expiresLabel,
          }
        })
        .sort((a, b) => b.remaining - a.remaining)

      const drawerData: CustomerDrawerData = {
        bookings: drawerBookings,
        packages: drawerPackages,
      }

      return { row: rowData, drawer: drawerData }
    })
    .filter((x): x is { row: CustomerRowData; drawer: CustomerDrawerData } => Boolean(x))

  // Apply search + status filter
  const filtered = enriched.filter(({ row }) => {
    const matchQ =
      !q || row.displayName.toLowerCase().includes(q.toLowerCase()) || (row.phone ?? '').includes(q)
    const matchStatus =
      status === 'all' ? true : status === 'blocked' ? row.isBlocked : !row.isBlocked
    return matchQ && matchStatus
  })

  const counts = {
    all: enriched.length,
    active: enriched.filter((e) => !e.row.isBlocked).length,
    blocked: enriched.filter((e) => e.row.isBlocked).length,
  }

  return (
    <div className="space-y-6">
      <SectionHead
        kicker="CUSTOMERS · 學員管理"
        title="學員"
        eng="CUSTOMERS"
        hint="所有預約過您服務的學員。點開查看預約紀錄與剩餘堂數。"
      />

      {/* Search row */}
      <form method="GET" className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-[480px]">
          <Search
            className="pointer-events-none absolute left-4 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            type="search"
            name="q"
            defaultValue={q}
            placeholder="搜尋名字 / 電話…"
            className="font-cjk h-11 w-full rounded-full border-[1.5px] border-border bg-card pl-10 pr-4 text-sm text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none focus:ring-3 focus:ring-ring/40"
          />
        </div>
        {status !== 'all' && <input type="hidden" name="status" value={status} />}
        <button
          type="submit"
          className="font-mono rounded-full bg-primary px-4 py-2 text-[11px] uppercase tracking-[0.15em] text-primary-foreground transition hover:opacity-90"
        >
          SEARCH
        </button>
        {q && (
          <Link
            href={{
              pathname: '/customers',
              query: status !== 'all' ? { status } : {},
            }}
            className="font-mono inline-flex items-center rounded-full border border-border bg-card px-4 py-2 text-[11px] uppercase tracking-[0.15em] text-muted-foreground transition hover:text-foreground"
          >
            CLEAR
          </Link>
        )}
      </form>

      {/* Filter chips */}
      <div className="flex flex-wrap gap-2">
        {STATUS_TABS.map((tab) => {
          const isActive = status === tab.key
          const href = {
            pathname: '/customers',
            query: {
              ...(q && { q }),
              ...(tab.key !== 'all' && { status: tab.key }),
            },
          }
          return (
            <Link
              key={tab.key}
              href={href}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'font-mono inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[10px] uppercase tracking-[0.18em] transition',
                isActive
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground',
              )}
            >
              {tab.label}
              <span
                className={cn(
                  'rounded-full px-1.5 text-[9px] tabular-nums',
                  isActive
                    ? 'bg-primary-foreground/15 text-primary-foreground'
                    : 'bg-muted text-foreground',
                )}
              >
                {counts[tab.key]}
              </span>
            </Link>
          )
        })}
      </div>

      {enriched.length === 0 ? (
        <EmptyState
          icon={<Users className="size-5" />}
          title="NO CUSTOMERS"
          hint="學員透過您的公開連結預約後會顯示在此"
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Search className="size-5" />}
          title="NO MATCH"
          hint={q ? `找不到符合「${q}」的學員` : '沒有符合條件的學員'}
        />
      ) : (
        <>
          {/* List column header (desktop) */}
          <div className="hidden items-center gap-4 px-5 sm:flex">
            <div className="size-11" aria-hidden />
            <div className="font-mono flex-1 text-[10px] uppercase tracking-[0.15em] text-muted-foreground">
              NAME / PHONE
            </div>
            <div className="font-mono w-[60px] text-right text-[10px] uppercase tracking-[0.15em] text-muted-foreground">
              BOOKINGS
            </div>
            <div className="font-mono w-[70px] text-right text-[10px] uppercase tracking-[0.15em] text-muted-foreground">
              BALANCE
            </div>
            <div className="font-mono hidden w-[88px] text-right text-[10px] uppercase tracking-[0.15em] text-muted-foreground lg:block">
              LAST SEEN
            </div>
            <div className="size-3.5" aria-hidden />
          </div>

          <div className="flex flex-col gap-2">
            {filtered.map(({ row, drawer }) => (
              <CustomerRow key={row.customerId} row={row} drawer={drawer} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

/** 預約數、近期預約讀取失敗：記錄原因，整頁顯示讀取失敗 */
function bookingsReadFailed(error: unknown): Error {
  console.error('[customers] 讀取預約失敗', error)
  return new Error('讀取預約失敗')
}
