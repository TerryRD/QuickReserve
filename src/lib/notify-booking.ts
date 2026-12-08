import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { pushToUser } from '@/lib/push'
import { previewReason, REFUND_FAILED_TEXT } from '@/lib/booking-terms'
import { memberDisplayName } from '@/lib/auth/display-name'
import { formatTaipeiDate, formatTaipeiDateTime, taipeiDateKey } from '@/lib/taipei-time'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'

export type BookingEvent = 'created' | 'confirmed' | 'cancelled'

export type NoticeCopy = { title: string; body: string }

type Admin = SupabaseClient<Database>

/**
 * 退回的實際結果（第 2 階段起退回可能改發補堂）。
 * - makeup：原購買已過期，改發 1 堂補堂；expiresAt 是補堂的到期時間
 * - unknown：查不到結果；內文不寫堂數結果，避免寫錯（例如其實是補堂卻寫成已退回）
 * 沒帶（undefined）＝照預約上的堂數處理寫。
 */
export type RefundOutcome = { kind: 'makeup'; expiresAt: string } | { kind: 'unknown' }

/**
 * 堂數處理記「不退回」的取消，是不是「該退卻沒退到」（這筆預約有 booking.refund_failed 歷程）。
 * - failed：有失敗歷程（堂數資料對不上，系統沒有退回）
 * - ok：沒有失敗歷程（照原本「不退回」的說法）
 * - unknown：查詢失敗；內文不寫堂數結果（不可當成有退到，也不可寫成「已過取消期限」）
 * 只在預約的堂數處理是「不退回」時才查、才帶；沒帶＝照預約上的堂數處理寫。
 */
export type RefundFailureCheck = 'failed' | 'ok' | 'unknown'

/** 退回時發了補堂，給學員的一句（含到期日，台灣日期） */
export function makeupSentence(expiresAt: string): string {
  return `原本的堂數已過期，改發補堂 1 堂，請在 ${formatTaipeiDate(expiresAt)} 前使用。`
}

/** 教練端、學員端的課程時間一律用台灣時間、含年份 */
export function noticeTime(iso: string | null | undefined): string {
  return iso ? formatTaipeiDateTime(iso, { withYear: true }) : ''
}

/** 時段層級的通知（成班、關閉時段）連到行事曆的那一週 */
export function calendarWeekUrl(slotStartAt: string | null | undefined): string {
  return slotStartAt ? `/calendar?week=${taipeiDateKey(slotStartAt)}` : '/calendar'
}

export type CancelNoticeInput = {
  tenantName: string | null
  customerName: string | null
  serviceName: string | null
  /** 已換算成顯示用的上課時間 */
  startAt: string
  /** bookings.cancel_category */
  category: string | null
  /** bookings.cancel_reason */
  reason: string | null
  /** bookings.class_disposition */
  disposition: string | null
  /** bookings.cancel_actor_role */
  actorRole: string | null
  /** 退回的實際結果；只影響給學員的堂數結果句 */
  refund?: RefundOutcome
  /** 堂數處理是「不退回」時，是不是退回失敗（見 RefundFailureCheck） */
  refundFailure?: RefundFailureCheck
}

export type CancelNotice = {
  /** 給學員 */
  toCustomer?: NoticeCopy
  /** 給時段負責成員 */
  toCoach?: NoticeCopy
  /** 給租戶所有 Owner（助教操作時，§12） */
  toOwners?: NoticeCopy
}

/** 推播內文的原因句；過長時截斷（與教練端清單摘要同長度），完整原因在明細頁看 */
function reasonSentence(reason: string | null): string {
  const r = previewReason(reason)
  return r ? `原因：${r}。` : ''
}

/** 教練取消／拒絕時給學員的堂數結果句 */
function coachDispositionSentence(
  disposition: string | null,
  refund?: RefundOutcome,
  refundFailure?: RefundFailureCheck,
): string {
  if (disposition === 'forfeited' && refundFailure === 'failed') return REFUND_FAILED_TEXT.customer
  if (disposition === 'forfeited' && refundFailure === 'unknown') return ''
  if (disposition === 'refunded' && refund) {
    return refund.kind === 'makeup' ? makeupSentence(refund.expiresAt) : ''
  }
  switch (disposition) {
    case 'refunded':
      return '已退回 1 堂。'
    case 'forfeited':
      return '不退回。'
    case 'transferred':
      return '已轉到新預約。'
    default:
      return ''
  }
}

/** 購買申請被拒絕時給學員的內文；沒有原因時不加冒號那段 */
export function purchaseRejectedBody(tenantName: string | null, reason: string | null): string {
  const r = reason?.trim()
  return `${tenantName ?? '教練'} 已拒絕您的購買申請${r ? `：${r}` : ''}`
}

/**
 * 組出取消（含改期）通知的標題與內文。純函式，不查資料庫。
 * 學員收到的一律稱「教練」（或租戶名稱），不出現 Owner／助教。
 */
