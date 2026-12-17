// src/lib/leave-request.ts
// 請假申請的畫面判斷（純函式）。真正的把關在資料庫函式 submit_leave_request 等
// （20261203100300_bfv2_p2_leave_functions.sql），畫面判斷與資料庫不一致時以資料庫為準。
import {
  LEAVE_REQUEST_STATUS_LABEL,
  type LeaveRequestStatus,
  type Viewer,
} from '@/lib/booking-terms'
import { customerChangeOptions, type CustomerChangeInput } from '@/lib/cancel-deadline'

/** 判斷與顯示需要的請假申請欄位（leave_requests 的一部分） */
export type LeaveRequestInfo = {
  /** leave_requests.status */
  status: string
  /** leave_requests.handled_by_system：開課時仍審核中被系統自動不同意、或預約變動而失效時為 true */
  handledBySystem: boolean
}

/**
 * 學員現在能不能對這筆預約送出請假申請。
 * 條件與 submit_leave_request 相同：預約已確認、尚未開課、不能自己取消或改期（customerChangeOptions 的 mustUseLeave）、
 * 沒有審核中的申請、沒有被不同意過（含系統自動不同意）。撤回或失效的申請不影響再送。
 * requests 是這筆預約的所有請假申請。
 */
export function canSubmitLeave(
  now: Date,
  booking: CustomerChangeInput,
  requests: readonly Pick<LeaveRequestInfo, 'status'>[],
): boolean {
  if (booking.status !== 'confirmed') return false
  if (!customerChangeOptions(now, booking).mustUseLeave) return false
  return !requests.some((r) => r.status === 'pending' || r.status === 'rejected')
}

export type LeaveStatusDisplay = {
  /** 狀態名稱，例：審核中、同意改期、不同意 */
  label: string
  /** 補充說明（系統自動不同意、失效時才有），沒有時為 null */
  detail: string | null
  /** 還在等教練處理（學員可撤回、教練可處理） */
  isPending: boolean
  /** 開課前沒有處理、被系統自動不同意（跟教練親自不同意區分） */
  autoRejected: boolean
}

function isLeaveRequestStatus(value: string): value is LeaveRequestStatus {
  return Object.hasOwn(LEAVE_REQUEST_STATUS_LABEL, value)
}

/**
 * 請假申請給學員或教練看的狀態。學員端不出現 Owner／助教，一律稱「教練」。
 * 未知的狀態顯示「其他」，不露出狀態代碼。
 */
export function leaveStatusForViewer(
  request: LeaveRequestInfo,
  viewer: Viewer,
): LeaveStatusDisplay {
  if (!isLeaveRequestStatus(request.status)) {
    return { label: '其他', detail: null, isPending: false, autoRejected: false }
  }
  const label = LEAVE_REQUEST_STATUS_LABEL[request.status]
  const base = { label, detail: null, isPending: false, autoRejected: false }

  switch (request.status) {
    case 'pending':
      return { ...base, isPending: true }
    case 'rejected':
      if (!request.handledBySystem) return base
      return {
        ...base,
        autoRejected: true,
        detail:
          viewer === 'customer'
            ? '教練在開課前沒有處理，系統自動視為不同意'
            : '開課前沒有處理，系統自動視為不同意',
      }
    case 'void':
      return { ...base, detail: '預約已取消、改期或已簽到，這筆申請自動失效' }
    default:
      return base
  }
}

/**
 * 已取消預約的「取消原因」要顯示什麼：預約本身有寫原因就用它；
 * 請假造成的取消（同意退回＝類別 leave、同意改期＝類別 rescheduled）從 2026-12-03 起資料庫不再把
 * 學員的請假原因複製到預約（terry 看板第 1 題做法 A），改從這筆預約「被同意的那筆請假申請」取原因。
 * leaves 是呼叫者讀得到的這筆預約的請假申請（讀取規則：Owner、學員本人、原時段的助教）；
 * 讀不到（例如助教看別人時段）就傳空陣列，結果是不顯示原因。
 */
export function cancelReasonWithLeave(
  booking: { cancel_category: string | null; cancel_reason: string | null },
  leaves: readonly { status: string; reason: string | null }[],
): string | null {
  if (booking.cancel_reason) return booking.cancel_reason
  const approvedStatus =
    booking.cancel_category === 'leave'
      ? 'approved_refund'
      : booking.cancel_category === 'rescheduled'
        ? 'approved_reschedule'
        : null
  if (!approvedStatus) return null
  return leaves.find((l) => l.status === approvedStatus)?.reason ?? null
}
