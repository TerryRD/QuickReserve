// src/lib/notify-leave.ts
// 請假申請的通知（預約流程 v2 第 2 階段）。
// 文案一律由下面的純函式產生；發送函式照 notify-booking.ts 的寫法：
// 後端身分連線、失敗只記錄不往外丟（通知失敗不影響已成立的動作）、對每個收件人呼叫 pushToUser（同時留下站內紀錄）。
// 學員收到的一律稱「教練」或租戶名稱，不出現 Owner／助教。紀錄只記 id，不記姓名、電話等個資。
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { pushToUser } from '@/lib/push'
import { classDispositionText, previewReason, REFUND_FAILED_TEXT } from '@/lib/booking-terms'
import {
  activeOwnerUserIds,
  loadRefundFailure,
  loadRefundOutcome,
  loadTenantMember,
  makeupSentence,
  noticeTime,
  notifyRescheduledNewCoach,
  type NoticeCopy,
  type RefundFailureCheck,
  type RefundOutcome,
} from '@/lib/notify-booking'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'

type Admin = SupabaseClient<Database>

/** 通知的事件鍵：請假申請相關的通知都歸在「請假申請」這一類（推播設定頁同一個開關） */
const LEAVE_EVENT = 'leave_request' as const

// ---------------------------------------------------------------------------
// 文案（純函式）
// ---------------------------------------------------------------------------

export type LeaveNoticeInput = {
  tenantName: string | null
  customerName: string | null
  serviceName: string | null
  /** 原預約的上課時間（顯示用） */
  startAt: string
  /** 學員寫的請假原因 */
  reason: string | null
  /** 學員想改去的時段（顯示用）；沒附時為 null */
  requestedStartAt: string | null
}

function sentence(label: string, text: string | null | undefined): string {
  const t = previewReason(text)
  return t ? `${label}：${t}。` : ''
}

/** 學員送出請假申請 → 該時段教練 */
export function buildLeaveSubmittedNotice(input: LeaveNoticeInput): NoticeCopy {
  return {
    title: '請假申請',
    body:
      `${input.customerName ?? '學員'} 對 ${input.startAt} 的 ${input.serviceName ?? '課程'} 送出請假申請，請在開課前處理。` +
      sentence('原因', input.reason) +
      (input.requestedStartAt ? `想改到 ${input.requestedStartAt}。` : ''),
  }
}

/** 到了提醒時間仍未處理 → 再提醒該時段教練一次 */
export function buildLeaveReminderNotice(input: LeaveNoticeInput): NoticeCopy {
  return {
    title: '請假申請尚未處理',
    body: `${input.customerName ?? '學員'} 對 ${input.startAt} 的 ${input.serviceName ?? '課程'} 的請假申請還沒處理，開課前沒處理就視為不同意。`,
  }
}

export type LeaveResolvedInput = LeaveNoticeInput & {
  /** leave_requests.status：approved_reschedule／approved_refund／rejected */
  status: string
  /** 教練的處理說明 */
  handleNote: string | null
  /** 同意退回時的實際結果（改發補堂時帶到期日） */
  refund?: RefundOutcome
  /**
   * 同意退回、但預約的堂數處理是「不退回」時才帶：是不是退回失敗（堂數資料對不上）。
   * failed → 寫「堂數沒有退回，請聯絡教練」；ok／unknown → 不寫堂數結果（不可寫成已退回）。
   */
  refundFailure?: RefundFailureCheck
}

/**
 * 教練處理了請假申請 → 學員。只處理三種結果；其他狀態回 null（呼叫端不發）。
 */