export function buildCancelNotice(input: CancelNoticeInput): CancelNotice {
  const customer = input.customerName ?? '學員'
  const coach = input.tenantName ?? '教練'
  // 只有堂數處理是「不退回」時才看退回失敗與否
  const failure = input.disposition === 'forfeited' ? input.refundFailure : undefined

  if (input.category === 'rescheduled') {
    return {
      toCoach: {
        title: '預約已改期',
        body: `${customer} 將預約改期（原時間 ${input.startAt}）`,
      },
    }
  }

  // 請假同意退回：學員由 notifyLeaveResolved 通知（內文要帶教練的處理說明，這裡讀不到），這裡不重複發
  if (input.category === 'leave') return {}

  // 學員臨時取消（教練代登，只限 Owner）：不退回；第 4 階段前沒有異議入口，先請學員聯絡教練
  if (input.category === 'late_cancel') {
    return {
      toCustomer: {
        title: '預約已取消（不退回）',
        body:
          `${coach} 登記您臨時取消 ${input.startAt} 的課，這 1 堂不退回。` +
          reasonSentence(input.reason) +
          '如有疑問請聯絡教練。',
      },
    }
  }

  if (input.actorRole === 'customer') {
    return {
      toCoach: {
        title: '預約已取消',
        body:
          `${customer} 取消了預約（${input.startAt}）。${reasonSentence(input.reason)}` +
          (failure === 'failed'
            ? REFUND_FAILED_TEXT.tenant
            : failure === 'unknown'
              ? ''
              : input.disposition === 'forfeited'
                ? '已過取消期限，不退回。'
                : input.disposition === 'refunded'
                  ? '已退回 1 堂。'
                  : ''),
      },
    }
  }

  if (input.actorRole === 'owner' || input.actorRole === 'staff') {
    const rejected = input.category === 'coach_rejected'
    const notice: CancelNotice = {
      toCustomer: {
        title: rejected ? '預約未被接受' : '預約已取消',
        body:
          `${coach} ${rejected ? '未接受您的預約' : '取消了您的預約'}（${input.startAt}）。` +
          reasonSentence(input.reason) +
          coachDispositionSentence(input.disposition, input.refund, failure),
      },
    }
    if (input.actorRole === 'staff') {
      notice.toOwners = {
        title: rejected ? '助教拒絕了預約' : '助教取消了預約',
        body:
          `${customer} 的 ${input.serviceName ?? ''}（${input.startAt}）。${reasonSentence(input.reason)}` +
          (failure === 'failed' ? REFUND_FAILED_TEXT.tenant : ''),
      }
    }
    return notice
  }

  // 系統取消（人數不足）由 notifyGroupAutoCancel 通知
  return {}
}

/** 預約成立（取代第 1 階段的「新預約申請」）：給該時段教練。純函式。 */
export function buildBookingCreatedNotice(input: {
  customerName: string | null
  serviceName: string | null
  startAt: string
}): NoticeCopy {
  return {
    title: '新預約',
    body: `${input.customerName ?? '學員'} 預約了 ${input.serviceName ?? '課程'}（${input.startAt}），已成立`,
  }
}

/** 成班：給學員與給教練各一種說法。純函式。 */
export function buildSlotFormedNotice(input: {
  tenantName: string | null
  serviceName: string | null
  startAt: string
  activeCount: number
}): { toCustomer: NoticeCopy; toCoach: NoticeCopy } {
  const service = input.serviceName ?? '課程'
  return {
    toCustomer: {
      title: '已成班，確定開課',
      body: `${input.tenantName ?? '教練'} 的 ${service}（${input.startAt}）已達開班人數，確定開課。`,
    },
    toCoach: {
      title: '已成班，確定開課',
      body: `${service}（${input.startAt}）已達開班人數（目前 ${input.activeCount} 人），確定開課。`,
    },
  }
}

/**
 * 改期：學員自己改期 → 給教練；教練代改期 → 給學員（含原因）。純函式。
 * 學員收到的一律稱「教練」或租戶名稱，不出現 Owner／助教。
 */
export function buildRescheduledNotice(input: {
  by: 'customer' | 'tenant'
  tenantName: string | null
  customerName: string | null
  serviceName: string | null
  oldStartAt: string
  newStartAt: string
  reason: string | null
}): NoticeCopy {
  const service = input.serviceName ?? '課程'
  if (input.by === 'tenant') {
    return {
      title: '教練幫您改期了',
      body:
        `${input.tenantName ?? '教練'} 幫您把 ${service} 從 ${input.oldStartAt} 改到 ${input.newStartAt}。` +
        reasonSentence(input.reason),
    }
  }
  return {
    title: '預約已改期',
    body:
      `${input.customerName ?? '學員'} 把 ${service} 從 ${input.oldStartAt} 改到 ${input.newStartAt}。` +
      reasonSentence(input.reason),
  }
}

/**
 * 教練代改期、改到別的教練的時段：給新時段的教練（教練團隊成員看的，可以寫成員名稱）。純函式。
 * operatorName：做這次改期的成員名稱；查不到時寫「其他教練」。
 */
export function buildRescheduledNewCoachNotice(input: {
  operatorName: string | null
  customerName: string | null
  serviceName: string | null
  oldStartAt: string
  newStartAt: string
  reason: string | null
}): NoticeCopy {
  return {
    title: '有預約改到您的時段',
    body:
      `${input.operatorName?.trim() || '其他教練'} 把 ${input.customerName ?? '學員'} 的 ${input.serviceName ?? '課程'} ` +
      `從 ${input.oldStartAt} 改到您 ${input.newStartAt} 的時段。` +
      reasonSentence(input.reason),
  }
}

