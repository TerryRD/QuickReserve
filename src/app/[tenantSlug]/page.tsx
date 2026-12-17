import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { format, parseISO } from 'date-fns'
import { zhTW } from 'date-fns/locale'
import { Mail, Phone, MessageCircle, MapPin, Star } from 'lucide-react'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { getTenantBySlug } from '@/lib/auth/get-tenant-context'
import { getSession } from '@/lib/auth/get-session'
import { getCoachMediaPublicUrl } from '@/lib/storage'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { sanitizeBioHtml } from '@/lib/sanitize'
import { formatTaipeiTime, taipeiDateKey } from '@/lib/taipei-time'
import { PrimaryCtaLink } from '@/components/ui/primary-cta'
import { SectionHead } from '@/components/ui/section-head'
import { VideoEmbed } from '@/components/public-page/video-embed'
import { RescheduleBanner, RescheduleBlockedNotice } from '@/components/booking/reschedule-banner'
import { loadOwnBookingActionView } from '@/app/(customer)/my-bookings/customer-booking-data'
import { rescheduleGuardNotice } from '@/app/(customer)/my-bookings/customer-booking-rules'
import { tenantPageHref } from './tenant-page-href'
import { PUBLIC_PAGE_DEFAULT_INTRO } from '@/app/book/[slotId]/book-text'
import { QRMark } from '@/components/brand/qr-mark'
import SlotPicker from './slot-picker'
import { EVENTS_ENABLED } from '@/lib/events/flags'
import PublicEventsSection from './events/_components/public-events-section'

