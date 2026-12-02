'use server'

import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { revalidateTag } from 'next/cache'
import { actionClient } from '@/lib/safe-action'
import { requireTenantMember, requireTenantOwner } from '@/lib/auth/get-session'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { toBookingAppError } from '@/lib/booking-rpc-errors'
import { AppError } from '@/lib/errors'
import { notifyBookingChange, notifyRescheduled } from '@/lib/notify-booking'
import { publicSlotsTag } from '@/lib/cache-tags'

const ConfirmSchema = z.object({ bookingId: z.string().uuid() })

export const confirmBookingAction = actionClient
  .inputSchema(ConfirmSchema)
  .action(async ({ parsedInput }) => {
    const session = await requireTenantMember()
    const supabase = await createSupabaseServerClient()
    const { error } = await supabase.rpc('confirm_booking', { p_booking_id: parsedInput.bookingId })
    if (error) throw toBookingAppError(error)
    void notifyBookingChange(parsedInput.bookingId, 'confirmed', session.userId)
    revalidatePath('/bookings')
    revalidatePath(`/bookings/${parsedInput.bookingId}`)
    revalidatePath('/calendar')
    revalidateTag(publicSlotsTag(session.tenantId))
    return { ok: true }
  })

const CancelSchema = z.object({
  bookingId: z.string().uuid(),
  reason: z.string().trim().min(1, '請填寫原因').max(500, '原因請不要超過 500 字'),
})

export const cancelBookingByTenantAction = actionClient
  .inputSchema(CancelSchema)
  .action(async ({ parsedInput }) => {
    const session = await requireTenantMember()
    const supabase = await createSupabaseServerClient()
    const { error } = await supabase.rpc('cancel_booking', {
      p_booking_id: parsedInput.bookingId,
      p_reason: parsedInput.reason,
    })
    if (error) throw toBookingAppError(error)
    void notifyBookingChange(parsedInput.bookingId, 'cancelled', session.userId)
    revalidatePath('/bookings')
    revalidatePath(`/bookings/${parsedInput.bookingId}`)
    revalidatePath('/calendar')
    revalidateTag(publicSlotsTag(session.tenantId))
    return { ok: true }
  })

// 學員臨時取消（教練代登）：只限 Owner、取消期限之後到開課之前；不退回、名額繼續佔用（示意圖 M9）
export const lateCancelBookingAction = actionClient
  .inputSchema(CancelSchema)
  .action(async ({ parsedInput }) => {
    const session = await requireTenantOwner()
    const supabase = await createSupabaseServerClient()
    const { error } = await supabase.rpc('late_cancel_booking', {
      p_booking_id: parsedInput.bookingId,
      p_reason: parsedInput.reason,
    })
    if (error) throw toBookingAppError(error)
    void notifyBookingChange(parsedInput.bookingId, 'cancelled', session.userId)
    revalidatePath('/bookings')
    revalidatePath(`/bookings/${parsedInput.bookingId}`)
    revalidatePath('/calendar')
    revalidateTag(publicSlotsTag(session.tenantId))
    return { ok: true }
  })

const RescheduleSchema = CancelSchema.extend({ newSlotId: z.string().uuid() })

// 教練代改期：開課前任何時間、不受取消期限與團班人數限制、必填原因（示意圖 M10）。
// 權限以舊時段為準（Owner 或舊時段的助教），由資料庫函式把關。
export const rescheduleBookingByTenantAction = actionClient
  .inputSchema(RescheduleSchema)
  .action(async ({ parsedInput }) => {
    const session = await requireTenantMember()
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase.rpc('reschedule_booking', {
      p_old_booking_id: parsedInput.bookingId,
      p_new_slot_id: parsedInput.newSlotId,
      p_reason: parsedInput.reason,
    })
    if (error) throw toBookingAppError(error)
    if (!data?.id) {
      // 資料庫沒有回新預約：不當成成功，畫面也沒有可以導回的明細頁
      console.error('[bookings] 代改期沒有回傳新預約', { bookingId: parsedInput.bookingId })
      throw new AppError('RESCHEDULE_FAILED', '操作失敗，請稍後再試')
    }
    const newBookingId = data.id
    void notifyRescheduled(newBookingId, 'tenant')
    revalidatePath('/bookings')
    revalidatePath(`/bookings/${parsedInput.bookingId}`)
    revalidatePath(`/bookings/${newBookingId}`)
    revalidatePath('/calendar')
    revalidateTag(publicSlotsTag(session.tenantId))
    return { ok: true, newBookingId }
  })
