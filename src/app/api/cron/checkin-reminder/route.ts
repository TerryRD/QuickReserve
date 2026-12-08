// src/app/api/cron/checkin-reminder/route.ts
//
// 由資料庫內排程每分鐘呼叫。排程端先用 public.checkin_reminder_due() 判斷這一輪有沒有東西要處理，
// 沒有就不呼叫這支路由（supabase/migrations/20261130160000_cron_gate_and_cleanup.sql）。
// ★ 這支路由多處理一種情況時（例如放寬時間窗、多一種掃描），那個函式的條件要一起改，否則會漏打。
//   第 2 階段多了請假申請的兩件事（自動不同意、第二次提醒），判斷函式已在
//   20261203100100_bfv2_p2_cron_gates.sql 一起放寬（審核中、已進入提醒提前量之內含已開課的申請）。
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
import { notifyLeaveAutoRejected, notifyLeaveReminder } from '@/lib/notify-leave'
import { readAllPages } from '@/lib/supabase/read-all'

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

type Admin = ReturnType<typeof createSupabaseAdminClient>
type Budget = ReturnType<typeof createCronBudget>

async function run(): Promise<NextResponse> {
  const budget = createCronBudget(TOTAL_BUDGET_MS)
  const admin = createSupabaseAdminClient()
  const now = new Date()

  // 第 1 段：簽到提醒、未簽到提醒、標未出席（原本的工作，回應與狀態碼不變）
  const checkin = await runCheckin(admin, budget, now)
  // 第 2 段（預約流程 v2 第 2 階段）：請假申請。失敗只記錄，不影響上一段的結果
  const leave = await runLeave(admin, budget)

  const body = (await checkin.json()) as Record<string, unknown>
  return NextResponse.json({ ...body, ...leave }, { status: checkin.status })
}

type LeaveResult = {
  /** 開課時仍審核中、被系統自動不同意的筆數 */
  leaveAutoRejected: number
  leaveAutoRejectFailed: boolean
  /** 再提醒教練一次的筆數 */
  leaveReminders: number
  leaveReminderFailed: boolean
  /** 總時限到了，這一輪沒有處理請假申請（下一輪會處理，資料庫那邊的狀態沒有動） */
  leaveSkipped: boolean
}

/**
 * 請假申請的兩件事：
 *   1. expire_leave_requests()：開課時仍審核中 → 自動不同意 → 通知學員
 *   2. leave_requests_due_reminder()：到了提醒提前量仍未處理 → 再提醒教練一次
 * 兩件各自失敗只記錄、互不影響。總時限到了就不開始（狀態沒動，下一輪會再撈到）。
 * 兩支函式一回傳，資料庫就已經改了狀態（或記了「已提醒」），下一輪不會再回傳同一筆，
 * 所以呼叫本身與之後的通知都不套時限——中途放棄會讓學員或教練永遠收不到這則通知。
 */
async function runLeave(admin: Admin, budget: Budget): Promise<LeaveResult> {
  const result: LeaveResult = {
    leaveAutoRejected: 0,
    leaveAutoRejectFailed: false,
    leaveReminders: 0,
    leaveReminderFailed: false,
    leaveSkipped: false,
  }
  if (budget.expired()) {
    console.error('[checkin-reminder] 超過總時限，這一輪不處理請假申請')
    result.leaveSkipped = true
    return result
  }

  try {
    const { data, error } = await admin.rpc('expire_leave_requests')
    if (error) {
      console.error('[checkin-reminder] expire_leave_requests', error.message)
      result.leaveAutoRejectFailed = true
    } else {
      const rows = data ?? []
      await Promise.all(rows.map((r) => notifyLeaveAutoRejected(r.request_id)))
      result.leaveAutoRejected = rows.length
    }
  } catch (err) {
    console.error('[checkin-reminder] expire_leave_requests', err)
    result.leaveAutoRejectFailed = true
  }

  try {
    const { data, error } = await admin.rpc('leave_requests_due_reminder')
    if (error) {
      console.error('[checkin-reminder] leave_requests_due_reminder', error.message)
      result.leaveReminderFailed = true
    } else {
      const rows = data ?? []
      await Promise.all(rows.map((r) => notifyLeaveReminder(r.request_id)))
      result.leaveReminders = rows.length
    }
  } catch (err) {
    console.error('[checkin-reminder] leave_requests_due_reminder', err)
    result.leaveReminderFailed = true
  }

  return result
}

async function runCheckin(admin: Admin, budget: Budget, now: Date): Promise<NextResponse> {
  const from = new Date(now.getTime() - 2 * 3600 * 1000).toISOString()
  const to = new Date(now.getTime() + 3 * 3600 * 1000).toISOString() // +3h must cover the max reminder lead (tenants.checkin_reminder_minutes is DB-capped at 180)

  // 資料庫一次最多回 1000 筆，超過時不報錯、只回前 1000 筆，所以分頁讀到底（依 id 排序才穩定）。
  // 每一頁都帶總時限的中止訊號；任何一頁失敗就停，不拿部分結果去送提醒。
  let rows: Row[]
  try {
    const data = await readAllPages(
      (pageFrom, pageTo) =>
        admin
          .from('bookings')
          .select(
            'id, slot_id, customer_id, tenant_id, status, checked_in_at, customers(display_name), services(name), tenants(checkin_reminder_minutes), availability_slots!inner(start_at, tenant_members(user_id))',
          )
          .eq('status', 'confirmed')
          .is('checked_in_at', null)
          .gte('availability_slots.start_at', from)
          .lte('availability_slots.start_at', to)
          .order('id')
          .range(pageFrom, pageTo)
          .abortSignal(budget.signal()),
      (error) => new Error((error as { message?: string } | null)?.message ?? '讀取預約失敗'),
    )
    rows = data as unknown as Row[]
  } catch (err) {
    if (budget.expired()) return timedOutResponse('scan', now)
    const message = err instanceof Error ? err.message : String(err)
    return NextResponse.json({ error: message }, { status: 500 })
  }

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
  // 讀不到負責人：不可當成「沒有負責人」。學員提醒、時段教練的通知、標未出席照做，
  // 只有負責人那份這一輪不送，整輪回 500 並標明 ownersFailed。
  // 負責人那份在「開課後未簽到」的提醒時段內，下一輪會再送（查重依收件人，已送的教練不會重複）。
  let ownersFailed = false
  if (tenantIds.length > 0) {
    const { data: ownerRows, error: ownersError } = await admin
      .from('tenant_members')
      .select('tenant_id, user_id')
      .eq('role', 'owner')
      .eq('status', 'active')
      .in('tenant_id', tenantIds)
      .abortSignal(budget.signal())
    if (ownersError || !ownerRows) {
      if (budget.expired()) return timedOutResponse('scan', now)
      console.error('[checkin-reminder] 讀取負責人失敗', ownersError)
      ownersFailed = true
    }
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
    // 讀負責人失敗時為 true：這一輪負責人的未簽到通知沒送（不是沒有負責人）
    ownersFailed,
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

  return NextResponse.json(
    {
      ...counts,
      noShowMarked: nsErr ? 0 : (noShowMarked ?? 0),
      // 標記未出席失敗時為 true，避免 noShowMarked: 0 被誤讀成「沒有要標的預約」
      noShowFailed: !!nsErr,
      timestamp: now.toISOString(),
    },
    // 讀負責人失敗：其他照做，但整輪不算成功
    { status: ownersFailed ? 500 : 200 },
  )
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
