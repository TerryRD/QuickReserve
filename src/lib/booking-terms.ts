// src/lib/booking-terms.ts
// 預約流程的唯一用語表（設計文件 §2、§3）。畫面、通知、錯誤訊息一律從這裡取用語。
import { formatTaipeiShortMonthDayTime } from './taipei-time'

export type BookingStatus = 'pending' | 'confirmed' | 'completed' | 'no_show' | 'cancelled'
export type CancelCategory =
  | 'customer'
  | 'rescheduled'
  | 'coach_rejected'
  | 'confirm_expired'
  | 'leave'
  | 'coach_cancelled'
  | 'late_cancel'
  | 'under_min'
  | 'legacy'
export type ClassDisposition = 'refunded' | 'forfeited' | 'transferred'
export type ActorRole = 'customer' | 'owner' | 'staff' | 'system'
export type PurchaseApprovalStatus = 'pending_review' | 'confirmed' | 'rejected'
export type Viewer = 'customer' | 'tenant'

export const BOOKING_STATUS_LABEL: Record<BookingStatus, string> = {
  pending: '待確認',
  confirmed: '已確認',
  completed: '已出席',
  no_show: '未出席',
  cancelled: '已取消',
}

export const CANCEL_CATEGORY_LABEL: Record<CancelCategory, string> = {
  customer: '學員取消',
  rescheduled: '改期',
  coach_rejected: '教練拒絕',
  confirm_expired: '逾期未確認',
  leave: '請假',
  coach_cancelled: '教練取消',
  late_cancel: '學員臨時取消（教練代登）',
  under_min: '人數不足',
  legacy: '舊資料（未分類）',
}

export const CLASS_DISPOSITION_LABEL: Record<ClassDisposition, string> = {
  refunded: '退回',
  forfeited: '不退回',
  transferred: '轉到新預約',
}

/**
 * 堂數處理的結果說法（取消紀錄、預約清單摘要、學員卡片共用）：
 * 已退回 1 堂／不退回／已轉到新預約。一筆預約只用 1 堂，所以退回固定寫 1 堂。
 */
export function classDispositionText(disposition: ClassDisposition): string {
  switch (disposition) {
    case 'refunded':
      return `已${CLASS_DISPOSITION_LABEL.refunded} 1 堂`
    case 'forfeited':
      return CLASS_DISPOSITION_LABEL.forfeited
    case 'transferred':
      return `已${CLASS_DISPOSITION_LABEL.transferred}`
  }
}

/**
 * 堂數退回失敗（預約掛著的購買已用堂數對不上，系統沒有退回堂數）時的說法，歷程與通知共用。
 * 學員端請學員聯絡教練；教練端要看得出得人工處理，請教練聯絡平台客服。
 * 不可說成「不退回」——那是學員臨時取消、逾期取消時的說法。
 */
export const REFUND_FAILED_TEXT: Record<Viewer, string> = {
  customer: '這堂課的堂數沒有退回，請聯絡教練。',
  tenant: '堂數資料對不上，系統沒有退回堂數，請聯絡平台客服協助處理。',
}

/** 清單摘要與推播內文裡的原因最多顯示幾個字，超過截斷加「…」，完整原因在明細頁看 */
export const REASON_PREVIEW_MAX = 40

/** 原因的簡短版本（去頭尾空白；空白或沒填回傳 null） */
export function previewReason(reason: string | null | undefined): string | null {
  const r = reason?.trim()
  if (!r) return null
  return r.length > REASON_PREVIEW_MAX ? `${r.slice(0, REASON_PREVIEW_MAX)}…` : r
}

export const PURCHASE_APPROVAL_LABEL: Record<PurchaseApprovalStatus, string> = {
  pending_review: '審核中',
  confirmed: '已核准',
  rejected: '已拒絕',
}

/** 請假申請的狀態（leave_requests.status 的允許值，見 20261127100000 的 check 條件） */
export type LeaveRequestStatus =
  | 'pending'
  | 'approved_reschedule'
  | 'approved_refund'
  | 'rejected'
  | 'withdrawn'
  | 'void'

export const LEAVE_REQUEST_STATUS_LABEL: Record<LeaveRequestStatus, string> = {
  pending: '審核中',
  approved_reschedule: '同意改期',
  approved_refund: '同意退回',
  rejected: '不同意',
  withdrawn: '已撤回',
  void: '已失效',
}

/**
 * 團班的成班資訊：已成班回「已成班」，否則「尚未成班（3/5）」。
 * active＝有效預約數（待確認＋已確認），min＝開班人數，formedAt＝時段的成班時間（只記一次、不撤銷）。
 */
export function formationText(active: number, min: number, formedAt: string | null): string {
  return formedAt ? '已成班' : `尚未成班（${active}/${min}）`
}

/** 畫面上不得出現的舊用語 */
export const FORBIDDEN_TERMS: readonly string[] = ['套裝', '課卡', '套票', '已完成', '未到場']

function labelOf<K extends string>(table: Record<K, string>, key: unknown): string | undefined {
  return typeof key === 'string' && Object.hasOwn(table, key) ? table[key as K] : undefined
}

