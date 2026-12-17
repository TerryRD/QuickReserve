// 請假動作（server action）的回傳 → 對話框要的結果（純函式）。
// 伺服器的錯誤訊息已經由 booking-rpc-errors 轉成白話；這裡只處理輸入檢查失敗與沒有回應的情況。

const GENERIC_MESSAGE = '操作失敗，請稍後再試'
const VALIDATION_MESSAGE = '請確認請假原因後再送出'

type ActionResultLike =
  | {
      data?: { ok?: boolean } | null
      serverError?: { message?: string } | null
      validationErrors?: unknown
    }
  | null
  | undefined

export function toLeaveSubmitResult(
  result: ActionResultLike,
): { ok: true } | { ok: false; message: string } {
  if (result?.data?.ok && !result.serverError && !result.validationErrors) return { ok: true }
  if (result?.serverError)
    return { ok: false, message: result.serverError.message || GENERIC_MESSAGE }
  if (result?.validationErrors) return { ok: false, message: VALIDATION_MESSAGE }
  return { ok: false, message: GENERIC_MESSAGE }
}