/** 助教關閉時段：給 Owner 的一則（每位學員各自收到教練取消的通知）。純函式。 */
export function buildSlotClosedOwnerNotice(input: {
  serviceName: string | null
  startAt: string
  cancelledCount: number
  reason: string | null
  /** 其中堂數退回失敗的筆數（沒帶或 0＝不提） */
  refundFailedCount?: number
}): NoticeCopy {
  const failed = input.refundFailedCount ?? 0
  return {
    title: '助教關閉了時段',
    body:
      `${input.serviceName ?? '課程'}（${input.startAt}）已關閉，取消了 ${input.cancelledCount} 筆預約。` +
      reasonSentence(input.reason) +
      (failed > 0 ? `其中 ${failed} 筆${REFUND_FAILED_TEXT.tenant}` : ''),
  }
}

/**
 * 人數不足、系統自動取消：給學員與給該時段教練的文案。純函式。
 * refundFailure：這位學員這筆預約是不是退回失敗（沒帶＝照原本「已退回」的說法）。
 */
export function buildGroupAutoCancelNotice(input: {
  serviceName: string
  startAt: string
  refundFailure?: RefundFailureCheck
}): { toCustomer: NoticeCopy; toCoach: NoticeCopy } {
  const head = `${input.serviceName} (${input.startAt})`
  switch (input.refundFailure) {
    case 'failed':
      return {
        toCustomer: {
          title: '課程取消',
          body: `${head} 因人數不足取消，${REFUND_FAILED_TEXT.customer}`,
        },
        toCoach: {
          title: '團班取消',
          body: `${head} 因人數不足，系統已自動取消。有學員的${REFUND_FAILED_TEXT.tenant}`,
        },
      }
    case 'unknown':
      // 查不到有沒有退到：不提堂數，不冒充「已退回」
      return {
        toCustomer: { title: '課程取消', body: `${head} 因人數不足取消。` },
        toCoach: { title: '團班取消', body: `${head} 因人數不足，系統已自動取消。` },
      }
    default:
      return {
        toCustomer: { title: '課程取消', body: `${head} 因人數不足取消，已退回 1 堂。` },
        toCoach: {
          title: '團班取消',
          body: `${head} 因人數不足，系統已自動取消，並把堂數退回給學員。`,
        },
      }
  }
}

/**
 * Fire-and-forget push notifications for booking lifecycle events.
 * Uses admin client so it can read other users' subscriptions and write logs.
 *
 * Failures are logged but never thrown — booking actions must succeed even
 * if notifications fail.
 */
export async function notifyBookingChange(
  bookingId: string,
  event: BookingEvent,
  _triggeredByUserId: string,
): Promise<void> {
  try {
    const admin = createSupabaseAdminClient()
    const booking = await loadBookingForNotice(admin, bookingId)
    if (!booking) return

    if (event === 'created' && booking.memberUserId) {
      await pushToUser(admin, {
        userId: booking.memberUserId,
        type: 'booking_created',
        payload: {
          ...buildBookingCreatedNotice({
            customerName: booking.customerName,
            serviceName: booking.serviceName,
            startAt: booking.startAt,
          }),
          url: `/bookings/${bookingId}`,
          tag: `booking-${bookingId}`,
        },
        relatedId: bookingId,
      })
    } else if (event === 'confirmed' && booking.customerUserId) {
      await pushToUser(admin, {
        userId: booking.customerUserId,
        type: 'booking_confirmed',
        payload: {
          title: '預約已確認',
          body: `${booking.tenantName ?? ''} 確認您的 ${booking.serviceName ?? ''} (${booking.startAt})`,
          url: '/my-bookings',
          tag: `booking-${bookingId}`,
        },
        relatedId: bookingId,
      })
    } else if (event === 'cancelled') {
      await sendCancelNotices(admin, booking, { notifyOwners: true })
    }
  } catch (err) {
    console.error('[notify-booking]', err)
  }
}

/** 通知要用的一筆預約（已整理成平的欄位；時間已換成台灣時間的顯示字串） */
type BookingForNotice = {
  id: string
  tenantId: string
  customerUserId: string
  memberUserId: string | null
  customerName: string | null
  serviceName: string | null
  tenantName: string | null
  /** 顯示用的上課時間 */
  startAt: string
  /** 原始的上課時間（ISO），算連結用 */
  startAtIso: string | null
  cancelCategory: string | null
  cancelReason: string | null
  classDisposition: string | null
  cancelActorRole: string | null
}

/** 讀一筆預約；讀取失敗記錄後回 null（不發通知） */
async function loadBookingForNotice(
  admin: Admin,
  bookingId: string,
): Promise<BookingForNotice | null> {
  const { data: booking, error } = await admin
    .from('bookings')
    .select(
      'id, tenant_id, customer_id, cancel_category, cancel_reason, class_disposition, cancel_actor_role, customers(display_name), services(name), availability_slots(start_at, tenant_members(user_id)), tenants(name, slug)',
    )
    .eq('id', bookingId)
    .maybeSingle()
  if (error) {
    console.error('[notify-booking] 讀取預約失敗', error)
    return null
  }
  if (!booking) return null

  const customer = booking.customers as { display_name: string | null } | null
  const service = booking.services as { name: string } | null
  const slot = booking.availability_slots as {
    start_at: string
    tenant_members: { user_id: string | null } | null
  } | null
  const tenant = booking.tenants as { name: string; slug: string } | null

  return {
    id: booking.id,
    tenantId: booking.tenant_id,
    customerUserId: booking.customer_id,
    memberUserId: slot?.tenant_members?.user_id ?? null,
    customerName: customer?.display_name ?? null,
    serviceName: service?.name ?? null,
    tenantName: tenant?.name ?? null,
    startAt: noticeTime(slot?.start_at),
    startAtIso: slot?.start_at ?? null,
    cancelCategory: booking.cancel_category,
    cancelReason: booking.cancel_reason,
    classDisposition: booking.class_disposition,
    cancelActorRole: booking.cancel_actor_role,
  }
}