/** 請假想改去的時段 → 「12/6 14:00」（台灣時間）；不是可辨識的時間回 null */
function requestedStartText(value: unknown): string | null {
  if (typeof value !== 'string' || Number.isNaN(new Date(value).getTime())) return null
  return formatTaipeiShortMonthDayTime(value)
}

/** 學員端：owner／staff 一律顯示「教練」；教練端分別顯示「Owner」「助教」 */
export function actorRoleLabel(role: ActorRole, viewer: Viewer): string {
  switch (role) {
    case 'customer':
      return '學員'
    case 'system':
      return '系統'
    case 'owner':
      return viewer === 'customer' ? '教練' : 'Owner'
    case 'staff':
      return viewer === 'customer' ? '教練' : '助教'
    default:
      return ''
  }
}

/**
 * 歷程事件 → 一行白話描述。未知事件回傳「其他紀錄」，不得回傳事件代碼。
 * 學員看自己做的事（viewer 是 customer、操作人也是學員）時句首不寫「學員」，
 * 例：「送出請假申請」（第二行的操作人寫「你」，示意圖 M2）；教練端不變。
 */
export function describeActivity(
  row: { event: string; actor_role: ActorRole; detail: Record<string, unknown> | null },
  viewer: Viewer,
): string {
  const isSelf = viewer === 'customer' && row.actor_role === 'customer'
  const actor = isSelf ? '' : actorRoleLabel(row.actor_role, viewer)
  const detail = row.detail ?? {}

  switch (row.event) {
    case 'booking.created':
      // 第 2 階段起用堂數預約直接成立，detail 多了 status；舊資料沒有這個欄位，維持原說法
      return detail.status === 'confirmed' ? `${actor}預約，已成立` : `${actor}建立預約`
    case 'booking.confirmed':
      // 資料轉換那筆同時帶 auto: true，要先判斷 trigger
      if (detail.trigger === 'p2_conversion') return '系統改版調整：預約改為已確認'
      return detail.auto === true ? '已達開班人數，系統自動確認' : `${actor}確認預約`
    case 'booking.cancelled': {
      // 學員看自己取消的那筆，不寫「學員取消」
      const categoryLabel =
        isSelf && detail.category === 'customer'
          ? '取消預約'
          : (labelOf(CANCEL_CATEGORY_LABEL, detail.category) ?? '取消預約')
      // 關閉時段時逐筆做的教練取消，detail.via = 'slot_closed'
      const category = detail.via === 'slot_closed' ? `${categoryLabel}（關閉時段）` : categoryLabel
      // 第 2 階段起 detail 多了 refund_result：原購買已過期改發補堂、或沒有可退回的堂數時，說法跟「退回」不同
      if (detail.refund_result === 'makeup') return `${category}・改發補堂 1 堂`
      if (detail.refund_result === 'none' && detail.disposition === 'refunded')
        return `${category}・沒有可退回的堂數`
      const disposition = labelOf(CLASS_DISPOSITION_LABEL, detail.disposition)
      return disposition ? `${category}・${disposition}` : category
    }
    case 'booking.rescheduled_out':
      return `${actor}改期（改到新的時段）`
    case 'booking.rescheduled_in':
      return '由改期建立'
    case 'booking.checked_in':
      return '學員簽到'
    case 'booking.no_show':
      return '課程結束未簽到，系統標為未出席'
    case 'slot.formed':
      return '已達開班人數，成班'
    case 'slot.closed':
      // 第 2 階段起 detail 多了 cause；舊資料沒有這個欄位，維持原說法
      if (detail.cause === 'under_min') return '人數不足，系統自動關閉時段'
      if (detail.cause === 'coach') return `${actor}關閉時段`
      return '時段關閉'
    case 'purchase.makeup_issued':
      return '系統發放補堂 1 堂'
    case 'leave_request.submitted': {
      // 想改去的時段：歷程本身只記時段 id，畫面查到時間後放進 detail.requested_start_at；沒有就不帶
      const when = requestedStartText(detail.requested_start_at)
      return `${actor}送出請假申請${when ? `（想改到 ${when}）` : ''}`
    }
    case 'leave_request.withdrawn':
      return `${actor}撤回請假申請`
    case 'leave_request.approved_reschedule':
      return `${actor}同意請假申請（改期）`
    case 'leave_request.approved_refund':
      return `${actor}同意請假申請（退回）`
    case 'leave_request.rejected':
      return `${actor}不同意請假申請`
    case 'leave_request.auto_rejected':
      return '開課前沒有處理，系統自動視為不同意請假申請'
    case 'leave_request.voided':
      switch (detail.cause) {
        case 'booking_cancelled':
          return '預約已取消，請假申請失效'
        case 'booking_rescheduled':
          return '預約已改期，請假申請失效'
        case 'checked_in':
          return '學員已簽到，請假申請失效'
        default:
          return '請假申請失效'
      }
    case 'leave_request.reminded':
      return '系統再次提醒教練處理請假申請'
    default:
      return '其他紀錄'
  }
}