type RescheduleBookingRow = {
  id: string
  status: string
  services: { name: string } | null
  availability_slots: { start_at: string } | null
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function deriveEngTitle(slug: string): string {
  // Use the slug as the English display title — uppercase, hyphens to spaces
  return slug.toUpperCase().replace(/-/g, ' ')
}

export default async function TenantPublicPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>
  searchParams: Promise<{ service?: string; date?: string; reschedule?: string }>
}) {
  const { tenantSlug } = await params
  const {
    service: selectedServiceId,
    date: selectedDate,
    reschedule: rescheduleFrom,
  } = await searchParams
  const tenant = await getTenantBySlug(tenantSlug)
  if (!tenant) notFound()
  // 自我介紹在輸出前一律再過濾一次：資料庫的內容不一定經過設定頁（Owner 可以直接寫入）
  const bioHtml = tenant.bio_html ? sanitizeBioHtml(tenant.bio_html) : ''

  if (tenant.status === 'suspended') {
    return (
      <main className="grid min-h-screen place-items-center bg-background p-8">
        <div className="max-w-md rounded-2xl border border-border bg-card p-10 text-center">
          <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
            暫停服務
          </div>
          <h2 className="font-display mt-4 text-2xl uppercase">服務暫停中</h2>
          <p className="font-cjk mt-2 text-sm text-muted-foreground">
            此教練目前不開放預約，請稍後再試。
          </p>
        </div>
      </main>
    )
  }

  const supabase = await createSupabaseServerClient()
  const [{ data: services }, { data: photoRows }, session, { data: rescheduleBookingRaw }] =
    await Promise.all([
      supabase
        .from('services')
        .select('id, name, description, duration_minutes, price')
        .eq('tenant_id', tenant.id)
        .eq('is_active', true)
        .order('display_order', { ascending: true })
        .order('name', { ascending: true }),
      supabase
        .from('tenant_photos')
        .select('id, storage_path, caption')
        .eq('tenant_id', tenant.id)
        .order('display_order', { ascending: true })
        .order('created_at', { ascending: true }),
      getSession(),
      rescheduleFrom
        ? supabase
            .from('bookings')
            .select('id, status, services(name), availability_slots(start_at)')
            .eq('id', rescheduleFrom)
            .maybeSingle()
        : Promise.resolve({ data: null as RescheduleBookingRow | null }),
    ])

  const rescheduleBooking = rescheduleBookingRaw as RescheduleBookingRow | null

  // 改期模式：原預約不能自己改期時（過了取消期限、團班人數剛好…），一進來就說明並帶回明細頁，
  // 不讓學員白選時段（計畫任務 21 Step 3）。未登入時讀不到預約，照原本不顯示改期提示。
  if (rescheduleFrom && session) {
    const guard = rescheduleGuardNotice(
      rescheduleFrom,
      UUID_PATTERN.test(rescheduleFrom)
        ? await loadOwnBookingActionView(supabase, session.userId, rescheduleFrom, new Date())
        : 'not_found',
    )
    if (guard) return <RescheduleBlockedNotice {...guard} />
  }
  const photos = (photoRows ?? []).map((p) => ({
    id: p.id,
    public_url: getCoachMediaPublicUrl(p.storage_path),
    caption: p.caption,
  }))
  // 登入／註冊後回到同一個畫面（含改期模式），不可只回 /{tenantSlug}
  const returnPath = tenantPageHref(tenantSlug, {
    service: selectedServiceId,
    date: selectedDate,
    reschedule: rescheduleFrom,
  })
  const activeServiceId = selectedServiceId ?? services?.[0]?.id ?? null
  const activeService = services?.find((s) => s.id === activeServiceId) ?? services?.[0] ?? null
  const dateStr = selectedDate ?? taipeiDateKey(new Date())

  return (
    <div className="min-h-screen bg-background">
      <main className="mx-auto max-w-[1200px]">
        {/* HERO */}
        <section className="px-5 py-12 sm:px-10 sm:py-16 lg:px-[72px] lg:py-20">
          {/* Badge + meta */}
          <div className="mb-6 flex flex-wrap items-center gap-2 sm:mb-8">
            <Badge variant="yellow" icon={<Star className="size-3" />}>
              COACH
            </Badge>
            <span className="font-mono text-[11px] tracking-[0.12em] text-muted-foreground">
              {[
                tenant.established_year ? `EST ${tenant.established_year}` : null,
                tenant.years_exp != null ? `${tenant.years_exp} YRS` : null,
                tenant.city,
                `/${tenant.slug}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>

          {/* Big English display title (derived from slug) + accent dot */}
          <h1 className="font-display text-[60px] uppercase leading-[0.9] tracking-tight sm:text-[92px] lg:text-[128px]">
            {deriveEngTitle(tenant.slug)}
            <span
              aria-hidden
              className="ml-3 inline-block size-3 rounded-full bg-accent align-baseline sm:size-4"
            />
          </h1>

          {/* 中文 display secondary title + mono COACH label */}
          <div className="mt-3 flex flex-wrap items-baseline gap-3.5 sm:mt-4">
            <span className="font-display font-cjk text-[22px] font-black sm:text-[28px]">
              {tenant.name}
            </span>
            <span className="font-mono text-[11px] font-bold uppercase tracking-[0.15em] text-muted-foreground sm:text-[13px]">
              —— 教練 / COACH
            </span>
          </div>

          {/* Avatar + subtitle */}
          <div className="mt-7 flex max-w-[880px] flex-col items-start gap-5 sm:mt-10 sm:flex-row sm:items-center sm:gap-7">
            {tenant.avatar_url ? (
              <Image
                src={tenant.avatar_url}
                alt={tenant.name}
                width={104}
                height={104}
                className="size-[76px] shrink-0 rounded-full border border-border object-cover sm:size-[104px]"
              />
            ) : (
              <div className="font-display grid size-[76px] shrink-0 place-items-center rounded-full border border-border bg-secondary text-2xl sm:size-[104px] sm:text-3xl">
                {tenant.name.slice(0, 1)}
              </div>
            )}
            <p className="font-cjk text-base font-medium leading-relaxed sm:text-lg">
              {tenant.description?.trim() || PUBLIC_PAGE_DEFAULT_INTRO}
            </p>
          </div>

          {/* Contact pills */}
          {(tenant.contact_email ||
            tenant.contact_phone ||
            tenant.contact_line_id ||
            tenant.contact_note) && (
            <div className="mt-7 flex flex-wrap gap-2 sm:mt-8">
              {tenant.contact_email && (
                <a
                  href={`mailto:${tenant.contact_email}`}
                  className="font-mono inline-flex items-center gap-2 rounded-full bg-secondary px-3.5 py-2 text-xs font-medium hover:bg-muted"
                >
                  <Mail className="size-3" />
                  {tenant.contact_email}
                </a>
              )}
              {tenant.contact_phone && (
                <a
                  href={`tel:${tenant.contact_phone}`}
                  className="font-mono inline-flex items-center gap-2 rounded-full bg-secondary px-3.5 py-2 text-xs font-medium hover:bg-muted"
                >
                  <Phone className="size-3" />
                  {tenant.contact_phone}
                </a>
              )}
              {tenant.contact_line_id && (
                <span className="font-mono inline-flex items-center gap-2 rounded-full bg-secondary px-3.5 py-2 text-xs font-medium">
                  <MessageCircle className="size-3" />
                  LINE {tenant.contact_line_id}
                </span>
              )}
              {tenant.contact_note && (
                <span className="font-mono inline-flex items-center gap-2 rounded-full bg-secondary px-3.5 py-2 text-xs font-medium">
                  <MapPin className="size-3" />
                  {tenant.contact_note}
                </span>
              )}
            </div>
          )}

          {/* Auth CTA — only for visitors */}
          {!session && (
            <div className="mt-9 flex flex-wrap items-center gap-3">
              <PrimaryCtaLink href={`/login?redirect=${encodeURIComponent(returnPath)}`} size="lg">
                登入預約
              </PrimaryCtaLink>
              <Link
                href={`/signup?redirect=${encodeURIComponent(returnPath)}`}
                className={cn(buttonVariants({ variant: 'pill-outline', size: 'xl' }))}
              >
                建立帳號
              </Link>
              <span className="font-mono text-[10.5px] tracking-[0.12em] text-muted-foreground">
                訪客可瀏覽 · 預約需登入
              </span>
            </div>
          )}
        </section>

        {rescheduleFrom && rescheduleBooking?.availability_slots && rescheduleBooking.services && (
          <section className="border-t border-border px-5 py-5 sm:px-10 lg:px-[72px]">
            <RescheduleBanner
              originalSlotLabel={`${format(
                parseISO(taipeiDateKey(rescheduleBooking.availability_slots.start_at)),
                'M/d (E)',
                { locale: zhTW },
              )} ${formatTaipeiTime(rescheduleBooking.availability_slots.start_at)}`}
              serviceName={rescheduleBooking.services.name}
              exitHref={`/${tenantSlug}`}
            />
          </section>
        )}

        {/* BIO */}
        {bioHtml.trim() && (
          <section className="border-t border-border px-5 py-12 sm:px-10 sm:py-16 lg:px-[72px]">
            <div className="grid items-start gap-8 lg:grid-cols-[280px_1fr] lg:gap-12">
              <SectionHead kicker="ABOUT · 關於" title="關於我" eng="ABOUT" />
              <article
                className="font-cjk prose prose-sm max-w-[640px] prose-headings:font-display prose-a:text-foreground prose-strong:font-bold"
                dangerouslySetInnerHTML={{ __html: bioHtml }}
              />
            </div>
          </section>
        )}

        {/* VIDEO */}
        {tenant.intro_video_url && (
          <section className="px-5 py-12 sm:px-10 sm:py-16 lg:px-[72px]">
            <div className="grid items-start gap-8 lg:grid-cols-[280px_1fr] lg:gap-12">
              <SectionHead
                kicker="VIDEO · 介紹影片"
                title="介紹影片"
                eng=""
                hint="了解我的訓練風格"
              />
              <div className="max-w-[720px]">
                <VideoEmbed url={tenant.intro_video_url} />
              </div>
            </div>
          </section>
        )}

        {/* GALLERY */}
        {photos.length > 0 && (
          <section className="px-5 py-12 sm:px-10 sm:py-16 lg:px-[72px]">
            <SectionHead kicker="SPACE · 環境照片" title="環境" eng="SPACE" />
            <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
              {photos.map((p, i) => (
                <figure key={p.id} className="m-0 space-y-2">
                  <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-border">
                    <Image
                      src={p.public_url}
                      alt={p.caption ?? ''}
                      fill
                      sizes="(min-width: 768px) 33vw, (min-width: 640px) 50vw, 100vw"
                      className="object-cover"
                    />
                  </div>
                  {p.caption && (
                    <figcaption className="font-mono text-xs tracking-wider text-muted-foreground">
                      {String(i + 1).padStart(2, '0')} — {p.caption}
                    </figcaption>
                  )}
                </figure>
              ))}
            </div>
          </section>
        )}

        {/* EVENTS：活動功能沒開時不顯示、也不查活動 */}
        {EVENTS_ENABLED && (
          <Suspense fallback={null}>
            <PublicEventsSection tenantId={tenant.id} tenantSlug={tenant.slug} />
          </Suspense>
        )}

        {/* SERVICES */}
        {services && services.length > 0 && (
          <section
            id="services"
            className="mt-8 border-t border-border bg-muted px-5 py-12 sm:px-10 sm:py-16 lg:px-[72px]"
          >
            <SectionHead
              kicker="SECTION / 03"
              title="服務"
              eng="SERVICES"
              hint="選一個服務、再挑選時段。"
              right={
                <span className="font-mono text-[11px] tracking-[0.1em] text-muted-foreground">
                  {String(services.length).padStart(2, '0')} ITEMS
                </span>
              }
            />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {services.map((s, i) => {
                const isActive = s.id === activeServiceId
                return (
                  <Link
                    key={s.id}
                    href={tenantPageHref(tenantSlug, {
                      service: s.id,
                      date: selectedDate,
                      reschedule: rescheduleFrom,
                    })}
                    className={`group relative flex flex-col gap-3 rounded-2xl border bg-card p-6 transition-shadow ${
                      isActive
                        ? 'border-foreground ring-2 ring-foreground/10'
                        : 'border-border hover:shadow-[0_8px_24px_-18px_rgba(0,0,0,0.25)]'
                    }`}
                  >
                    <span
                      aria-hidden
                      className="font-display pointer-events-none absolute right-5 top-4 text-7xl leading-none opacity-10"
                    >
                      0{i + 1}
                    </span>
                    <div className="font-mono flex items-center gap-2 text-[10.5px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
                      <span className="h-0.5 w-3.5 rounded bg-accent" />
                      SERVICE / 0{i + 1}
                    </div>
                    <h3 className="font-display font-cjk text-[22px] font-black leading-tight">
                      {s.name}
                    </h3>
                    {s.description && (
                      <p className="font-cjk line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                        {s.description}
                      </p>
                    )}
                    <div className="mt-auto flex items-baseline justify-between border-t border-dashed border-border pt-3">
                      <span className="font-mono text-[11px] tracking-[0.08em] text-muted-foreground">
                        {s.duration_minutes} 分鐘
                      </span>
                      <span className="font-display border-b-[3px] border-accent pb-px text-[22px] leading-none">
                        NT$ {Number(s.price ?? 0).toLocaleString()}
                      </span>
                    </div>
                  </Link>
                )
              })}
            </div>
          </section>
        )}

        {/* SLOT PICKER */}
        {activeServiceId && activeService && (
          <section className="bg-muted px-5 pb-16 pt-8 sm:px-10 sm:pb-20 lg:px-[72px]">
            <SectionHead
              kicker="SECTION / 04"
              title="時段"
              eng="SLOTS"
              hint={`目前服務：${activeService.name} · ${activeService.duration_minutes} 分鐘 · NT$ ${Number(activeService.price ?? 0).toLocaleString()}`}
            />
            <div className="rounded-2xl border border-border bg-card p-5 sm:p-7">
              <Suspense fallback={null}>
                <SlotPicker
                  tenantSlug={tenantSlug}
                  tenantId={tenant.id}
                  serviceId={activeServiceId}
                  serviceName={activeService.name}
                  serviceDuration={activeService.duration_minutes}
                  servicePrice={Number(activeService.price ?? 0)}
                  initialDate={dateStr}
                  rescheduleFrom={rescheduleFrom ?? null}
                />
              </Suspense>
            </div>
          </section>
        )}
      </main>

      <footer className="border-t border-border px-5 py-8 sm:px-10 lg:px-[72px]">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <QRMark size={28} />
            <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
              QUICKRESERVE · 由 {tenant.name} 教練建立 · 2026
            </span>
          </div>
          <nav className="flex gap-5">
            <Link
              href={`/${tenantSlug}/packages`}
              className="font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground hover:text-foreground"
            >
              購買堂數
            </Link>
            <Link
              href="/my-bookings"
              className="font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground hover:text-foreground"
            >
              我的預約
            </Link>
            {!session && (
              <Link
                href={`/login?redirect=${encodeURIComponent(returnPath)}`}
                className="font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground hover:text-foreground"
              >
                登入
              </Link>
            )}
          </nav>
        </div>
      </footer>
    </div>
  )
}
