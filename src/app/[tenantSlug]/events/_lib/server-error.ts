// 瀏覽器端：把伺服器動作回來的錯誤轉成畫面文字。
// AppError 的訊息已經是白話（toEventAppError 對照過）；其他（未預期的錯誤、網路斷線）一律用 fallback，
// 不把英文的預設訊息或技術原因顯示給報名者。

export type ActionServerError = { code?: unknown; message?: unknown; details?: unknown }

export function serverErrorCode(err: unknown): string | null {
  const code = (err as ActionServerError | null | undefined)?.code
  return typeof code === 'string' ? code : null
}

export function serverErrorMessage(err: unknown, fallback: string): string {
  const e = err as ActionServerError | null | undefined
  const code = serverErrorCode(e)
  if (!code || code === 'INTERNAL_ERROR') return fallback
  return typeof e?.message === 'string' && e.message !== '' ? e.message : fallback
}

/** validationErrors（zod 巢狀格式）裡某個欄位的第一句 */
export function fieldValidationMessage(validationErrors: unknown, field: string): string | null {
  const node = (validationErrors as Record<string, { _errors?: unknown }> | null | undefined)?.[
    field
  ]
  const list = node?._errors
  return Array.isArray(list) && typeof list[0] === 'string' ? list[0] : null
}