/**
 * 退回時有沒有改發補堂（補堂的 source_booking_id 指回這筆預約）。
 * 沒有補堂回 undefined；查詢失敗回 unknown（內文不寫堂數結果，不冒充「已退回」）。
 * 請假同意退回的通知（notify-leave.ts）也用這一支。
 */
export async function loadRefundOutcome(
  admin: Admin,
  bookingId: string,
): Promise<RefundOutcome | undefined> {
  try {
    const { data, error } = await admin
      .from('customer_purchases')
      .select('expires_at')
      .eq('source_booking_id', bookingId)
      .eq('origin', 'makeup')
      .maybeSingle()
    if (error) {
      console.error('[notify-booking] 讀取補堂失敗，通知不寫堂數結果', bookingId, error)
      return { kind: 'unknown' }
    }
    if (!data) return undefined
    return data.expires_at ? { kind: 'makeup', expiresAt: data.expires_at } : { kind: 'unknown' }
  } catch (err) {
    console.error('[notify-booking] 讀取補堂失敗，通知不寫堂數結果', bookingId, err)
    return { kind: 'unknown' }
  }
}

/**
 * 這筆預約有沒有「堂數退回失敗」的歷程（資料庫退不回去時會寫 booking.refund_failed）。
 * 查詢失敗回 unknown——呼叫端改用不提堂數的說法，不可當成有退到。
 * 只在預約的堂數處理是「不退回」時呼叫（請假同意退回的通知也用這一支）。
 */
export async function loadRefundFailure(
  admin: Admin,
  bookingId: string,
): Promise<RefundFailureCheck> {
  try {
    const { data, error } = await admin
      .from('activity_log')
      .select('id')
      .eq('booking_id', bookingId)
      .eq('event', 'booking.refund_failed')
    if (error || !data) {
      console.error('[notify-booking] 讀取退回失敗紀錄失敗，通知不寫堂數結果', bookingId, error)
      return 'unknown'
    }
    return data.length > 0 ? 'failed' : 'ok'
  } catch (err) {
    console.error('[notify-booking] 讀取退回失敗紀錄失敗，通知不寫堂數結果', bookingId, err)
    return 'unknown'
  }
}

/**
 * 人數不足自動取消的那一筆預約有沒有退回失敗。排程只給學員與上課時間（沒有預約 id），
 * 所以查這位學員的退回失敗歷程，再挑出「人數不足取消、上課時間相同」的那一筆。
 * 查詢失敗回 unknown（不可當成有退到）。
 */
async function loadAutoCancelRefundFailure(
  admin: Admin,
  customerId: string,
  slotStartAt: string,
): Promise<RefundFailureCheck> {
  try {
    const { data, error } = await admin
      .from('activity_log')
      .select('booking_id, bookings(cancel_category, availability_slots(start_at))')
      .eq('customer_id', customerId)
      .eq('event', 'booking.refund_failed')
    if (error || !data) {
      console.error('[notify-group-auto-cancel] 讀取退回失敗紀錄失敗，通知不寫堂數結果', error)
      return 'unknown'
    }
    const target = new Date(slotStartAt).getTime()
    const rows = data as unknown as {
      bookings: {
        cancel_category: string | null
        availability_slots: { start_at: string } | null
      } | null
    }[]
    const hit = rows.some(
      (r) =>
        r.bookings?.cancel_category === 'under_min' &&
        r.bookings.availability_slots != null &&
        new Date(r.bookings.availability_slots.start_at).getTime() === target,
    )
    return hit ? 'failed' : 'ok'
  } catch (err) {
    console.error('[notify-group-auto-cancel] 讀取退回失敗紀錄失敗，通知不寫堂數結果', err)
    return 'unknown'
  }
}

/**
 * 租戶在職的 Owner。查詢失敗記錄後回 null——呼叫端不發，log 看得出是查詢失敗，
 * 不以空名單冒充「沒有 Owner」。
 */
export async function activeOwnerUserIds(admin: Admin, tenantId: string): Promise<string[] | null> {
  const { data, error } = await admin
    .from('tenant_members')
    .select('user_id')
    .eq('tenant_id', tenantId)
    .eq('role', 'owner')
    .eq('status', 'active')
  if (error || !data) {
    console.error('[notify-booking] 讀取 Owner 失敗，未通知 Owner', tenantId, error)
    return null
  }
  return data.flatMap((o) => (o.user_id ? [o.user_id] : []))
}

/**
 * 已取消的一筆預約：依取消紀錄通知學員／教練／Owner。
 * 取消紀錄讀不到（沒有取消人身分）時不發，因為決定不了通知對象。
 * 回傳這筆的退回失敗檢查結果（有查才有；關閉時段給 Owner 的那則要算筆數）。
 */
