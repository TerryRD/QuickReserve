import { AppError } from '@/lib/errors'

/**
 * 購買的寫入錯誤轉成白話（不把資料庫原文或錯誤代碼顯示給使用者）。
 * 資料庫那一道（20261207100000_purchase_tenant_guard.sql）擋下時回這三個代碼：
 *   SERVICE_TENANT_MISMATCH、PACKAGE_MISMATCH：購買的服務或方案不屬於同一個教練團隊、或方案與服務對不上
 *   PURCHASE_REQUEST_INVALID：學員送的申請和方案不符（例如方案剛好被下架）
 * 其他錯誤：固定的白話訊息，原文只記在伺服器紀錄。
 */
export const PURCHASE_ERROR_MESSAGE = {
  approveMismatch:
    '這筆申請的方案不屬於您的團隊，或和服務項目對不上，所以無法核准。請按「拒絕」，再請學員從方案頁重新申請。',
  approveFailed: '核准失敗，請稍後再試。',
  rejectFailed: '拒絕失敗，請稍後再試。',
  requestInvalid: '這個方案目前無法申請，請重新整理頁面後再試。',
  requestFailed: '購買申請送出失敗，請稍後再試。',
} as const

const GUARD_CODES = ['SERVICE_TENANT_MISMATCH', 'PACKAGE_MISMATCH', 'PURCHASE_REQUEST_INVALID']

function guardCodeOf(error: { message?: string } | null | undefined): string | null {
  const message = error?.message ?? ''
  return GUARD_CODES.find((c) => message.includes(c)) ?? null
}

export function toPurchaseAppError(
  kind: 'approve' | 'reject' | 'request',
  error: { message?: string } | null | undefined,
): AppError {
  const guard = guardCodeOf(error)
  console.error(`[purchase] ${kind} 失敗`, guard ?? error?.message ?? '(沒有錯誤內容)')
  if (kind === 'approve') {
    return guard
      ? new AppError('PURCHASE_NOT_APPROVABLE', PURCHASE_ERROR_MESSAGE.approveMismatch)
      : new AppError('APPROVE_FAILED', PURCHASE_ERROR_MESSAGE.approveFailed)
  }
  if (kind === 'request') {
    return guard
      ? new AppError('PURCHASE_REQUEST_INVALID', PURCHASE_ERROR_MESSAGE.requestInvalid)
      : new AppError('REQUEST_FAILED', PURCHASE_ERROR_MESSAGE.requestFailed)
  }
  return new AppError('REJECT_FAILED', PURCHASE_ERROR_MESSAGE.rejectFailed)
}
