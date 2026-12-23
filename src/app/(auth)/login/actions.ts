'use server'

import { z } from 'zod'
import { redirect } from 'next/navigation'
import { actionClient } from '@/lib/safe-action'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { AppError } from '@/lib/errors'
import { safePath } from '@/lib/safe-path'
import { LOGIN_COPY, loginErrorText } from '../auth-errors'

const LoginSchema = z.object({
  email: z.string().email(LOGIN_COPY.invalidEmail),
  password: z.string().min(6, LOGIN_COPY.passwordTooShort),
  redirectTo: z.string().optional(),
})

export const loginAction = actionClient.inputSchema(LoginSchema).action(async ({ parsedInput }) => {
  const supabase = await createSupabaseServerClient()
  const { error } = await supabase.auth.signInWithPassword({
    email: parsedInput.email,
    password: parsedInput.password,
  })
  if (error) throw new AppError('AUTH_FAILED', loginErrorText(error))
  redirect(safePath(parsedInput.redirectTo))
})