async function sendCancelNotices(
  admin: Admin,
  booking: BookingForNotice,
  options: { notifyOwners: boolean },
): Promise<RefundFailureCheck | undefined> {
  if (!booking.cancelActorRole) {
    console.error('[notify-booking] 取消的預約沒有取消紀錄，無法決定通知對象', booking.id)
    return undefined
  }

  // 堂數處理記「不退回」：可能是該退卻沒退到（堂數資料對不上），多查一次退回失敗的歷程。
  // 學員臨時取消本來就不退回；改期、請假的通知不在這裡寫堂數結果，都不用查。
  const refundFailure =
    booking.classDisposition === 'forfeited' &&
    booking.cancelCategory !== 'late_cancel' &&
    booking.cancelCategory !== 'rescheduled' &&
    booking.cancelCategory !== 'leave'
      ? await loadRefundFailure(admin, booking.id)
      : undefined

  // 教練取消且退回：原購買已過期時改發補堂，學員的通知要寫補堂與到期日
  const coachRefund =
    (booking.cancelActorRole === 'owner' || booking.cancelActorRole === 'staff') &&
    booking.classDisposition === 'refunded' &&
    booking.cancelCategory !== 'rescheduled' &&
    booking.cancelCategory !== 'leave' &&
    booking.cancelCategory !== 'late_cancel'
  const refund = coachRefund ? await loadRefundOutcome(admin, booking.id) : undefined

  const notice = buildCancelNotice({
    tenantName: booking.tenantName,
    customerName: booking.customerName,
    serviceName: booking.serviceName,
    startAt: booking.startAt,
    category: booking.cancelCategory,
    reason: booking.cancelReason,
    disposition: booking.classDisposition,
    actorRole: booking.cancelActorRole,
    refund,
    refundFailure,
  })

  if (notice.toCustomer && booking.customerUserId) {
    await pushToUser(admin, {
      userId: booking.customerUserId,
      type: 'booking_cancelled',
      payload: {
        ...notice.toCustomer,
        url: `/my-bookings/${booking.id}`,
        tag: `booking-${booking.id}`,
      },
      relatedId: booking.id,
    })
  }
  if (notice.toCoach && booking.memberUserId) {
    await pushToUser(admin, {
      userId: booking.memberUserId,
      // 改期時給教練的是「預約已改期」，其餘是學員自己取消
      type: booking.cancelCategory === 'rescheduled' ? 'booking_rescheduled' : 'booking_cancelled',
      payload: {
        ...notice.toCoach,
        url: `/bookings/${booking.id}`,
        tag: `booking-${booking.id}`,
      },
      relatedId: booking.id,
    })
  }
  if (notice.toOwners && options.notifyOwners) {
    const owners = await activeOwnerUserIds(admin, booking.tenantId)
    for (const ownerUserId of owners ?? []) {
      await pushToUser(admin, {
        userId: ownerUserId,
        type: 'booking_cancelled',
        payload: {
          ...notice.toOwners,
          url: `/bookings/${booking.id}`,
          tag: `booking-${booking.id}-owner`,
        },
        relatedId: booking.id,
      })
    }
  }
  return refundFailure
}

export async function notifyPurchaseDecision(
  purchaseId: string,
  decision: 'approved' | 'rejected',
  _triggeredByUserId: string,
): Promise<void> {
  try {
    const admin = createSupabaseAdminClient()
    const { data: p } = await admin
      .from('customer_purchases')
      .select(
        'id, customer_id, classes_total, rejected_reason, services(name), service_packages(name), tenants(name, slug)',
      )
      .eq('id', purchaseId)
      .maybeSingle()
    if (!p) return

    const svc = p.services as { name: string } | null
    const pkg = p.service_packages as { name: string } | null
    const tenant = p.tenants as { name: string; slug: string } | null
    const title = decision === 'approved' ? '購買已核准' : '購買申請已拒絕'
    const body =
      decision === 'approved'
        ? `${tenant?.name ?? '教練'} 已核准您購買的 ${pkg?.name ?? svc?.name ?? ''} ${p.classes_total} 堂課，可以開始預約了`
        : purchaseRejectedBody(tenant?.name ?? null, p.rejected_reason)

    await pushToUser(admin, {
      userId: p.customer_id,
      type: 'package_approved',
      payload: {
        title,
        body,
        url:
          decision === 'approved'
            ? '/my-bookings'
            : tenant?.slug
              ? `/${tenant.slug}/purchases`
              : '/my-bookings',
        tag: `purchase-${purchaseId}`,
      },
      relatedId: purchaseId,
    })
  } catch (err) {
    console.error('[notify-purchase]', err)
  }
}

/** 學員送出購買申請時自報的付款狀態（customer_purchases.payment_self_reported）→ 通知內文用語 */
const PAYMENT_SELF_REPORTED_LABEL: Record<string, string> = {
  claimed_paid: '我已轉帳',
  partial_paid: '已部分付款',
  awaiting_payment: '尚未付款',
}

export type PurchaseRequestNoticeInput = {
  customerName: string | null
  productName: string | null
  classCount: number
  /** customer_purchases.payment_self_reported */
  paymentSelfReported: string
}

/** 學員送出購買申請時，給教練端的通知標題與內文。純函式，不查資料庫。 */
export function buildPurchaseRequestNotice(input: PurchaseRequestNoticeInput): NoticeCopy {
  const customer = input.customerName?.trim() || '學員'
  const product = input.productName?.trim() || '課程'
  const payment = PAYMENT_SELF_REPORTED_LABEL[input.paymentSelfReported]
  return {
    title: '新的購買申請',
    body:
      `${customer} 申請購買 ${product}（${input.classCount} 堂課）。` +
      (payment ? `付款申報：${payment}` : ''),
  }
}