export function buildLeaveResolvedNotice(input: LeaveResolvedInput): NoticeCopy | null {
  const coach = input.tenantName ?? '教練'
  const service = input.serviceName ?? '課程'
  const note = sentence('處理說明', input.handleNote)
  switch (input.status) {
    case 'approved_reschedule':
      return {
        title: '請假申請已同意（改期）',
        body:
          `${coach} 同意了您的請假申請，${service} 從 ${input.startAt} 改到 ${input.requestedStartAt ?? '新的時段'}。` +
          note,
      }
    case 'approved_refund': {
      const refundText =
        input.refundFailure === 'failed'
          ? REFUND_FAILED_TEXT.customer
          : input.refundFailure !== undefined
            ? ''
            : input.refund?.kind === 'makeup'
              ? makeupSentence(input.refund.expiresAt)
              : input.refund?.kind === 'unknown'
                ? ''
                : `${classDispositionText('refunded')}。`
      return {
        title: '請假申請已同意（退回）',
        body: `${coach} 同意了您的請假申請，${input.startAt} 的 ${service} 已取消。${refundText}${note}`,
      }
    }
    case 'rejected':
      return {
        title: '請假申請未獲同意',
        body: `${coach} 不同意您對 ${input.startAt} 的 ${service} 的請假申請，預約維持不變。${note}`,
      }
    default:
      return null
  }
}

export type LeaveResolvedOwnerInput = LeaveNoticeInput & {
  /** 處理這筆申請的助教名稱；查不到時寫「助教」 */
  staffName: string | null
  /** leave_requests.status：approved_reschedule／approved_refund／rejected */
  status: string
  /** 助教的處理說明 */
  handleNote: string | null
  /** 同意退回但退回失敗（堂數資料對不上）時帶 failed，內文加一句請聯絡平台客服 */
  refundFailure?: RefundFailureCheck
}

/**
 * 助教處理了請假申請 → 教練團隊的負責人（Owner）。給教練團隊成員看的，可以寫「助教」。
 * 只處理三種結果；其他狀態回 null（呼叫端不發）。terry 2026-12-02 決定新增。
 */
export function buildLeaveResolvedOwnerNotice(input: LeaveResolvedOwnerInput): NoticeCopy | null {
  const staff = input.staffName?.trim() || '助教'
  const head = `${staff}（助教）處理了 ${input.customerName ?? '學員'} 對 ${input.startAt} 的 ${input.serviceName ?? '課程'} 的請假申請`
  const note = sentence('處理說明', input.handleNote)
  switch (input.status) {
    case 'approved_reschedule':
      return {
        title: '助教同意了請假申請（改期）',
        body: `${head}：同意改期到 ${input.requestedStartAt ?? '新的時段'}。${note}`,
      }
    case 'approved_refund':
      return {
        title: '助教同意了請假申請（退回）',
        body:
          `${head}：同意退回，這堂課已取消。${note}` +
          (input.refundFailure === 'failed' ? REFUND_FAILED_TEXT.tenant : ''),
      }
    case 'rejected':
      return {
        title: '助教不同意請假申請',
        body: `${head}：不同意，預約維持不變。${note}`,
      }
    default:
      return null
  }
}

/** 開課時仍未處理、系統自動不同意 → 學員 */
export function buildLeaveAutoRejectedNotice(input: LeaveNoticeInput): NoticeCopy {
  return {
    title: '請假申請未獲同意',
    body: `${input.tenantName ?? '教練'} 在開課前沒有處理您對 ${input.startAt} 的 ${input.serviceName ?? '課程'} 的請假申請，系統已視為不同意，預約維持不變。`,
  }
}

// ---------------------------------------------------------------------------
// 發送
// ---------------------------------------------------------------------------

type LeaveContext = {
  id: string
  tenantId: string | null
  bookingId: string
  /** 處理的人（leave_requests.handled_by）；系統處理或還沒處理時為 null */
  handledBy: string | null
  customerUserId: string
  coachUserId: string | null
  status: string
  handledBySystem: boolean
  handleNote: string | null
  /** 預約的堂數處理（bookings.class_disposition；同意退回但退回失敗時是 forfeited） */
  classDisposition: string | null
  copy: LeaveNoticeInput
}

