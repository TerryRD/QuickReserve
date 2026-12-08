'use server'

import { z } from 'zod'
import { redirect } from 'next/navigation'
import { actionClient } from '@/lib/safe-action'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { AppError } from '@/lib/errors'
import { safePath } from '@/lib/safe-path'
import { checkPasswordStrength } from '@/lib/password-strength'
import { SIGNUP_COPY, signupErrorText } from '../auth-errors'

const SignupSchema = z.object({
  email: z.string().email(SIGNUP_COPY.invalidEmail),
  password: z
    .string()
    .min(8, SIGNUP_COPY.passwordTooShort)
    .refine((p) => checkPasswordStrength(p).ok, SIGNUP_COPY.weakPassword),
  displayName: z.string().min(1, SIGNUP_COPY.nameRequired).max(50, SIGNUP_COPY.nameTooLong),
  inviteToken: z.string().optional(),
  redirectTo: z.string().optional(),
})

export const signupAction = actionClient
  .inputSchema(SignupSchema)
  .action(async ({ parsedInput }) => {
    const supabase = await createSupabaseServerClient()
    const { error, data } = await supabase.auth.signUp({
      email: parsedInput.email,
      password: parsedInput.password,
      options: {
        data: { display_name: parsedInput.displayName },
        emailRedirectTo: `${process.env.NEXT_PUBLIC_APP_URL}/callback`,
      },
    })
    if (error) {
      console.error('[signup] Supabase 註冊失敗', error.code, error.status, error.message)
      throw new AppError('SIGNUP_FAILED', signupErrorText(error))
    }
    if (!data.user) throw new AppError('SIGNUP_FAILED', SIGNUP_COPY.failed)

    await supabase.from('customers').upsert({
      id: data.user.id,
      display_name: parsedInput.displayName,
    })

    // Invite token branch — keep existing flow (login → invite)
    if (parsedInput.inviteToken) {
      redirect(`/login?redirect=/invite/${parsedInput.inviteToken}`)
    }

    const target = safePath(parsedInput.redirectTo)

    // If Supabase auto-signed-in (no email confirmation required), redirect to target directly
    if (data.session) {
      redirect(target)
    }

    // Otherwise show login with signedup banner + carry redirect through
    redirect(`/login?signedup=1&redirect=${encodeURIComponent(target)}`)
  })
