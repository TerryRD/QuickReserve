// src/app/api/cron/checkin-reminder/route.ts
//
// 由資料庫內排程每分鐘呼叫。排程端先用 public.checkin_reminder_due() 判斷這一輪有沒有東西要處理，
// 沒有就不呼叫這支路由（supabase/migrations/20261130160000_cron_gate_and_cleanup.sql）。
// ★ 這支路由多處理一種情況時（例如放寬時間窗、多一種掃描），那個函式的條件要一起改，否則會漏打。
import { NextResponse } from 'next/server'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { planCheckinReminders, type ReminderBooking } from '@/lib/checkin-reminder-plan'
import {
  notifyCheckinReminder,
  notifyCheckinMissingStudent,
  notifyCheckinMissingCoach,
} from '@/lib/notify-checkin'
import { rejectUnauthorizedCron } from '@/lib/cron-auth'
import { createCronBudget, settleWithin } from '@/lib/cron-budget'
import { fetchSentCheckinKeys, sentKey } from '@/lib/checkin-reminder-dedup'

/** 平台強制上限（秒）。必須比排程間隔（60 秒）短，上一輪才一定會在下一輪之前結束。 */
export const maxDuration = 30
/** 路由自己的總時限：到了就停，沒做完的下一輪補（提醒有查重、標未出席會往回掃）。 */
const TOTAL_BUDGET_MS = 25_000

/** 同一台主機上一輪還在跑的記號。跨主機不保證；主要的保證是上面的總時限。 */
let running = false

type Row = {
  id: string
  slot_id: string
  customer_id: string
  tenant_id: string
  status: string
  checked_in_at: string | null
  customers: { display_name: string | null } | null
  services: { name: string } | null
  tenants: { checkin_reminder_minutes: number | null } | null
  availability_slots: { start_at: string; tenant_members: { user_id: string | null } | null } | null
}

export async function GET(request: Request) {
  const unauthorized = rejectUnauthorizedCron(request)
  if (unauthorized) return unauthorized
  if (running) {
    return NextResponse.json({ skipped: true, reason: 'previous_run_in_progress' })
  }
  running = true
  try {
    return await run()
  } finally {
    running = false
  }
}