/**
 * 誰可以審購買申請：這個租戶所有在職成員（Owner 與助教），排除還沒綁帳號的。
 * 查詢失敗會 throw——不可回空陣列冒充「沒有人要通知」。
 * 第 3 階段會收緊成只有 Owner，到時只改這一支。
 */
export async function purchaseReviewerUserIds(
  admin: SupabaseClient<Database>,
  tenantId: string,
): Promise<string[]> {
  const { data, error } = await admin
    .from('tenant_members')
    .select('user_id')
    .eq('tenant_id', tenantId)
    .eq('status', 'active')
  if (error || !data) {
    throw new Error(`查詢可審核購買申請的成員失敗：${error?.message ?? '沒有回傳資料'}`)
  }
  return data.flatMap((m) => (m.user_id ? [m.user_id] : []))
}

/**
 * 學員送出購買申請後，通知可以審核的教練端成員。
 * 失敗只記 log，絕不往外丟——購買申請本身必須成功。
 */
export async function notifyPurchaseRequested(purchaseId: string): Promise<void> {
  try {
    const admin = createSupabaseAdminClient()
    const { data: p, error } = await admin
      .from('customer_purchases')
      .select(
        'id, tenant_id, customer_id, classes_total, payment_self_reported, customers(display_name), services(name), service_packages(name)',
      )
      .eq('id', purchaseId)
      .maybeSingle()
    if (error || !p) {
      console.error('[notify-purchase-request] 查詢購買申請失敗，未發通知', purchaseId, error)
      return
    }

    let reviewers: string[]
    try {
      reviewers = await purchaseReviewerUserIds(admin, p.tenant_id)
    } catch (err) {
      console.error('[notify-purchase-request] 查詢審核者失敗，未發通知', purchaseId, err)
      return
    }

    const customer = p.customers as { display_name: string | null } | null
    const svc = p.services as { name: string } | null
    const pkg = p.service_packages as { name: string } | null
    const notice = buildPurchaseRequestNotice({
      customerName: customer?.display_name ?? null,
      productName: pkg?.name ?? svc?.name ?? null,
      classCount: p.classes_total,
      paymentSelfReported: p.payment_self_reported,
    })

    for (const userId of reviewers) {
      if (userId === p.customer_id) continue
      await pushToUser(admin, {
        userId,
        type: 'package_request',
        payload: {
          ...notice,
          url: '/packages/pending',
          tag: `purchase-request-${purchaseId}`,
        },
        relatedId: purchaseId,
      })
    }
  } catch (err) {
    console.error('[notify-purchase-request]', err)
  }
}

/**
 * @deprecated 第 2 階段改用 notifySlotFormed(slotId)（對象多了該時段的教練）。
 * 保留這個名稱只為了相容還沒換掉的呼叫處，內容直接轉給 notifySlotFormed。
 */
export async function notifyGroupAutoConfirm(slotId: string): Promise<void> {
  return notifySlotFormed(slotId)
}

// ---------------------------------------------------------------------------
// 預約流程 v2 第 2 階段的通知。一律：後端身分連線、失敗只記錄不往外丟
// （通知失敗不影響已成立的動作）、對每個收件人呼叫 pushToUser（同時留下站內紀錄）。
// ---------------------------------------------------------------------------

/**
 * 成班：通知這堂課的所有學員與該時段的教練（取代 notifyGroupAutoConfirm）。
 * 由「這次預約剛好成班」的呼叫端呼叫；時段沒有成班時間（還沒成班）時不發，避免誤報。
 */
export async function notifySlotFormed(slotId: string): Promise<void> {
  try {
    const admin = createSupabaseAdminClient()
    const { data: slot, error: slotErr } = await admin
      .from('availability_slots')
      .select('id, start_at, formed_at, services(name), tenants(name), tenant_members(user_id)')
      .eq('id', slotId)
      .maybeSingle()
    if (slotErr || !slot) {
      console.error('[notify-slot-formed] 讀取時段失敗，未發通知', slotId, slotErr)
      return
    }
    if (!slot.formed_at) {
      console.error('[notify-slot-formed] 時段還沒有成班時間，未發通知', slotId)
      return
    }

    const { data: bookings, error: bookingsErr } = await admin
      .from('bookings')
      .select('id, customer_id')
      .eq('slot_id', slotId)
      .eq('status', 'confirmed')
    if (bookingsErr || !bookings) {
      console.error('[notify-slot-formed] 讀取學員名單失敗，未發通知', slotId, bookingsErr)
      return
    }

    const service = slot.services as { name: string } | null
    const tenant = slot.tenants as { name: string } | null
    const member = slot.tenant_members as { user_id: string | null } | null
    const notice = buildSlotFormedNotice({
      tenantName: tenant?.name ?? null,
      serviceName: service?.name ?? null,
      startAt: noticeTime(slot.start_at),
      activeCount: bookings.length,
    })

    for (const b of bookings) {
      await pushToUser(admin, {
        userId: b.customer_id,
        type: 'booking_confirmed',
        payload: {
          ...notice.toCustomer,
          url: `/my-bookings/${b.id}`,
          tag: `slot-formed-${b.id}`,
        },
        relatedId: b.id,
      })
    }
    if (member?.user_id) {
      await pushToUser(admin, {
        userId: member.user_id,
        type: 'booking_confirmed',
        payload: {
          ...notice.toCoach,
          url: calendarWeekUrl(slot.start_at),
          tag: `slot-formed-${slotId}`,
        },
        relatedId: slotId,
      })
    }
  } catch (err) {
    console.error('[notify-slot-formed]', err)
  }
}