/** 讀一筆請假申請與它的預約；讀取失敗記錄後回 null（不發通知） */
async function loadLeaveContext(admin: Admin, requestId: string): Promise<LeaveContext | null> {
  const { data, error } = await admin
    .from('leave_requests')
    .select(
      'id, tenant_id, booking_id, customer_id, reason, status, handle_note, handled_by, handled_by_system, customers(display_name), tenants(name), requested_slot:availability_slots(start_at), bookings(class_disposition, services(name), availability_slots(start_at, tenant_members(user_id)))',
    )
    .eq('id', requestId)
    .maybeSingle()
  if (error || !data) {
    console.error('[notify-leave] 讀取請假申請失敗，未發通知', requestId, error)
    return null
  }

  const row = data as unknown as {
    id: string
    tenant_id?: string | null
    booking_id: string
    handled_by?: string | null
    customer_id: string
    reason: string
    status: string
    handle_note: string | null
    handled_by_system: boolean
    customers: { display_name: string | null } | null
    tenants: { name: string } | null
    requested_slot: { start_at: string } | null
    bookings: {
      class_disposition?: string | null
      services: { name: string } | null
      availability_slots: {
        start_at: string
        tenant_members: { user_id: string | null } | null
      } | null
    } | null
  }

  return {
    id: row.id,
    tenantId: row.tenant_id ?? null,
    bookingId: row.booking_id,
    handledBy: row.handled_by ?? null,
    customerUserId: row.customer_id,
    coachUserId: row.bookings?.availability_slots?.tenant_members?.user_id ?? null,
    status: row.status,
    handledBySystem: row.handled_by_system,
    handleNote: row.handle_note,
    classDisposition: row.bookings?.class_disposition ?? null,
    copy: {
      tenantName: row.tenants?.name ?? null,
      customerName: row.customers?.display_name ?? null,
      serviceName: row.bookings?.services?.name ?? null,
      startAt: noticeTime(row.bookings?.availability_slots?.start_at),
      reason: row.reason,
      requestedStartAt: row.requested_slot ? noticeTime(row.requested_slot.start_at) : null,
    },
  }
}

/** 學員送出請假申請：通知該時段的教練（助教的時段不另通知 Owner，見計畫任務 31） */
export async function notifyLeaveSubmitted(requestId: string): Promise<void> {
  try {
    const admin = createSupabaseAdminClient()
    const ctx = await loadLeaveContext(admin, requestId)
    if (!ctx) return
    if (!ctx.coachUserId) {
      console.error('[notify-leave] 時段沒有綁定帳號的教練，未發送出通知', requestId)
      return
    }
    await pushToUser(admin, {
      userId: ctx.coachUserId,
      type: LEAVE_EVENT,
      payload: {
        ...buildLeaveSubmittedNotice(ctx.copy),
        url: `/bookings/${ctx.bookingId}`,
        tag: `leave-${requestId}`,
      },
      relatedId: requestId,
    })
  } catch (err) {
    console.error('[notify-leave-submitted]', err)
  }
}

/** 請假申請到了開課前提醒時間仍未處理：再提醒該時段的教練一次。已不在審核中就不發。 */
export async function notifyLeaveReminder(requestId: string): Promise<void> {
  try {
    const admin = createSupabaseAdminClient()
    const ctx = await loadLeaveContext(admin, requestId)
    if (!ctx) return
    if (ctx.status !== 'pending') return
    if (!ctx.coachUserId) {
      console.error('[notify-leave] 時段沒有綁定帳號的教練，未發提醒', requestId)
      return
    }
    await pushToUser(admin, {
      userId: ctx.coachUserId,
      type: LEAVE_EVENT,
      payload: {
        ...buildLeaveReminderNotice(ctx.copy),
        url: `/bookings/${ctx.bookingId}`,
        tag: `leave-${requestId}-reminder`,
      },
      relatedId: requestId,
    })
  } catch (err) {
    console.error('[notify-leave-reminder]', err)
  }
}

/**
 * 教練處理了請假申請（同意改期／同意退回／不同意）：通知學員。
 * - 同意改期：連到改期後的新預約（找不到時連到原預約）
 * - 同意退回：原購買已過期改發補堂時，內文寫補堂與到期日
 * - 系統自動不同意的申請改走 notifyLeaveAutoRejected 的文案
 */
