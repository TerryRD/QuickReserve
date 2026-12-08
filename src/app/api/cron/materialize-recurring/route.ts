import { NextResponse } from 'next/server'
import { revalidateTag } from 'next/cache'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { computeOccurrences, type RecurringRuleInput } from '@/lib/recurrence'
import { isExclusionViolation } from '@/lib/conflicts'
import { publicSlotsTag } from '@/lib/cache-tags'
import { fetchActiveTemplate, fetchUnavailableEvents } from '@/lib/availability-server'
import { effectiveAvailability } from '@/lib/availability'
import { rejectUnauthorizedCron } from '@/lib/cron-auth'
import { readAllPages } from '@/lib/supabase/read-all'
import { createCronBudget } from '@/lib/cron-budget'

const MATERIALIZE_DAYS = 90

/** 平台強制上限（秒）。每天跑一次，比照 auto-cancel-group-class。 */
export const maxDuration = 60
/** 路由自己的總時限：時限到了就不再處理下一條規則或下一個時段，回 503；沒做完的明天會補（已存在的不會重建）。 */
const TOTAL_BUDGET_MS = 50_000

/**
 * Vercel Cron entrypoint. Runs daily 00:30 UTC+8 (16:30 UTC).
 *
 * For each active recurring rule, ensure all occurrences in the rolling
 * [today, today+90] window are materialized into availability_slots.
 * Conflicts (with other slots) are silently skipped.
 *
 * 回應狀態：全部正常 200；有任何新增失敗（撞到其他時段除外）或讀既有時段失敗 → 500
 * （其他規則照做，但整輪不算成功，排程紀錄才看得到）；超過總時限 → 503。
 */