/**
 * 改期：學員自己改期通知教練（原時段與新時段的教練，同一人只發一次）；
 * 教練代改期通知學員（含原因）。newBookingId 是改期後的新預約。
 * 舊預約讀不到（找不到從哪一筆改來）時不發。
 */
export async function notifyRescheduled(
  newBookingId: string,
  by: 'customer' | 'tenant',
): Promise<void> {
  try {
    const admin = createSupabaseAdminClient()
    const { data: nb, error: newErr } = await admin
      .from('bookings')
      .select(
        'id, tenant_id, customer_id, rescheduled_from_booking_id, customers(display_name), services(name), availability_slots(start_at, tenant_members(user_id)), tenants(name)',
      )
      .eq('id', newBookingId)
      .maybeSingle()
    if (newErr || !nb) {
      console.error('[notify-rescheduled] 讀取新預約失敗，未發通知', newBookingId, newErr)
      return
    }
    if (!nb.rescheduled_from_booking_id) {
      console.error('[notify-rescheduled] 新預約沒有記錄由哪一筆改期而來，未發通知', newBookingId)
      return
    }

    const { data: ob, error: oldErr } = await admin
      .from('bookings')
      .select(
        'id, cancel_reason, cancelled_by, availability_slots(start_at, tenant_members(user_id))',
      )
      .eq('id', nb.rescheduled_from_booking_id)
      .maybeSingle()
    if (oldErr || !ob) {
      console.error('[notify-rescheduled] 讀取原預約失敗，未發通知', newBookingId, oldErr)
      return
    }

    type SlotWithCoach = { start_at: string; tenant_members: { user_id: string | null } | null }
    const newSlot = nb.availability_slots as SlotWithCoach | null
    const oldSlot = ob.availability_slots as SlotWithCoach | null
    const notice = buildRescheduledNotice({
      by,
      tenantName: (nb.tenants as { name: string } | null)?.name ?? null,
      customerName: (nb.customers as { display_name: string | null } | null)?.display_name ?? null,
      serviceName: (nb.services as { name: string } | null)?.name ?? null,
      oldStartAt: noticeTime(oldSlot?.start_at),
      newStartAt: noticeTime(newSlot?.start_at),
      reason: ob.cancel_reason,
    })

    if (by === 'tenant') {
      await pushToUser(admin, {
        userId: nb.customer_id,
        type: 'booking_rescheduled',
        payload: { ...notice, url: `/my-bookings/${nb.id}`, tag: `booking-${nb.id}` },
        relatedId: nb.id,
      })
      await notifyRescheduledNewCoach(admin, {
        tenantId: nb.tenant_id,
        newBookingId: nb.id,
        // 改期時舊預約的 cancelled_by 記的是做這次改期的人（reschedule_booking_core）
        operatorUserId: ob.cancelled_by ?? null,
        oldCoachUserId: oldSlot?.tenant_members?.user_id ?? null,
        newCoachUserId: newSlot?.tenant_members?.user_id ?? null,
        customerName:
          (nb.customers as { display_name: string | null } | null)?.display_name ?? null,
        serviceName: (nb.services as { name: string } | null)?.name ?? null,
        oldStartAt: noticeTime(oldSlot?.start_at),
        newStartAt: noticeTime(newSlot?.start_at),
        reason: ob.cancel_reason,
      })
      return
    }

    const coaches = new Set<string>()
    for (const uid of [oldSlot?.tenant_members?.user_id, newSlot?.tenant_members?.user_id]) {
      if (uid) coaches.add(uid)
    }
    for (const coachUserId of coaches) {
      await pushToUser(admin, {
        userId: coachUserId,
        type: 'booking_rescheduled',
        payload: { ...notice, url: `/bookings/${nb.id}`, tag: `booking-${nb.id}` },
        relatedId: nb.id,
      })
    }
  } catch (err) {
    console.error('[notify-rescheduled]', err)
  }
}

/**
 * 教練團隊成員的身分與名稱（名稱取法見 memberDisplayName）。
 * 查不到這位成員回 null；查詢失敗回 'error'（呼叫端自己決定要不要發，不可當成查不到）。
 */
export async function loadTenantMember(
  admin: Admin,
  tenantId: string,
  userId: string,
): Promise<{ role: string; name: string | null } | null | 'error'> {
  try {
    const { data, error } = await admin
      .from('tenant_members')
      .select('role, display_name, invited_email')
      .eq('tenant_id', tenantId)
      .eq('user_id', userId)
      .maybeSingle()
    if (error) {
      console.error('[notify-booking] 讀取成員資料失敗', tenantId, userId, error)
      return 'error'
    }
    if (!data) return null
    return {
      role: data.role,
      name: memberDisplayName({ displayName: data.display_name, invitedEmail: data.invited_email }),
    }
  } catch (err) {
    console.error('[notify-booking] 讀取成員資料失敗', tenantId, userId, err)
    return 'error'
  }
}

