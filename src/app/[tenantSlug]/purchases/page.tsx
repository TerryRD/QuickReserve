// 學員的購課紀錄：只負責查資料（畫面在 purchases-view.tsx）。
import { notFound } from 'next/navigation'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requireSession } from '@/lib/auth/get-session'
import { getTenantBySlug } from '@/lib/auth/get-tenant-context'
import { isMakeupPurchase, purchaseDisplayName } from './purchase-display'
import { PurchasesView, type PurchaseRowView } from './purchases-view'

type PurchaseRow = {
  id: string
  origin: string | null
  source_booking_id: string | null
  classes_total: number
  classes_used: number
  expires_at: string | null
  approval_status: string
  rejected_reason: string | null
  created_at: string
  services: { name: string } | null
  service_packages: { name: string } | null
}

type SourceBookingRow = {
  id: string
  services: { name: string } | null
  availability_slots: { start_at: string } | null
}

export default async function MyPurchasesPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>
}) {
  const session = await requireSession()
  const { tenantSlug } = await params
  const tenant = await getTenantBySlug(tenantSlug)
  if (!tenant) notFound()

  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase
    .from('customer_purchases')
    .select(
      'id, origin, source_booking_id, classes_total, classes_used, expires_at, approval_status, rejected_reason, created_at, services(name), service_packages(name)',
    )
    .eq('customer_id', session.userId)
    .eq('tenant_id', tenant.id)
    .order('created_at', { ascending: false })

  const tenantView = { name: tenant.name, slug: tenantSlug }
  const now = new Date()
  // 讀取失敗顯示失敗，不當成沒有紀錄
  if (error || !data) {
    console.error('[purchases] 讀取購課紀錄失敗', error)
    return <PurchasesView tenant={tenantView} purchases="error" now={now} />
  }
  const rows = data as unknown as PurchaseRow[]

  // 補堂的來源預約（上課時間、服務名稱）；讀不到時只少了時間，仍可連過去
  const sourceIds = [
    ...new Set(
      rows
        .filter((r) => isMakeupPurchase(r.origin) && r.source_booking_id)
        .map((r) => r.source_booking_id!),
    ),
  ]
  const sources = new Map<string, { startAt: string | null; serviceName: string | null }>()
  if (sourceIds.length > 0) {
    const { data: sourceRows, error: sourceError } = await supabase
      .from('bookings')
      .select('id, services(name), availability_slots(start_at)')
      .in('id', sourceIds)
      .eq('customer_id', session.userId)
    if (sourceError) console.error('[purchases] 讀取補堂來源預約失敗', sourceError)
    for (const s of (sourceRows ?? []) as unknown as SourceBookingRow[]) {
      sources.set(s.id, {
        startAt: s.availability_slots?.start_at ?? null,
        serviceName: s.services?.name ?? null,
      })
    }
  }

  const purchases: PurchaseRowView[] = rows.map((r) => ({
    id: r.id,
    name: purchaseDisplayName(r),
    serviceName: r.services?.name ?? null,
    approvalStatus: r.approval_status,
    classesTotal: r.classes_total,
    classesUsed: r.classes_used,
    expiresAt: r.expires_at,
    rejectedReason: r.rejected_reason,
    createdAt: r.created_at,
    makeup: isMakeupPurchase(r.origin)
      ? {
          sourceBookingId: r.source_booking_id,
          source: r.source_booking_id ? (sources.get(r.source_booking_id) ?? null) : null,
        }
      : null,
  }))

  return <PurchasesView tenant={tenantView} purchases={purchases} now={now} />
}
