import { NextResponse } from 'next/server'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { pushToUser } from '@/lib/push'
import { rejectUnauthorizedCron } from '@/lib/cron-auth'
import { readAllPages } from '@/lib/supabase/read-all'

/**
 * Vercel Cron: Sunday 20:00 UTC+8 (Sunday 12:00 UTC)
 * Sends next-week preview to anyone with bookings or upcoming slots.
 */
export async function GET(request: Request) {
  const unauthorized = rejectUnauthorizedCron(request)
  if (unauthorized) return unauthorized
  const admin = createSupabaseAdminClient()

  // Compute next week window (Mon 00:00 UTC+8 .. next Mon)
  const now = new Date()
  const nowTpe = new Date(now.getTime() + 8 * 3600 * 1000)
  const dow = nowTpe.getUTCDay() // 0=Sun
  const daysUntilMonday = (8 - dow) % 7 || 7 // days from now until next Monday
  const nextMonday = new Date(
    Date.UTC(nowTpe.getUTCFullYear(), nowTpe.getUTCMonth(), nowTpe.getUTCDate() + daysUntilMonday),
  )
  // Convert back to UTC for query
  const weekStartUtc = new Date(nextMonday.getTime() - 8 * 3600 * 1000)

  // 下週的人數由資料庫加總（20261205100200_booking_aggregates.sql），不把全平台的預約與時段讀回來數：
  //   weekly_summary_customer_counts：每位學員下週待確認＋已確認的預約數
  //   weekly_summary_member_counts：每位在職教練下週沒取消的時段數（含沒人約的時段；已移除的成員不算）
  // 週界由這裡算好傳進去（同一個值也是推播的去重值），函式不自己算。
  // 回傳一人一列，人數仍可能超過 1000，所以分頁讀到底（依 user_id 排序才穩定）。
  // 任何一頁失敗（含資料庫還沒有這兩支函式）就整支回失敗、一則推播都不送（不可當成沒人要通知）。
  const pWeekStart = weekStartUtc.toISOString()
  let customerCounts: { user_id: string; booking_count: number }[]
  let memberCountRows: { user_id: string; slot_count: number }[]
  try {
    customerCounts = await readAllPages(
      (from, to) =>
        admin
          .rpc('weekly_summary_customer_counts', { p_week_start: pWeekStart })
          .order('user_id')
          .range(from, to),
      (error) => readError('weekly_summary_customer_counts', error),
    )
    memberCountRows = await readAllPages(
      (from, to) =>
        admin
          .rpc('weekly_summary_member_counts', { p_week_start: pWeekStart })
          .order('user_id')
          .range(from, to),
      (error) => readError('weekly_summary_member_counts', error),
    )
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    )
  }

  const counts: Record<string, number> = {}
  for (const r of customerCounts) counts[r.user_id] = r.booking_count

  const memberCounts: Record<string, number> = {}
  for (const r of memberCountRows) memberCounts[r.user_id] = r.slot_count

  let sent = 0
  for (const [userId, count] of Object.entries(counts)) {
    const res = await pushToUser(admin, {
      userId,
      type: 'weekly_summary',
      payload: {
        title: '下週預約預覽',
        body: `下週您有 ${count} 個預約`,
        url: '/my-bookings',
        tag: 'weekly-summary',
      },
      scheduledFor: weekStartUtc.toISOString(),
    })
    sent += res.sent
  }
  for (const [userId, count] of Object.entries(memberCounts)) {
    if (userId in counts) continue // already notified as customer
    const res = await pushToUser(admin, {
      userId,
      type: 'weekly_summary',
      payload: {
        title: '下週行程預覽',
        body: `下週您有 ${count} 個時段`,
        url: '/calendar',
        tag: 'weekly-summary',
      },
      scheduledFor: weekStartUtc.toISOString(),
    })
    sent += res.sent
  }

  return NextResponse.json({ sent, weekStart: weekStartUtc.toISOString() })
}

/** 讀取失敗：記錄原因，回傳要丟出的錯誤（訊息沿用資料庫的錯誤訊息） */
function readError(source: string, error: unknown): Error {
  const message = (error as { message?: string } | null)?.message ?? '讀取失敗'
  console.error('[cron/weekly-summary]', source, message)
  return new Error(message)
}
