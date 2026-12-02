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
import { notifyLeaveResolved } from '@/lib/notify-leave'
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

/** 處理說明上限，與資料庫 resolve_leave_request 的 REASON_TOO_LONG、leave_requests.handle_note 的檢查一致 */
const HANDLE_NOTE_MAX = 500

const ResolveLeaveSchema = z
  .object({
    requestId: z.string().uuid(),
    decision: z.enum(['approve_reschedule', 'approve_refund', 'reject']),
    note: z
      .string()
      .trim()
      .max(HANDLE_NOTE_MAX, `處理說明請不要超過 ${HANDLE_NOTE_MAX} 字`)
      .optional(),
  })
  // 不同意必填處理說明；同意改期、同意退回選填（terry 2026-11-26 決議 N2）
  .refine((v) => v.decision !== 'reject' || !!v.note, {
    message: '選擇不同意時請填寫處理說明',
    path: ['note'],
  })

// 教練處理請假申請（示意圖 M8）：同意改期／同意退回／不同意。
// 權限（Owner 或原時段的助教）、開課前、時段名額等由資料庫函式 resolve_leave_request 把關。
// 通知只發 notifyLeaveResolved：同意改期、同意退回的結果也由它通知學員，不另發預約變動或改期的通知。
export const resolveLeaveRequestAction = actionClient
  .inputSchema(ResolveLeaveSchema)
  .action(async ({ parsedInput }) => {
    const session = await requireTenantMember()
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase.rpc('resolve_leave_request', {
      p_request_id: parsedInput.requestId,
      p_decision: parsedInput.decision,
      ...(parsedInput.note ? { p_note: parsedInput.note } : {}),
    })
    if (error) throw toBookingAppError(error)
    void notifyLeaveResolved(parsedInput.requestId)

    // resolve_leave_request 回傳處理後的請假申請（不含新預約）。
    // 同意改期的新預約要另外查：資料庫 reschedule_booking_core 建立新預約時把 rescheduled_from_booking_id 指回原預約。
    const bookingId = data?.booking_id
    let newBookingId: string | null = null
    if (bookingId && parsedInput.decision === 'approve_reschedule') {
      const { data: moved, error: movedError } = await supabase
        .from('bookings')
        .select('id')
        .eq('rescheduled_from_booking_id', bookingId)
        .eq('tenant_id', session.tenantId)
        .maybeSingle()
      // 處理已經成功，查不到新預約只影響新預約明細頁的重新整理，不當成失敗
      if (movedError) console.error('[bookings] 讀取改期後的預約失敗', movedError)
      newBookingId = moved?.id ?? null
    }
    if (!bookingId) {
      console.error('[bookings] 處理請假申請沒有回傳預約', { requestId: parsedInput.requestId })
    }

    revalidatePath('/bookings')
    if (bookingId) revalidatePath(`/bookings/${bookingId}`)
    if (newBookingId) revalidatePath(`/bookings/${newBookingId}`)
    revalidatePath('/calendar')
    revalidatePath('/dashboard')
    revalidateTag(publicSlotsTag(session.tenantId))
    return { ok: true }
  })
