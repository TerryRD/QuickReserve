// 由資料庫內排程每 5 分鐘呼叫。排程端先用 public.group_auto_cancel_due() 判斷這一輪有沒有東西要處理，
// 沒有就不呼叫這支路由（supabase/migrations/20261130160000_cron_gate_and_cleanup.sql）。
// ★ 這支路由多處理一種情況時（例如放寬時間範圍、多一種掃描），那個函式的條件要一起改，否則會漏打。
import { NextResponse } from 'next/server'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { notifyGroupAutoCancel } from '@/lib/notify-booking'
import { rejectUnauthorizedCron } from '@/lib/cron-auth'
import { createCronBudget } from '@/lib/cron-budget'

/** 平台強制上限（秒）。必須比排程間隔（5 分鐘）短。 */
export const maxDuration = 60
/** 路由自己的總時限：到了就不再開始處理下一個時段，其餘下一輪做。 */
const TOTAL_BUDGET_MS = 50_000

/** 同一台主機上一輪還在跑的記號。跨主機不保證；主要的保證是上面的總時限。 */
let running = false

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
  // Look ahead 48h max; we'll filter per-slot using each service's deadline
  const horizonEnd = new Date(now.getTime() + 48 * 3600 * 1000)

  const { data: slots, error } = await admin
    .from('availability_slots')
    .select('id, service_id, start_at, status, services(min_attendance, cancel_deadline_hours)')
    .gte('start_at', now.toISOString())
    .lt('start_at', horizonEnd.toISOString())
    .neq('status', 'cancelled')
    .abortSignal(budget.signal())
  if (error) {
    if (budget.expired()) {
      console.error('[auto-cancel] 超過總時限，停在掃描時段')
      return NextResponse.json(
        { timedOut: true, stage: 'scan', timestamp: now.toISOString() },
        { status: 503 },
      )
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const pending: Promise<void>[] = []
  let cancelled = 0
  let evaluated = 0
  let countFailed = 0
  let timedOut = false
  for (const slot of slots ?? []) {
    const svc = slot.services as { min_attendance: number; cancel_deadline_hours: number } | null
    if (!svc) continue
    if (svc.min_attendance <= 1) continue // 1-on-1, no auto-cancel logic
    evaluated++

    const hoursToStart = (new Date(slot.start_at).getTime() - now.getTime()) / 3600000
    if (hoursToStart > svc.cancel_deadline_hours) continue

    // 時限到了就不再開始下一個時段；剩下的下一輪會重新判斷
    if (budget.expired()) {
      timedOut = true
      break
    }

    const { count, error: countErr } = await admin
      .from('bookings')
      .select('id', { count: 'exact', head: true })
      .eq('slot_id', slot.id)
      .neq('status', 'cancelled')
      .abortSignal(budget.signal())

    // 數不出人數（查詢失敗或逾時）時不可以當成 0 人——那會把人數足夠的課取消掉。這一輪跳過，下一輪再判斷。
    if (countErr || count === null) {
      console.error('[auto-cancel] 數人數失敗，這一輪略過這個時段', countErr?.message, {
        slotId: slot.id,
      })
      countFailed++
      continue
    }

    if (count >= svc.min_attendance) continue

    // Cancel via RPC
    // 這句不帶時限：取消在資料庫是一整筆交易，網站這邊中途放棄會拿不到受影響的名單，學員就收不到通知。
    const { data: affected, error: cancelErr } = await admin.rpc('auto_cancel_group_slot', {
      p_slot_id: slot.id,
    })
    if (cancelErr) {
      console.error('[auto-cancel]', cancelErr.message, { slotId: slot.id })
      continue
    }
    cancelled++

    // Notify all returned customer IDs + member
    for (const row of (affected ?? []) as Array<{
      affected_customer_id: string
      affected_member_user_id: string | null
      service_name: string
      slot_start_at: string
    }>) {
      pending.push(
        notifyGroupAutoCancel(
          row.affected_customer_id,
          row.affected_member_user_id,
          row.service_name,
          row.slot_start_at,
        ),
      )
    }
  }

  // 已經取消的課一定要通知到，這裡不套時限
  await Promise.all(pending)
  if (timedOut) console.error('[auto-cancel] 超過總時限，其餘時段留給下一輪')
  return NextResponse.json(
    {
      evaluated,
      cancelled,
      countFailed,
      timedOut,
      timestamp: now.toISOString(),
    },
    { status: timedOut ? 503 : 200 },
  )
}
