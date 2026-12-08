/**
 * 預約流程改版 v2 第 2 階段：第 2 份（預約函式）跑前跑後，既有函式的簽章／回傳型別變化（原 QR-A step4_6b.mjs）。
 * 以實際 catalog（pg_proc）比對，應與原 QR-A 輸出的 19 行一致：
 *   新增 12 支（2026-12-02 再加 refund_class_and_disposition，共 13 支）、book_with_purchase 回傳型別改變 1 支、沒有刪除、沒有重建（oid 不變）；
 *   同名函式都只有一個版本；4 支排程／查詢函式沒被動到。
 *
 * 底：現行全部 migration（跳過第 2 階段 5 個檔）→ 第 1 份 →（快照）→ 第 2 份 →（快照）。
 */
import { describe, expect, it } from 'vitest'
import { P2, P2_ALL } from './helpers/bfv2-p2'
import type { Row } from './helpers/harness'
import { bootDatabase, runMigrationFile } from './helpers/pglite'

const { db } = await bootDatabase({ skip: P2_ALL })
const d1 = await runMigrationFile(db, P2.tables)

type Fn = { sig: string; res: string; args: string; oid: number }
const snap = async (): Promise<Record<string, Fn>> =>
  Object.fromEntries(
    (
      await db.query<Fn>(
        `select p.oid::regprocedure::text sig, pg_get_function_result(p.oid) res, pg_get_function_arguments(p.oid) args, p.oid
         from pg_proc p where pronamespace='public'::regnamespace and prokind='f'`,
      )
    ).rows.map((r) => [r.sig, r]),
  )

const before = await snap()
const d2 = await runMigrationFile(db, P2.bookingFunctions)
const after = await snap()

const lines: string[] = []
for (const k of Object.keys(after)) {
  const a = after[k]!
  const b = before[k]
  if (!b) lines.push(`NEW ${k} -> ${a.res}`)
  else if (b.res !== a.res || b.args !== a.args)
    lines.push(`CHANGED ${k} | before: ${b.args} -> ${b.res} | after: ${a.args} -> ${a.res}`)
  else if (b.oid !== a.oid) lines.push(`RECREATED ${k} -> ${a.res}`)
}
for (const k of Object.keys(before)) if (!after[k]) lines.push(`DROPPED ${k}`)

const names = [
  'book_with_purchase',
  'confirm_booking',
  'cancel_booking',
  'reschedule_booking',
  'checkin_booking',
  'auto_cancel_group_slot',
  'late_cancel_booking',
  'close_slot',
]
const overloads = (
  await db.query<Row>(
    `select p.oid::regprocedure::text sig from pg_proc p where pronamespace='public'::regnamespace and proname = any($1) order by 1`,
    [names],
  )
).rows.map((r) => r.sig)

const BWP_ARGS =
  'p_slot_id uuid, p_customer_id uuid, p_customer_notes text DEFAULT NULL::text, p_purchase_id uuid DEFAULT NULL::uuid'
/** 原 QR-A step4_output.txt 的內容（順序不計） */
const EXPECTED_LINES = [
  'NEW void_pending_leave(uuid,text) -> void',
  'NEW void_pending_substitution(uuid,uuid,text) -> void',
  `CHANGED book_with_purchase(uuid,uuid,text,uuid) | before: ${BWP_ARGS} -> TABLE(booking_id uuid, auto_confirmed boolean) | after: ${BWP_ARGS} -> TABLE(booking_id uuid, booking_status text, slot_formed boolean)`,
  'NEW slot_active_count(uuid) -> integer',
  'NEW slot_formation_info(uuid) -> TABLE(active_count integer, min_attendance integer, formed_at timestamp with time zone)',
  'NEW refresh_slot_status(uuid) -> void',
  'NEW mark_slot_formed(uuid) -> boolean',
  'NEW platform_setting_int(text) -> integer',
  'NEW refund_class(uuid,text,uuid) -> text',
  // 2026-12-02 新增（退不回去時記「不退回」並留失敗歷程；不在原 QR-A 輸出裡）
  'NEW refund_class_and_disposition(uuid,text,uuid,text,text) -> record',
  'NEW late_cancel_booking(uuid,text) -> bookings',
  'NEW reschedule_booking_core(uuid,uuid,text,text,boolean,text) -> bookings',
  'NEW auto_cancel_unformed_slots() -> TABLE(slot_id uuid, affected_customer_id uuid, affected_member_user_id uuid, service_name text, slot_start_at timestamp with time zone)',
  'NEW close_slot(uuid,text) -> TABLE(cancelled_booking_id uuid, cancelled_customer_id uuid)',
]

describe('bfv2 P2 第 2 份前後的函式比對（原 QR-A step4）', () => {
  it('第 1 份、第 2 份都執行成功', () => {
    expect(d1.ok, JSON.stringify(d1.error)).toBe(true)
    expect(d2.ok, JSON.stringify(d2.error)).toBe(true)
  })
  for (const line of EXPECTED_LINES) {
    it(line, () => {
      expect(lines).toContain(line)
    })
  }
  it('除了上面這些，沒有其他新增、變更、刪除或重建的函式', () => {
    expect([...lines].sort()).toEqual([...EXPECTED_LINES].sort())
  })
  it('預約相關函式各只有一個版本（沒有留下舊的同名函式）', () => {
    expect(overloads).toEqual([
      'auto_cancel_group_slot(uuid)',
      'book_with_purchase(uuid,uuid,text,uuid)',
      'cancel_booking(uuid,text)',
      'checkin_booking(uuid)',
      'close_slot(uuid,text)',
      'confirm_booking(uuid)',
      'late_cancel_booking(uuid,text)',
      'reschedule_booking(uuid,uuid,text)',
    ])
  })
  for (const f of [
    'public_bookable_slots',
    'slot_taken_count',
    'group_auto_cancel_due',
    'checkin_reminder_due',
  ]) {
    it(`${f} 沒被動到（oid 不變）`, () => {
      const keys = Object.keys(before).filter((k) => k.startsWith(f + '('))
      expect(keys.length).toBe(1)
      expect(keys.map((k) => before[k]!.oid === after[k]?.oid)).toEqual([true])
    })
  }
})
