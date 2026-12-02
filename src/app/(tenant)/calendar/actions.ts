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
import { notifySlotClosed } from '@/lib/notify-booking'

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
    return { ok: true }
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
