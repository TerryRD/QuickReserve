import { notFound, redirect } from 'next/navigation'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { getSession } from '@/lib/auth/get-session'
import { findActivePurchaseForBooking } from '@/lib/purchases-server'
import { isActivePurchase, type CustomerPurchase } from '@/lib/purchases'
import { isSlotBookable } from '@/lib/public-slots'
import { RescheduleBlockedNotice } from '@/components/booking/reschedule-banner'
import { loadOwnBookingActionView } from '@/app/(customer)/my-bookings/customer-booking-data'
import { rescheduleGuardNotice } from '@/app/(customer)/my-bookings/customer-booking-rules'
import {
  ALREADY_BOOKED_NOTICE,
  BookConfirmView,
  BookNoBalanceView,
  EVENT_BLOCKED_NOTICE,
  LOAD_FAILED_NOTICE,
  SlotNotice,
  UNAVAILABLE_NOTICE,
} from './book-confirm-view'
import { allExpiredHint, buildPurchaseOptions, slotEventBlockState } from './book-text'

type ActivePurchaseRow = CustomerPurchase & {
  origin: string | null
  service_packages: { name: string } | null
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function BookConfirmPage({
  params,
  searchParams,
}: {
  params: Promise<{ slotId: string }>
  searchParams: Promise<{ reschedule?: string }>
}) {
  const { slotId } = await params
  const { reschedule: rescheduleFrom } = await searchParams
  const supabase = await createSupabaseServerClient()

  const { data: slot } = await supabase
    .from('availability_slots')
    .select(
      'id, start_at, end_at, status, service_id, tenants(name, slug), services(name, duration_minutes, price, cancel_deadline_hours, max_capacity)',
    )
    .eq('id', slotId)
    .maybeSingle()
  if (!slot) notFound()

  const slotTenant = slot.tenants as { slug: string } | null
  const slotTenantSlug = slotTenant?.slug ?? null
  // 提示卡「回教練頁」帶上服務與改期參數：改期中時段被約走了，回去改選仍要留在改期模式
  const noticeBack = { serviceId: slot.service_id, rescheduleFrom: rescheduleFrom ?? null }

  // 已登入時先查本人是否已預約這個時段（含已額滿的時段）；查詢失敗就擋下，不當成沒預約
  const session = await getSession()
  if (session) {
    const { data: ownBookings, error: ownBookingsError } = await supabase
      .from('bookings')
      .select('id')
      .eq('slot_id', slotId)
      .eq('customer_id', session.userId)
      .neq('status', 'cancelled')
      .limit(1)
    if (ownBookingsError) {
      return <SlotNotice {...LOAD_FAILED_NOTICE} tenantSlug={slotTenantSlug} {...noticeBack} />
    }
    if (ownBookings && ownBookings.length > 0) {
      return (
        <SlotNotice
          {...ALREADY_BOOKED_NOTICE}
          tenantSlug={slotTenantSlug}
          {...noticeBack}
          showMyBookingsLink
        />
      )
    }
  }

  // 沒人預約（available）或有人預約但未額滿（pending）才可能還能約；其他狀態直接擋下
  if (slot.status !== 'available' && slot.status !== 'pending') {
    return <SlotNotice {...UNAVAILABLE_NOTICE} tenantSlug={slotTenantSlug} {...noticeBack} />
  }

  // 已佔名額由資料庫函式算（學員讀不到別人的預約）；讀不到就擋下，不當成可預約、也不當成 0 人
  const slotService = slot.services as { max_capacity: number } | null
  const { data: taken, error: takenError } = await supabase.rpc('slot_taken_count', {
    p_slot_id: slotId,
  })
  const maxCapacity = slotService?.max_capacity
  if (takenError || typeof taken !== 'number' || typeof maxCapacity !== 'number') {
    return <SlotNotice {...LOAD_FAILED_NOTICE} tenantSlug={slotTenantSlug} {...noticeBack} />
  }
  if (!isSlotBookable({ status: slot.status, taken, maxCapacity })) {
    return <SlotNotice {...UNAVAILABLE_NOTICE} tenantSlug={slotTenantSlug} {...noticeBack} />
  }

  // 帶活動的教練在活動期間的時段不開放預約（規格 §13.1）；沒登入的人也直接看到說明，不先導去登入。
  // 一般預約與改期都一樣。讀不到就擋下，不當成沒被擋（例外見 slotEventBlockState）
  const eventBlock = slotEventBlockState(
    await supabase.rpc('slot_blocked_by_event', { p_slot_id: slotId }),
  )
  if (eventBlock === 'load_failed') {
    return <SlotNotice {...LOAD_FAILED_NOTICE} tenantSlug={slotTenantSlug} {...noticeBack} />
  }
  if (eventBlock === 'blocked') {
    return <SlotNotice {...EVENT_BLOCKED_NOTICE} tenantSlug={slotTenantSlug} {...noticeBack} />
  }

  if (!session) {
    // 登入後回到同一個確認頁；改期中要連 reschedule 一起帶回，否則會變成一般預約
    const bookPath = `/book/${slotId}${rescheduleFrom ? `?reschedule=${encodeURIComponent(rescheduleFrom)}` : ''}`
    redirect(`/login?redirect=${encodeURIComponent(bookPath)}`)
  }

  const tenant = slot.tenants as { name: string; slug: string } | null
  const service = slot.services as {
    name: string
    duration_minutes: number
    price: number | null
    cancel_deadline_hours: number
  } | null
  const tenantSlug = tenant?.slug ?? ''

  // 改期模式：原預約不能自己改期時，一進來就說明並帶回明細頁，不讓學員白選時段（計畫任務 21 Step 3）
  if (rescheduleFrom) {
    const guard = rescheduleGuardNotice(
      rescheduleFrom,
      UUID_PATTERN.test(rescheduleFrom)
        ? await loadOwnBookingActionView(supabase, session.userId, rescheduleFrom, new Date())
        : 'not_found',
    )
    if (guard) return <RescheduleBlockedNotice {...guard} />
  }

  // 沒有可用的堂數 → 請學員先購買。只限一般預約：改期沿用原預約的堂數（資料庫的改期函式不會再扣一堂），
  // 剩餘堂數是 0 也能改期，所以改期模式不做這道檢查（上面已確認原預約可以改期）。
  if (!rescheduleFrom) {
    const activePurchase = await findActivePurchaseForBooking(
      supabase,
      session.userId,
      slot.service_id,
    )
    if (!activePurchase) {
      return (
        <BookNoBalanceView
          tenant={tenant ? { name: tenant.name, slug: tenant.slug } : null}
          serviceName={service?.name ?? null}
        />
      )
    }
  }

  // Fetch all active purchases (with package name) for visual radio list
  const { data: rawPurchases, error: purchasesError } = await supabase
    .from('customer_purchases')
    .select(
      'id, origin, approval_status, classes_total, classes_used, expires_at, service_packages(name)',
    )
    .eq('customer_id', session.userId)
    .eq('service_id', slot.service_id)
    .eq('approval_status', 'confirmed')
    .order('expires_at', { ascending: true, nullsFirst: false })
  // 讀不到堂數清單就擋下，不當成沒有堂數
  if (purchasesError || !rawPurchases) {
    console.error('[book] 讀取堂數失敗', purchasesError)
    return <SlotNotice {...LOAD_FAILED_NOTICE} tenantSlug={slotTenantSlug} {...noticeBack} />
  }

  const now = new Date()
  const activePurchases: ActivePurchaseRow[] = (rawPurchases as ActivePurchaseRow[]).filter((p) =>
    isActivePurchase(p, now),
  )
  // 到期日早於上課時間的那筆不能選（示意圖 M5）；改期沿用原預約的堂數，不用選
  const { options, defaultPurchaseId } = buildPurchaseOptions(activePurchases, slot.start_at)
  const expiredNotice =
    !rescheduleFrom && defaultPurchaseId === null
      ? {
          hint: allExpiredHint(options),
          otherSlotsHref: `/${tenantSlug}?service=${slot.service_id}`,
          packagesHref: `/${tenantSlug}/packages`,
        }
      : null

  return (
    <BookConfirmView
      slotId={slotId}
      tenant={tenant ? { name: tenant.name, slug: tenant.slug } : null}
      slot={{ startAt: slot.start_at, endAt: slot.end_at }}
      service={
        service
          ? {
              name: service.name,
              durationMinutes: service.duration_minutes,
              price: service.price,
              cancelDeadlineHours: service.cancel_deadline_hours ?? null,
            }
          : null
      }
      rescheduleFrom={rescheduleFrom ?? null}
      serviceId={slot.service_id}
      purchases={options}
      defaultPurchaseId={defaultPurchaseId}
      expiredNotice={expiredNotice}
    />
  )
}