export async function notifyLeaveResolved(requestId: string): Promise<void> {
  try {
    const admin = createSupabaseAdminClient()
    const ctx = await loadLeaveContext(admin, requestId)
    if (!ctx) return
    if (ctx.status === 'rejected' && ctx.handledBySystem) {
      await sendAutoRejected(admin, ctx)
      return
    }

    let refund: RefundOutcome | undefined
    let refundFailure: RefundFailureCheck | undefined
    let url = `/my-bookings/${ctx.bookingId}`
    let newBookingId: string | null = null
    let rescheduled: RescheduledBooking | null = null
    if (ctx.status === 'approved_refund') {
      refund = await loadRefundOutcome(admin, ctx.bookingId)
      // 同意退回卻記「不退回」：多查一次退回失敗的歷程（查不到就不寫堂數結果）
      if (ctx.classDisposition === 'forfeited') {
        refundFailure = await loadRefundFailure(admin, ctx.bookingId)
      }
    } else if (ctx.status === 'approved_reschedule') {
      rescheduled = await loadRescheduledBooking(admin, ctx.bookingId)
      newBookingId = rescheduled?.id ?? null
      if (newBookingId) url = `/my-bookings/${newBookingId}`
    }

    const notice = buildLeaveResolvedNotice({
      ...ctx.copy,
      status: ctx.status,
      handleNote: ctx.handleNote,
      refund,
      refundFailure,
    })
    if (!notice) {
      console.error('[notify-leave] 請假申請不是已處理的狀態，未發通知', requestId)
      return
    }
    await pushToUser(admin, {
      userId: ctx.customerUserId,
      type: LEAVE_EVENT,
      payload: { ...notice, url, tag: `leave-${requestId}-resolved` },
      relatedId: requestId,
    })
    const notifiedOwners = await notifyOwnersOfStaffResolution(admin, ctx, {
      newBookingId,
      refundFailure,
    })
    // 同意改期改到別的教練的時段：通知新時段的教練（與教練代改期同一則、同一套不發規則）。
    // 新時段的教練已經收到「助教同意了請假申請（改期）」（助教處理、改到 Owner 的時段）時不再發這則。
    // 同意改期時資料庫記的取消原因是空白（resolve_leave_request 傳 null 給 reschedule_booking_core），原因照樣不寫。
    if (
      rescheduled &&
      ctx.tenantId &&
      !(rescheduled.coachUserId && notifiedOwners.has(rescheduled.coachUserId))
    ) {
      await notifyRescheduledNewCoach(admin, {
        tenantId: ctx.tenantId,
        newBookingId: rescheduled.id,
        operatorUserId: ctx.handledBy,
        oldCoachUserId: ctx.coachUserId,
        newCoachUserId: rescheduled.coachUserId,
        customerName: ctx.copy.customerName,
        serviceName: ctx.copy.serviceName,
        oldStartAt: ctx.copy.startAt,
        newStartAt: noticeTime(rescheduled.startAt),
        reason: null,
      })
    }
  } catch (err) {
    console.error('[notify-leave-resolved]', err)
  }
}

/**
 * 助教處理了請假申請 → 通知教練團隊的負責人（Owner；terry 2026-12-02 決定新增）。
 * 只有處理的人是助教才發：Owner 自己處理、系統自動不同意（呼叫前已排除）、查不到處理的人都不發；
 * 處理的人本身不收（不通知到自己），同一位 Owner 只發一次。
 * 查成員身分或 Owner 名單失敗時不發（不確定是不是助教，不亂發）。失敗只記錄、不往外丟。
 * 同意改期時連到教練端的新預約明細（找不到時連原預約）。
 * 回傳這次要通知的 Owner（沒有要通知時是空集合）：同意改期時，這些人不再另收「有預約改到您的時段」
 * （terry 2026-12-08 看板第 2 題選 2：一個請假處理只發一則給 Owner）。
 */
