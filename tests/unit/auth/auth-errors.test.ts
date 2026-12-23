// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 登入／註冊失敗時，畫面要說原因與下一步（系統檢視 S3）：
 * 欄位驗證的中文要讀得出來；Supabase 回來的英文不能原樣顯示。
 */
const h = vi.hoisted(() => ({
  signUp: vi.fn(),
  signIn: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`)
  },
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { signUp: h.signUp, signInWithPassword: h.signIn },
    from: () => ({ upsert: async () => ({ error: null }) }),
  }),
}))

import {
  authFailureText,
  LOGIN_COPY,
  loginErrorText,
  SIGNUP_COPY,
  signupErrorText,
} from '@/app/(auth)/auth-errors'
import { signupAction } from '@/app/(auth)/signup/actions'
import { loginAction } from '@/app/(auth)/login/actions'

const SIGNUP_FIELDS = ['displayName', 'email', 'password'] as const
const GOOD = { email: 'new@example.com', password: 'correct horse battery', displayName: '王小明' }

beforeEach(() => {
  h.signUp.mockReset()
  h.signIn.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('signupErrorText：Supabase 錯誤換成白話', () => {
  it.each([
    [
      { code: 'user_already_exists', status: 422, message: 'User already registered' },
      SIGNUP_COPY.emailTaken,
    ],
    [{ code: 'email_exists', status: 422 }, SIGNUP_COPY.emailTaken],
    [{ status: 400, message: 'User already registered' }, SIGNUP_COPY.emailTaken],
    [{ code: 'over_request_rate_limit', status: 429 }, SIGNUP_COPY.tooFrequent],
    [{ code: 'over_email_send_rate_limit', status: 429 }, SIGNUP_COPY.tooFrequent],
    [{ status: 429 }, SIGNUP_COPY.tooFrequent],
    [{ code: 'weak_password', status: 422 }, SIGNUP_COPY.weakPassword],
    [{ code: 'email_address_invalid', status: 400 }, SIGNUP_COPY.invalidEmail],
    [
      { code: 'unexpected_failure', status: 500, message: 'Database error saving new user' },
      SIGNUP_COPY.failed,
    ],
    [{}, SIGNUP_COPY.failed],
  ])('%o → %s', (err, expected) => {
    expect(signupErrorText(err)).toBe(expected)
  })
})

describe('loginErrorText', () => {
  it('太頻繁 → 請過幾分鐘再試', () => {
    expect(loginErrorText({ code: 'over_request_rate_limit', status: 429 })).toBe(
      LOGIN_COPY.tooFrequent,
    )
  })
  it('其他（帳密錯）→ 帳號或密碼錯誤', () => {
    expect(loginErrorText({ code: 'invalid_credentials', status: 400 })).toBe(
      LOGIN_COPY.wrongCredentials,
    )
  })
})

describe('signupAction → 畫面跳的提示', () => {
  async function failureText(input: Record<string, string>) {
    const res = await signupAction(input as never)
    return authFailureText(res ?? {}, SIGNUP_FIELDS, SIGNUP_COPY.failed)
  }

  it('照舊提示打的 abcd1234 → 密碼太容易被猜到（不是「註冊失敗」）', async () => {
    expect(await failureText({ ...GOOD, password: 'abcd1234' })).toBe(SIGNUP_COPY.weakPassword)
    expect(h.signUp).not.toHaveBeenCalled()
  })

  it('密碼不到 8 個字', async () => {
    expect(await failureText({ ...GOOD, password: 'Ab1!x' })).toBe(SIGNUP_COPY.passwordTooShort)
  })

  it('Email 格式錯', async () => {
    expect(await failureText({ ...GOOD, email: 'not-an-email' })).toBe(SIGNUP_COPY.invalidEmail)
  })

  it('姓名沒填、姓名太長', async () => {
    expect(await failureText({ ...GOOD, displayName: '' })).toBe(SIGNUP_COPY.nameRequired)
    expect(await failureText({ ...GOOD, displayName: '王'.repeat(51) })).toBe(
      SIGNUP_COPY.nameTooLong,
    )
  })

  it('Email 已註冊 → 請直接登入，不露英文', async () => {
    h.signUp.mockResolvedValue({
      data: { user: null, session: null },
      error: { code: 'user_already_exists', status: 422, message: 'User already registered' },
    })
    const text = await failureText(GOOD)
    expect(text).toBe(SIGNUP_COPY.emailTaken)
    expect(text).not.toContain('registered')
  })

  it('沒拿到使用者 → 註冊沒有成功，請稍後再試', async () => {
    h.signUp.mockResolvedValue({ data: { user: null, session: null }, error: null })
    expect(await failureText(GOOD)).toBe(SIGNUP_COPY.failed)
  })
})

describe('loginAction → 畫面跳的提示', () => {
  async function failureText(input: Record<string, string>) {
    const res = await loginAction(input as never)
    return authFailureText(res ?? {}, ['email', 'password'], LOGIN_COPY.failed)
  }

  it('Email 格式錯、密碼太短都說原因', async () => {
    expect(await failureText({ email: 'x', password: 'secret12' })).toBe(LOGIN_COPY.invalidEmail)
    expect(await failureText({ email: 'a@b.co', password: '123' })).toBe(
      LOGIN_COPY.passwordTooShort,
    )
    expect(h.signIn).not.toHaveBeenCalled()
  })

  it('帳密錯 → 帳號或密碼錯誤；太頻繁 → 請過幾分鐘再試', async () => {
    h.signIn.mockResolvedValue({
      error: { code: 'invalid_credentials', status: 400, message: 'Invalid login credentials' },
    })
    expect(await failureText({ email: 'a@b.co', password: 'secret12' })).toBe(
      LOGIN_COPY.wrongCredentials,
    )
    h.signIn.mockResolvedValue({
      error: {
        code: 'over_request_rate_limit',
        status: 429,
        message: 'Request rate limit reached',
      },
    })
    expect(await failureText({ email: 'a@b.co', password: 'secret12' })).toBe(
      LOGIN_COPY.tooFrequent,
    )
  })
})

describe('authFailureText：沒有可讀文字時用預設句', () => {
  it('未預期的錯誤（INTERNAL_ERROR）不露英文', () => {
    expect(
      authFailureText(
        { serverError: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } },
        ['email'],
        LOGIN_COPY.failed,
      ),
    ).toBe(LOGIN_COPY.failed)
  })
  it('有驗證錯誤但不在指定欄位 → 預設句', () => {
    expect(
      authFailureText({ validationErrors: { _errors: ['x'] } }, ['email'], SIGNUP_COPY.failed),
    ).toBe(SIGNUP_COPY.failed)
  })
})
