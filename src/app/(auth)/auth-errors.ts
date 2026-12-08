// 登入／註冊的錯誤文字：把欄位驗證與 Supabase Auth 回來的錯誤換成白話，
// 不把英文原文或技術原因顯示給使用者（系統檢視 S3）。
import {
  fieldValidationMessage,
  serverErrorMessage,
} from '@/app/[tenantSlug]/events/_lib/server-error'

export const SIGNUP_COPY = {
  weakPassword: '密碼太容易被猜到，請改用比較長、不常見的組合，例如把幾個詞串在一起再加數字',
  passwordTooShort: '密碼至少要 8 個字',
  invalidEmail: 'Email 格式不正確，請再檢查一次',
  nameRequired: '請輸入姓名',
  nameTooLong: '姓名最多 50 個字',
  emailTaken: '這個 Email 已經註冊過，請直接登入',
  tooFrequent: '操作太頻繁，請過幾分鐘再試',
  failed: '註冊沒有成功，請稍後再試；一直不行請聯絡教練',
} as const

export const LOGIN_COPY = {
  invalidEmail: 'Email 格式不正確，請再檢查一次',
  passwordTooShort: '密碼至少要 6 個字',
  wrongCredentials: '帳號或密碼錯誤',
  tooFrequent: '操作太頻繁，請過幾分鐘再試',
  failed: '登入沒有成功，請稍後再試',
} as const

/** Supabase Auth 回來的錯誤（只取判斷用的欄位） */
export type AuthErrorLike = {
  code?: string | null
  status?: number | null
  message?: string | null
}

function isRateLimited(err: AuthErrorLike): boolean {
  return err.status === 429 || (err.code ?? '').startsWith('over_')
}

/** 註冊時 Supabase 回錯誤 → 給使用者看的一句話 */
export function signupErrorText(err: AuthErrorLike): string {
  if (
    err.code === 'user_already_exists' ||
    err.code === 'email_exists' ||
    /already registered/i.test(err.message ?? '')
  ) {
    return SIGNUP_COPY.emailTaken
  }
  if (isRateLimited(err)) return SIGNUP_COPY.tooFrequent
  if (err.code === 'weak_password') return SIGNUP_COPY.weakPassword
  if (err.code === 'email_address_invalid') return SIGNUP_COPY.invalidEmail
  return SIGNUP_COPY.failed
}

/** 登入時 Supabase 回錯誤 → 給使用者看的一句話 */
export function loginErrorText(err: AuthErrorLike): string {
  if (isRateLimited(err)) return LOGIN_COPY.tooFrequent
  return LOGIN_COPY.wrongCredentials
}

/**
 * 瀏覽器端：伺服器動作失敗時要跳的提示。
 * 先看欄位驗證（依 fields 的順序取第一個），再看伺服器錯誤；都沒有可讀的文字就用 fallback。
 */
export function authFailureText(
  error: { validationErrors?: unknown; serverError?: unknown },
  fields: readonly string[],
  fallback: string,
): string {
  for (const field of fields) {
    const msg = fieldValidationMessage(error.validationErrors, field)
    if (msg) return msg
  }
  if (error.validationErrors) return fallback
  return serverErrorMessage(error.serverError, fallback)
}