async function notifyOwnersOfStaffResolution(
  admin: Admin,
  ctx: LeaveContext,
  extra: { newBookingId: string | null; refundFailure: RefundFailureCheck | undefined },
): Promise<Set<string>> {
  let recipients = new Set<string>()
  try {
    if (ctx.handledBySystem || !ctx.handledBy || !ctx.tenantId) return recipients
    const handler = await loadTenantMember(admin, ctx.tenantId, ctx.handledBy)
    if (handler === 'error') {
      console.error('[notify-leave] 讀取處理人身分失敗，未通知負責人', ctx.id)
      return recipients
    }
    if (!handler || handler.role !== 'staff') return recipients

    const notice = buildLeaveResolvedOwnerNotice({
      ...ctx.copy,
      staffName: handler.name,
      status: ctx.status,
      handleNote: ctx.handleNote,
      refundFailure: extra.refundFailure,
    })
    if (!notice) return recipients

    const owners = await activeOwnerUserIds(admin, ctx.tenantId)
    recipients = new Set((owners ?? []).filter((uid) => uid !== ctx.handledBy))
    const bookingId =
      ctx.status === 'approved_reschedule' && extra.newBookingId
        ? extra.newBookingId
        : ctx.bookingId
    for (const ownerUserId of recipients) {
      await pushToUser(admin, {
        userId: ownerUserId,
        type: LEAVE_EVENT,
        payload: {
          ...notice,
          url: `/bookings/${bookingId}`,
          tag: `leave-${ctx.id}-owner`,
        },
        relatedId: ctx.id,
      })
    }
  } catch (err) {
    console.error('[notify-leave] 通知負責人失敗', ctx.id, err)
  }
  return recipients
}

/** 開課時仍未處理、系統自動不同意：通知學員。不是系統自動不同意的申請不發。 */
export async function notifyLeaveAutoRejected(requestId: string): Promise<void> {
  try {
    const admin = createSupabaseAdminClient()
    const ctx = await loadLeaveContext(admin, requestId)
    if (!ctx) return
    if (ctx.status !== 'rejected' || !ctx.handledBySystem) {
      console.error('[notify-leave] 請假申請不是系統自動不同意，未發通知', requestId)
      return
    }
    await sendAutoRejected(admin, ctx)
  } catch (err) {
    console.error('[notify-leave-auto-rejected]', err)
  }
}

async function sendAutoRejected(admin: Admin, ctx: LeaveContext): Promise<void> {
  await pushToUser(admin, {
    userId: ctx.customerUserId,
    type: LEAVE_EVENT,
    payload: {
      ...buildLeaveAutoRejectedNotice(ctx.copy),
      url: `/my-bookings/${ctx.bookingId}`,
      tag: `leave-${ctx.id}-resolved`,
    },
    relatedId: ctx.id,
  })
}

type RescheduledBooking = {
  id: string
  /** 新時段的教練（沒有綁定帳號時 null） */
  coachUserId: string | null
  startAt: string | null
}

/** 同意改期後的新預約（id、新時段的教練與開課時間）；查不到回 null（通知改連到原預約） */
async function loadRescheduledBooking(
  admin: Admin,
  oldBookingId: string,
): Promise<RescheduledBooking | null> {
  try {
    const { data, error } = await admin
      .from('bookings')
      .select('id, availability_slots(start_at, tenant_members(user_id))')
      .eq('rescheduled_from_booking_id', oldBookingId)
      .maybeSingle()
    if (error) {
      console.error('[notify-leave] 讀取改期後的預約失敗，通知改連到原預約', oldBookingId, error)
      return null
    }
    if (!data) return null
    const slot = data.availability_slots as {
      start_at: string
      tenant_members: { user_id: string | null } | null
    } | null
    return {
      id: data.id,
      coachUserId: slot?.tenant_members?.user_id ?? null,
      startAt: slot?.start_at ?? null,
    }
  } catch (err) {
    console.error('[notify-leave] 讀取改期後的預約失敗，通知改連到原預約', oldBookingId, err)
    return null
  }
}