export async function GET(request: Request) {
  const unauthorized = rejectUnauthorizedCron(request)
  if (unauthorized) return unauthorized

  const budget = createCronBudget(TOTAL_BUDGET_MS)
  const admin = createSupabaseAdminClient()
  const now = new Date()
  const windowStart = now
  const windowEnd = new Date(now.getTime() + MATERIALIZE_DAYS * 24 * 3600 * 1000)

  // 資料庫一次最多回 1000 筆，超過時不報錯、只回前 1000 筆，所以分頁讀到底（依 id 排序才穩定）。
  // 任何一頁失敗就停，不產生任何時段（不拿部分規則去產生）。
  let rules: Awaited<ReturnType<typeof readActiveRules>>
  try {
    rules = await readActiveRules(admin)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return NextResponse.json({ error: message }, { status: 500 })
  }

  let totalCreated = 0
  let totalSkipped = 0
  let totalConsidered = 0
  let totalOutOfAvailability = 0
  /** 讀既有時段失敗、整條跳過的規則數 */
  let totalReadFailed = 0
  /** 新增失敗（撞到其他時段以外的錯誤）的時段數 */
  let totalInsertFailed = 0
  /** 超過總時限、停下時的階段（null＝沒有超時） */
  let timedOut: 'rule' | 'insert' | null = null
  const affectedTenants = new Set<string>()

  for (const rule of rules) {
    if (budget.expired()) {
      timedOut = 'rule'
      break
    }
    const ruleInput: RecurringRuleInput = {
      freq: rule.freq as RecurringRuleInput['freq'],
      interval_n: rule.interval_n,
      by_weekday: rule.by_weekday,
      by_month_day: rule.by_month_day,
      start_date: rule.start_date,
      start_time: rule.start_time,
      end_time: rule.end_time,
      end_condition: rule.end_condition as RecurringRuleInput['end_condition'],
      end_count: rule.end_count,
      end_until: rule.end_until,
    }

    const occurrences = computeOccurrences(ruleInput, windowStart, windowEnd)
    totalConsidered += occurrences.length
    if (occurrences.length === 0) continue

    // 這條規則在窗口內已有的時段（不分狀態：教練關閉的時段也算已存在，不可重建成可預約）。
    // 用時間值比對：資料庫回「+00:00」結尾、computeOccurrences 產生「.000Z」結尾，字串永遠對不到。
    // 讀取失敗就跳過這條規則：不知道哪些已存在時不能照常新增（會把關閉的時段重建回來）。
    const { data: existing, error: existingErr } = await admin
      .from('availability_slots')
      .select('start_at')
      .eq('recurring_rule_id', rule.id)
      .gte('start_at', windowStart.toISOString())
      .lte('start_at', windowEnd.toISOString())
      .abortSignal(budget.signal())
    if (existingErr) {
      console.error(
        '[cron/materialize-recurring] 讀取既有時段失敗，跳過這條規則',
        existingErr.message,
        {
          ruleId: rule.id,
        },
      )
      totalReadFailed++
      continue
    }
    const existingTimes = new Set((existing ?? []).map((e) => Date.parse(e.start_at)))

    const toTry = occurrences.filter((o) => !existingTimes.has(Date.parse(o.startAt)))
    if (toTry.length === 0) continue

    // S3: filter out occurrences outside the member's active template / inside events
    let outOfAvailabilityCount = 0
    let filtered: typeof toTry = toTry
    const template = await fetchActiveTemplate(admin, rule.member_id, windowStart)
    if (template !== null) {
      const events = await fetchUnavailableEvents(admin, rule.member_id, windowStart, windowEnd)
      const passed: typeof toTry = []
      for (const occ of toTry) {
        const start = new Date(occ.startAt)
        const end = new Date(occ.endAt)
        const dayRanges = effectiveAvailability({
          date: start,
          activeTemplate: template,
          unavailableEvents: events,
          tzOffsetHours: 8,
        })
        if (dayRanges.some((r) => r.start <= start && r.end >= end)) {
          passed.push(occ)
        } else {
          outOfAvailabilityCount++
        }
      }
      filtered = passed
    }
    totalOutOfAvailability += outOfAvailabilityCount
    if (filtered.length === 0) continue

    // Insert one at a time; silently skip slot conflicts (overlap with other slots)
    for (const occ of filtered) {
      if (budget.expired()) {
        timedOut = 'insert'
        break
      }
      const { error: insertErr } = await admin.from('availability_slots').insert({
        tenant_id: rule.tenant_id,
        member_id: rule.member_id,
        service_id: rule.service_id,
        recurring_rule_id: rule.id,
        start_at: occ.startAt,
        end_at: occ.endAt,
        status: 'available' as const,
      })
      if (insertErr) {
        if (isExclusionViolation(insertErr)) {
          totalSkipped++
        } else {
          console.error('[cron/materialize-recurring] 新增時段失敗', insertErr.message, {
            ruleId: rule.id,
          })
          totalInsertFailed++
        }
      } else {
        totalCreated++
        affectedTenants.add(rule.tenant_id)
      }
    }
    if (timedOut) break
  }

  for (const tenantId of affectedTenants) {
    revalidateTag(publicSlotsTag(tenantId))
  }

  const body = {
    rules: rules.length,
    considered: totalConsidered,
    created: totalCreated,
    skipped: totalSkipped,
    out_of_availability: totalOutOfAvailability,
    read_failed: totalReadFailed,
    insert_failed: totalInsertFailed,
    timestamp: now.toISOString(),
  }
  if (timedOut) {
    console.error('[cron/materialize-recurring] 超過總時限，停在', timedOut)
    return NextResponse.json({ ...body, timedOut: true, stage: timedOut }, { status: 503 })
  }
  const failed = totalInsertFailed > 0 || totalReadFailed > 0
  return NextResponse.json(body, { status: failed ? 500 : 200 })
}

/** 所有啟用中的重複規則（分頁讀到底）。任何一頁失敗丟錯，訊息沿用資料庫的錯誤訊息。 */
function readActiveRules(admin: ReturnType<typeof createSupabaseAdminClient>) {
  return readAllPages(
    (from, to) =>
      admin
        .from('recurring_rules')
        .select(
          'id, tenant_id, member_id, service_id, freq, interval_n, by_weekday, by_month_day, start_date, start_time, end_time, end_condition, end_count, end_until',
        )
        .eq('is_active', true)
        .order('id')
        .range(from, to),
    (error) => new Error((error as { message?: string } | null)?.message ?? '讀取重複規則失敗'),
  )
}
