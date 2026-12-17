// 由資料庫內排程每 5 分鐘呼叫。排程端先用 public.group_auto_cancel_due() 判斷這一輪有沒有東西要處理，
// 沒有就不呼叫這支路由（20261130160000_cron_gate_and_cleanup.sql；第 2 階段版本在 20261203100100_bfv2_p2_cron_gates.sql）。
// ★ 這支路由多處理一種情況時（例如放寬時間範圍、多一種掃描），那個函式的條件要一起改，否則會漏打。
//
// 第 2 階段起：挑時段（到了「開課時間 − 取消期限」仍未成班的團班）與取消都在資料庫函式
// auto_cancel_unformed_slots() 裡做完（同一筆交易），路由只負責依回傳的名單發通知。
// 路由不再自己數人數，所以也不會有「數不出人數被當成 0 人」的問題。
import { NextResponse } from 'next/server'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { notifyGroupAutoCancel } from '@/lib/notify-booking'
import { rejectUnauthorizedCron } from '@/lib/cron-auth'
import { createCronBudget } from '@/lib/cron-budget'

/** 平台強制上限（秒）。必須比排程間隔（5 分鐘）短。 */
export const maxDuration = 60
/** 路由自己的總時限：時限到了就不開始取消，留給下一輪。 */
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

  if (budget.expired()) {
    console.error('[auto-cancel] 超過總時限，這一輪不開始取消')
    return NextResponse.json(
      { timedOut: true, stage: 'cancel', timestamp: now.toISOString() },
      { status: 503 },
    )
  }

  // 這句不帶時限：取消在資料庫是一整筆交易，網站這邊中途放棄會拿不到受影響的名單，學員就收不到通知。
  const { data, error } = await admin.rpc('auto_cancel_unformed_slots')
  if (error) {
    console.error('[auto-cancel] auto_cancel_unformed_slots 失敗', error.message)
    return NextResponse.json(
      { error: error.message, timestamp: now.toISOString() },
      { status: 500 },
    )
  }

  const rows = data ?? []
  // 已經取消的課一定要通知到，這裡不套時限
  await Promise.all(
    rows.map((row) =>
      notifyGroupAutoCancel(
        row.affected_customer_id,
        row.affected_member_user_id,
        row.service_name,
        row.slot_start_at,
      ),
    ),
  )

  const overBudget = budget.expired()
  if (overBudget) console.error('[auto-cancel] 這一輪超過總時限（取消與通知都已做完）')
  return NextResponse.json({
    // 有學員被取消的時段數；沒有任何預約、直接關閉的時段不在回傳名單裡，不計入
    cancelledSlots: new Set(rows.map((r) => r.slot_id)).size,
    affectedBookings: rows.length,
    overBudget,
    timestamp: now.toISOString(),
  })
}
