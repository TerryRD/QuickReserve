'use server'

// 學員的請假申請（計畫任務 18 Step 4）：送出、撤回、查「想改去的時段」。
// 真正的把關在資料庫函式 submit_leave_request／withdraw_leave_request（20261203100300）。

import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { actionClient } from '@/lib/safe-action'
import { requireSession } from '@/lib/auth/get-session'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { AppError } from '@/lib/errors'
import { BOOKING_RPC_ERROR_MESSAGE, toBookingAppError } from '@/lib/booking-rpc-errors'
import { notifyLeaveSubmitted } from '@/lib/notify-leave'
import { leaveSlotRange, toLeaveSlotOptions } from './leave-slots'
import { toLeaveSubmitError } from './leave-error-messages'

const REASON_MAX = 500
const SLOTS_FAILED_MESSAGE = '目前無法取得可以改去的時段，請稍後再試'

const SubmitLeaveSchema = z.object({
  bookingId: z.string().uuid(),
  // String.prototype.trim 會去掉全形空白，與資料庫函式的去頭尾空白一致
  reason: z
    .string()
    .trim()
    .min(1, BOOKING_RPC_ERROR_MESSAGE.REASON_REQUIRED)
    .max(REASON_MAX, BOOKING_RPC_ERROR_MESSAGE.REASON_TOO_LONG),
  requestedSlotId: z.string().uuid().optional().nullable(),
})

export const submitLeaveRequestAction = actionClient
  .inputSchema(SubmitLeaveSchema)
  .action(async ({ parsedInput }) => {
    await requireSession()
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase.rpc('submit_leave_request', {
      p_booking_id: parsedInput.bookingId,
      p_reason: parsedInput.reason,
      p_requested_slot_id: parsedInput.requestedSlotId ?? undefined,
    })
    // 送出時資料庫會再檢查「想改去的時段」還能不能約，被擋時回傳錯誤代碼（與改期相同：SAME_SLOT、SLOT_NOT_FOUND、
    // SLOT_UNAVAILABLE、CROSS_TENANT、SERVICE_MISMATCH、SLOT_PAST、SLOT_FULL、ALREADY_BOOKED、LATE_CANCEL_NO_REBOOK、
    // PURCHASE_EXPIRES_BEFORE_CLASS）。一律經 booking-rpc-errors 轉成白話，改期口吻的幾句由 toLeaveSubmitError 換成請假的說法。
    // ★ 之後 SQL 多回新的代碼時，對照加在 booking-rpc-errors；對照不到的會顯示通用訊息（不會把代碼顯示出來）。
    if (error) throw toLeaveSubmitError(toBookingAppError(error))

    const requestId = (data as { id?: string } | null)?.id
    if (requestId) {
      void notifyLeaveSubmitted(requestId)
    } else {
      // 申請已成立，只是拿不到編號：畫面照成功處理，通知無法發送，留紀錄供排查
      console.error('[leave] 送出成功但沒有回傳申請編號，未發通知', parsedInput.bookingId)
    }
    revalidatePath('/my-bookings', 'layout')
    return { ok: true as const }
  })

const WithdrawLeaveSchema = z.object({ requestId: z.string().uuid() })

export const withdrawLeaveRequestAction = actionClient
  .inputSchema(WithdrawLeaveSchema)
  .action(async ({ parsedInput }) => {
    await requireSession()
    const supabase = await createSupabaseServerClient()
    const { error } = await supabase.rpc('withdraw_leave_request', {
      p_request_id: parsedInput.requestId,
    })
    if (error) throw toBookingAppError(error)
    revalidatePath('/my-bookings', 'layout')
    return { ok: true as const }
  })

const LeaveSlotsSchema = z.object({ bookingId: z.string().uuid() })

/**
 * 請假對話框的「想改去的時段」：同一位教練、同一個服務、接下來 LEAVE_RESCHEDULE_RANGE_DAYS 天、還有名額，排除原時段。
 * 讀取失敗一律丟出錯誤（畫面顯示讀取失敗），不回空陣列冒充「沒有時段」。
 */
export const listLeaveSlotOptionsAction = actionClient
  .inputSchema(LeaveSlotsSchema)
  .action(async ({ parsedInput }) => {
    const session = await requireSession()
    const supabase = await createSupabaseServerClient()

    const { data: booking, error: bookingError } = await supabase
      .from('bookings')
      .select('id, tenant_id, service_id, slot_id')
      .eq('id', parsedInput.bookingId)
      .eq('customer_id', session.userId)
      .maybeSingle()
    if (bookingError) {
      console.error('[leave] 讀取預約失敗', bookingError)
      throw new AppError('LEAVE_SLOTS_UNAVAILABLE', SLOTS_FAILED_MESSAGE)
    }
    if (!booking) {
      throw new AppError('BOOKING_NOT_FOUND', BOOKING_RPC_ERROR_MESSAGE.BOOKING_NOT_FOUND)
    }

    const { from, to } = leaveSlotRange(new Date())
    const { data, error } = await supabase.rpc('public_bookable_slots', {
      p_tenant_id: booking.tenant_id,
      p_service_id: booking.service_id,
      p_from: from,
      p_to: to,
    })
    if (error || !Array.isArray(data)) {
      console.error('[leave] 讀取可以改去的時段失敗', error)
      throw new AppError('LEAVE_SLOTS_UNAVAILABLE', SLOTS_FAILED_MESSAGE)
    }
    try {
      return { slots: toLeaveSlotOptions(data, booking.slot_id) }
    } catch (err) {
      console.error('[leave] 時段資料不完整', err)
      throw new AppError('LEAVE_SLOTS_UNAVAILABLE', SLOTS_FAILED_MESSAGE)
    }
  })