/**
 * 教練代改期改到別的教練的時段：通知新時段的教練（terry 2026-12-02 決定新增）。
 * 不發的情況：新時段沒有綁定帳號的教練、新舊時段是同一位教練、新時段的教練就是做這次改期的人。
 * 讀不到做改期的人（舊預約沒有 cancelled_by）時，只要新舊時段的教練不同就發。
 * 失敗只記錄、不往外丟（學員那則已經發了）。紀錄只記 id。
 * 另由 notify-leave 的 notifyLeaveResolved（同意請假改期）呼叫。
 */
export async function notifyRescheduledNewCoach(
  admin: Admin,
  input: {
    tenantId: string
    newBookingId: string
    operatorUserId: string | null
    oldCoachUserId: string | null
    newCoachUserId: string | null
    customerName: string | null
    serviceName: string | null
    oldStartAt: string
    newStartAt: string
    reason: string | null
  },
): Promise<void> {
  try {
    const newCoach = input.newCoachUserId
    if (!newCoach) return
    if (newCoach === input.oldCoachUserId) return
    if (input.operatorUserId && newCoach === input.operatorUserId) return

    const operator = input.operatorUserId
      ? await loadTenantMember(admin, input.tenantId, input.operatorUserId)
      : null
    const notice = buildRescheduledNewCoachNotice({
      operatorName: operator && operator !== 'error' ? operator.name : null,
      customerName: input.customerName,
      serviceName: input.serviceName,
      oldStartAt: input.oldStartAt,
      newStartAt: input.newStartAt,
      reason: input.reason,
    })
    await pushToUser(admin, {
      userId: newCoach,
      type: 'booking_rescheduled',
      payload: {
        ...notice,
        url: `/bookings/${input.newBookingId}`,
        tag: `booking-${input.newBookingId}-new-coach`,
      },
      relatedId: input.newBookingId,
    })
  } catch (err) {
    console.error('[notify-rescheduled] 通知新時段的教練失敗', input.newBookingId, err)
  }
}

/**
 * 關閉時段（close_slot 回傳的被取消預約）：
 * - 每位學員收到教練取消的通知（含原因與堂數結果，與單筆教練取消同一套文案）
 * - 助教關閉時，Owner 收到「一則」關閉時段的通知（不逐筆發）
 * 沒有被取消的預約時什麼都不發。讀不到某一筆預約時略過那一筆並記錄。
 */
export async function notifySlotClosed(
  slotId: string,
  cancelledBookingIds: readonly string[],
): Promise<void> {
  try {
    if (cancelledBookingIds.length === 0) return
    const admin = createSupabaseAdminClient()

    let first: BookingForNotice | null = null
    let cancelledCount = 0
    let refundFailedCount = 0
    for (const bookingId of cancelledBookingIds) {
      const booking = await loadBookingForNotice(admin, bookingId)
      if (!booking) {
        console.error('[notify-slot-closed] 讀取被取消的預約失敗，略過這一筆', slotId, bookingId)
        continue
      }
      first ??= booking
      cancelledCount++
      const failure = await sendCancelNotices(admin, booking, { notifyOwners: false })
      if (failure === 'failed') refundFailedCount++
    }

    if (first?.cancelActorRole !== 'staff') return
    const owners = await activeOwnerUserIds(admin, first.tenantId)
    const notice = buildSlotClosedOwnerNotice({
      serviceName: first.serviceName,
      startAt: first.startAt,
      cancelledCount,
      reason: first.cancelReason,
      refundFailedCount,
    })
    for (const ownerUserId of owners ?? []) {
      await pushToUser(admin, {
        userId: ownerUserId,
        type: 'booking_cancelled',
        payload: {
          ...notice,
          url: calendarWeekUrl(first.startAtIso),
          tag: `slot-closed-${slotId}-owner`,
        },
        relatedId: slotId,
      })
    }
  } catch (err) {
    console.error('[notify-slot-closed]', err)
  }
}

export async function notifyGroupAutoCancel(
  customerId: string,
  memberUserId: string | null,
  serviceName: string,
  slotStartAt: string,
): Promise<void> {
  try {
    const admin = createSupabaseAdminClient()
    const startLabel = formatTaipeiDateTime(slotStartAt, { withYear: true })
    const refundFailure = await loadAutoCancelRefundFailure(admin, customerId, slotStartAt)
    const notice = buildGroupAutoCancelNotice({ serviceName, startAt: startLabel, refundFailure })
    // Customer notification
    await pushToUser(admin, {
      userId: customerId,
      type: 'booking_cancelled',
      payload: {
        ...notice.toCustomer,
        url: '/my-bookings',
        tag: `auto-cancel-${slotStartAt}-${customerId}`,
      },
      relatedId: customerId,
    })
    // Coach notification
    if (memberUserId) {
      await pushToUser(admin, {
        userId: memberUserId,
        type: 'booking_cancelled',
        payload: {
          ...notice.toCoach,
          url: '/calendar',
          // 同一堂的教練通知共用一個 tag（後到的會蓋掉先到的）；退回失敗那則另給 tag，不被「已退回」那則蓋掉
          tag:
            refundFailure === 'failed'
              ? `auto-cancel-${slotStartAt}-refund-failed-${customerId}`
              : `auto-cancel-${slotStartAt}`,
        },
        relatedId: customerId,
      })
    }
  } catch (err) {
    console.error('[notify-group-auto-cancel]', err)
  }
}