async function run(): Promise<NextResponse> {
  const budget = createCronBudget(TOTAL_BUDGET_MS)
  const admin = createSupabaseAdminClient()
  const now = new Date()
  const from = new Date(now.getTime() - 2 * 3600 * 1000).toISOString()
  const to = new Date(now.getTime() + 3 * 3600 * 1000).toISOString() // +3h must cover the max reminder lead (tenants.checkin_reminder_minutes is DB-capped at 180)

  const { data, error } = await admin
    .from('bookings')
    .select(
      'id, slot_id, customer_id, tenant_id, status, checked_in_at, customers(display_name), services(name), tenants(checkin_reminder_minutes), availability_slots!inner(start_at, tenant_members(user_id))',
    )
    .eq('status', 'confirmed')
    .is('checked_in_at', null)
    .gte('availability_slots.start_at', from)
    .lte('availability_slots.start_at', to)
    .abortSignal(budget.signal())
  if (error) {
    if (budget.expired()) return timedOutResponse('scan', now)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const rows = (data ?? []) as unknown as Row[]
  const byId = new Map(rows.map((r) => [r.id, r]))

  const planned = planCheckinReminders(
    now,
    rows.map<ReminderBooking>((r) => ({
      bookingId: r.id,
      slotId: r.slot_id,
      startAt: r.availability_slots!.start_at,
      checkedInAt: r.checked_in_at,
      status: r.status,
      reminderLeadMin: r.tenants?.checkin_reminder_minutes ?? null,
    })),
  )

  const missingBySlot = new Map<string, Row[]>()
  for (const action of planned) {
    if (action.kind !== 'missing') continue
    const r = byId.get(action.bookingId)
    if (!r || !r.availability_slots) continue
    const arr = missingBySlot.get(r.slot_id) ?? []
    arr.push(r)
    missingBySlot.set(r.slot_id, arr)
  }

  // Resolve tenant owner(s) for all slots with missing check-ins in one batched query.
  // Each slot then notifies the slot's coach + tenant owner(s), deduped (coach==owner sends only once).
  const tenantIds = [...new Set([...missingBySlot.values()].map((rows) => rows[0]!.tenant_id))]
  const ownersByTenant = new Map<string, string[]>()
  if (tenantIds.length > 0) {
    const { data: ownerRows } = await admin
      .from('tenant_members')
      .select('tenant_id, user_id')
      .eq('role', 'owner')
      .eq('status', 'active')
      .in('tenant_id', tenantIds)
      .abortSignal(budget.signal())
    for (const row of ownerRows ?? []) {
      if (!row.user_id) continue
      const list = ownersByTenant.get(row.tenant_id) ?? []
      list.push(row.user_id)
      ownersByTenant.set(row.tenant_id, list)
    }
  }

  // 查重：一句查詢撈完這一輪相關的通知紀錄。
  // 查不到可信結果（null）時當成都沒發過、照常送出——pushToUser 自己還會逐筆查重，不會重複發，也不會漏發。
  const relatedIds = [...planned.map((p) => p.bookingId), ...missingBySlot.keys()]
  const sent =
    relatedIds.length > 0
      ? await fetchSentCheckinKeys(admin, relatedIds, budget.signal())
      : new Set<string>()
  const dedupFallback = sent === null
  const alreadySent = (userId: string, type: string, relatedId: string, scheduledFor: string) =>
    sent !== null && sent.has(sentKey({ userId, type, relatedId, scheduledFor }))

  const pending: Promise<void>[] = []
  let reminders = 0
  let missingStudents = 0
  let skippedAlreadySent = 0

  for (const action of planned) {
    const r = byId.get(action.bookingId)
    if (!r || !r.availability_slots) continue
    const svcName = r.services?.name ?? '課程'
    const startAt = r.availability_slots.start_at
    // checkin_reminder / checkin_missing are intentionally not gated by notification_preferences in v1 (always sent)
    if (action.kind === 'reminder') {
      if (alreadySent(r.customer_id, 'checkin_reminder', r.id, startAt)) {
        skippedAlreadySent++
        continue
      }
      pending.push(notifyCheckinReminder(r.customer_id, svcName, startAt, r.id))
      reminders++
    } else {
      // student gets an individual nudge; coach notification is batched per slot below
      if (alreadySent(r.customer_id, 'checkin_missing', r.id, startAt)) {
        skippedAlreadySent++
        continue
      }
      pending.push(notifyCheckinMissingStudent(r.customer_id, svcName, startAt, r.id))
      missingStudents++
    }
  }

  let coachAlerts = 0
  for (const [slotId, slotRows] of missingBySlot) {
    const first = slotRows[0]!
    const coachUserId = first.availability_slots?.tenant_members?.user_id ?? null
    const ownerUserIds = ownersByTenant.get(first.tenant_id) ?? []

    // Build a deduped set of target user ids: coach + all active owners for the tenant.
    const targets = new Set<string>()
    if (coachUserId) targets.add(coachUserId)
    for (const uid of ownerUserIds) targets.add(uid)
    if (targets.size === 0) continue

    const names = slotRows.map((r) => r.customers?.display_name ?? '學員')
    const svcName = first.services?.name ?? '課程'
    const startAt = first.availability_slots!.start_at
    let notified = false
    for (const targetUserId of targets) {
      if (alreadySent(targetUserId, 'checkin_missing', slotId, startAt)) {
        skippedAlreadySent++
        continue
      }
      pending.push(notifyCheckinMissingCoach(targetUserId, svcName, startAt, slotId, names))
      notified = true
    }
    if (notified) coachAlerts++
  }

  const counts = {
    scanned: rows.length,
    reminders,
    missingStudents,
    coachAlerts,
    skippedAlreadySent,
    dedupFallback,
  }

  // 送通知最多等到總時限。超時就停：還沒記錄的下一輪會再送（有查重，不會漏）。
  const notifyResult = await settleWithin(Promise.all(pending), budget.remainingMs())
  if (notifyResult.timedOut) return timedOutResponse('notify', now, counts)
  if (budget.expired()) return timedOutResponse('no_show', now, counts)

  // No-show sweep: confirmed + not-checked-in + slot already ended -> mark no_show.
  // 交給資料庫函式處理，同一交易寫入歷程（booking.no_show）；不再直接改 bookings 表。
  const { data: noShowMarked, error: nsErr } = await admin
    .rpc('mark_no_show_bookings')
    .abortSignal(budget.signal())
  if (nsErr) console.error('[checkin-reminder] mark_no_show_bookings', nsErr.message)

  return NextResponse.json({
    ...counts,
    noShowMarked: nsErr ? 0 : (noShowMarked ?? 0),
    // 標記未出席失敗時為 true，避免 noShowMarked: 0 被誤讀成「沒有要標的預約」
    noShowFailed: !!nsErr,
    timestamp: now.toISOString(),
  })
}

/** 總時限到了：回 503 並標明停在哪一階段。沒做完的下一輪會補。 */
function timedOutResponse(
  stage: 'scan' | 'notify' | 'no_show',
  now: Date,
  counts: Record<string, unknown> = {},
): NextResponse {
  console.error('[checkin-reminder] 超過總時限，停在', stage)
  return NextResponse.json(
    { ...counts, timedOut: true, stage, noShowSkipped: true, timestamp: now.toISOString() },
    { status: 503 },
  )
}
