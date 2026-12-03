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
  const weekEndUtc = new Date(weekStartUtc.getTime() + 7 * 24 * 3600 * 1000)

  // 讀這兩查：資料庫一次最多回 1000 筆，超過時不報錯、只回前 1000 筆，所以分頁讀到底（依 id 排序才穩定）。
  // 任何一頁失敗就整支回失敗、一則推播都不送（不拿部分結果去送錯的數字）。
  let customerBookings: { customer_id: string }[]
  let memberSlots: { tenant_members: unknown }[]
  try {
    // Find users with any confirmed/pending bookings in the window
    // 一定要 !inner：沒有的話，時間條件只會過濾嵌入的時段欄位、不會過濾預約本身，
    // 會把學員所有待確認／已確認的預約都算成「下週」。
    customerBookings = await readAllPages(
      (from, to) =>
        admin
          .from('bookings')
          .select('customer_id, availability_slots!inner(start_at)')
          .in('status', ['pending', 'confirmed'])
          .gte('availability_slots.start_at', weekStartUtc.toISOString())
          .lt('availability_slots.start_at', weekEndUtc.toISOString())
          .order('id')
          .range(from, to),
      (error) => readError('bookings', error),
    )

    // Find tenant members with slots in the window
    memberSlots = await readAllPages(
      (from, to) =>
        admin
          .from('availability_slots')
          .select('tenant_members(user_id)')
          .gte('start_at', weekStartUtc.toISOString())
          .lt('start_at', weekEndUtc.toISOString())
          .neq('status', 'cancelled')
          .order('id')
          .range(from, to),
      (error) => readError('availability_slots', error),
    )
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    )
  }

  // Group by customer
  const counts: Record<string, number> = {}
  for (const b of customerBookings) {
    counts[b.customer_id] = (counts[b.customer_id] ?? 0) + 1
  }

  const memberCounts: Record<string, number> = {}
  for (const s of memberSlots) {
    const uid = (s.tenant_members as { user_id: string | null } | null)?.user_id
    if (uid) memberCounts[uid] = (memberCounts[uid] ?? 0) + 1
  }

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
function readError(table: string, error: unknown): Error {
  const message = (error as { message?: string } | null)?.message ?? '讀取失敗'
  console.error('[cron/weekly-summary]', table, message)
  return new Error(message)
}
