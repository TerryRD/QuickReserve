'use server'

import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { revalidateTag } from 'next/cache'
import { actionClient } from '@/lib/safe-action'
import { requireTenantMember } from '@/lib/auth/get-session'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { AppError, SlotConflictError } from '@/lib/errors'
import { findConflictingSlots, isExclusionViolation } from '@/lib/conflicts'
import { publicSlotsTag } from '@/lib/cache-tags'
import { validateInEffectiveRange } from '@/lib/availability-server'
import { toBookingAppError } from '@/lib/booking-rpc-errors'
import { assertServiceInTenant } from '@/lib/service-ownership'
import { notifySlotClosed } from '@/lib/notify-booking'
import { EVENTS_ENABLED } from '@/lib/events/flags'
import { listTenantEventsInRange } from '@/lib/events/queries'
import { slotBlockedByEvent } from '@/lib/events/slot-blocking'
import { safeErrorForLog } from '@/lib/events/event-rpc-errors'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'

/**
 * 剛新增的時段會不會被活動擋住（規格 §13.1）：回擋住它的第一場活動名稱，沒有回 null。
 * 規則用 slotBlockedByEvent（與資料庫同一條）。活動功能的開關沒開時不查。
 * 這只是新增後的提醒：查詢失敗時時段已經新增成功，不可讓整個動作變成失敗
 * （使用者會以為沒新增而重按，撞到剛新增的時段）。所以只記錄、回 null——
 * 漏掉提醒不會讓人約到：行事曆上仍會標出「不開放預約」，資料庫也照樣擋預約。
 */
async function findBlockingEventTitle(
  supabase: SupabaseClient<Database>,
  slot: { tenantId: string; memberId: string; startAt: string; endAt: string },
): Promise<string | null> {
  if (!EVENTS_ENABLED) return null
  try {
    const events = await listTenantEventsInRange(supabase, slot.tenantId, slot.startAt, slot.endAt)
    const now = new Date()
    const blocking = events.find((e) =>
      slotBlockedByEvent(
        { member_id: slot.memberId, start_at: slot.startAt, end_at: slot.endAt },
        e,
        now,
      ),
    )
    return blocking?.title ?? null
  } catch (error) {
    // listTenantEventsInRange 丟的錯已經記錄過；這裡再記一次是哪個動作（先去掉可能帶到的個資）
    console.error('[calendar] 新增時段後查活動失敗（時段已新增）', safeErrorForLog(error))
    return null
  }
}

const CreateSlotSchema = z.object({
  serviceId: z.string().uuid(),
  startAt: z.string().datetime(),
  endAt: z.string().datetime(),
})

export const createSlotAction = actionClient
  .inputSchema(CreateSlotSchema)
  .action(async ({ parsedInput }) => {
    const session = await requireTenantMember()
    const supabase = await createSupabaseServerClient()
    await assertServiceInTenant(supabase, parsedInput.serviceId, session.tenantId)
    const startAt = new Date(parsedInput.startAt)
    const endAt = new Date(parsedInput.endAt)
    const inRange = await validateInEffectiveRange(supabase, session.memberId, startAt, endAt)
    if (!inRange) {
      throw new AppError(
        'OUT_OF_AVAILABILITY',
        '時段超出可上課時段範圍（檢查作息模板與不可用事件）',
      )
    }
    const { error } = await supabase.from('availability_slots').insert({
      tenant_id: session.tenantId,
      member_id: session.memberId,
      service_id: parsedInput.serviceId,
      start_at: parsedInput.startAt,
      end_at: parsedInput.endAt,
      status: 'available',
    })
    if (error) {
      if (isExclusionViolation(error)) {
        const conflicts = await findConflictingSlots(supabase, {
          memberId: session.memberId,
          startAt: parsedInput.startAt,
          endAt: parsedInput.endAt,
        })
        throw new SlotConflictError(conflicts)
      }
      throw new AppError('SLOT_CREATE_FAILED', error.message)
    }
    revalidatePath('/calendar')
    revalidateTag(publicSlotsTag(session.tenantId))
    const blockingEventTitle = await findBlockingEventTitle(supabase, {
      tenantId: session.tenantId,
      memberId: session.memberId,
      startAt: parsedInput.startAt,
      endAt: parsedInput.endAt,
    })
    return { ok: true, blockingEventTitle }
  })

const DeleteSlotSchema = z.object({ id: z.string().uuid() })

/** Postgres foreign_key_violation：bookings.slot_id 參照這個時段（曾有預約紀錄，含已取消的） */
const FOREIGN_KEY_VIOLATION = '23503'

export const deleteSlotAction = actionClient
  .inputSchema(DeleteSlotSchema)
  .action(async ({ parsedInput }) => {
    const session = await requireTenantMember()
    const supabase = await createSupabaseServerClient()
    const { error } = await supabase.from('availability_slots').delete().eq('id', parsedInput.id)
    if (error) {
      if ((error as { code?: string }).code === FOREIGN_KEY_VIOLATION) {
        throw new AppError('SLOT_HAS_BOOKINGS', '這個時段有過預約紀錄，無法刪除；可以改用關閉時段')
      }
      console.error('[calendar] 刪除時段失敗', error)
      throw new AppError('SLOT_DELETE_FAILED', '刪除失敗，請稍後再試')
    }
    revalidatePath('/calendar')
    revalidateTag(publicSlotsTag(session.tenantId))
    return { ok: true }
  })

const CloseSlotSchema = z.object({
  slotId: z.string().uuid(),
  // 有預約時原因必填由資料庫 close_slot 檢查（REASON_REQUIRED）；這裡只擋長度
  reason: z.string().trim().max(500, '原因請不要超過 500 字').optional(),
})

/**
 * 關閉時段：close_slot 把每筆待確認、已確認的預約做一次教練取消並退回，時段改成已關閉。
 * 權限（Owner 或該時段的助教）、開課前、原因必填都由資料庫檢查。
 * 成功後一次通知全部被取消的學員（notifySlotClosed 自己處理每位學員與 Owner 的通知）。
 */
export const closeSlotAction = actionClient
  .inputSchema(CloseSlotSchema)
  .action(async ({ parsedInput }) => {
    const session = await requireTenantMember()
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase.rpc('close_slot', {
      p_slot_id: parsedInput.slotId,
      p_reason: parsedInput.reason || undefined,
    })
    if (error) throw toBookingAppError(error)
    const cancelledBookingIds = (data ?? []).map((row) => row.cancelled_booking_id)
    void notifySlotClosed(parsedInput.slotId, cancelledBookingIds)
    revalidatePath('/calendar')
    revalidatePath('/bookings')
    for (const bookingId of cancelledBookingIds) revalidatePath(`/bookings/${bookingId}`)
    revalidateTag(publicSlotsTag(session.tenantId))
    return { ok: true, cancelledCount: cancelledBookingIds.length }
  })
