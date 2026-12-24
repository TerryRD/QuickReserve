'use client'

import { Suspense, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button, buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Kicker } from '@/components/ui/kicker'
import { SidePanel } from '../side-panel'
import { loginAction } from './actions'
import { authFailureText, LOGIN_COPY } from '../auth-errors'

const SIDE_LINES = [
  '登入後可購買堂數、預約時段、改期或取消預約。',
  '教練核准後會以推播通知您。',
  '您的密碼經過加密保存，連教練也看不到。',
]

function LoginForm() {
  const params = useSearchParams()
  const redirectTo = params.get('redirect') ?? '/'
  const signedUp = params.get('signedup')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const { execute, isPending } = useAction(loginAction, {
    onError: ({ error }) => {
      toast.error(authFailureText(error, ['email', 'password'], LOGIN_COPY.failed))
    },
  })

  return (
    <div className="flex w-full flex-col gap-6 self-center sm:max-w-[480px]">
      {signedUp && (
        <div className="rounded-2xl border border-accent bg-accent/30 p-4">
          <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-foreground">
            SIGNED UP ·
          </div>
          <div className="font-cjk mt-1 text-sm text-foreground">
            註冊成功!請使用剛剛建立的帳號登入。
          </div>
        </div>
      )}

      <div>
        <Kicker className="mb-3 text-[11px] tracking-[0.2em]">STEP 01 · LOGIN</Kicker>
        <h1 className="font-display font-cjk text-[56px] font-normal uppercase leading-[0.95] tracking-tight">
          歡迎回來
        </h1>
        <p className="font-cjk mt-3.5 text-sm leading-relaxed text-muted-foreground">
          還沒有帳號？{' '}
          <Link
            href="/signup"
            className="font-semibold text-foreground underline-offset-4 hover:underline"
          >
            建立帳號
          </Link>
          {' · '}學員 / 教練共用同一個入口。
        </p>
      </div>

      <form
        className="flex flex-col gap-[18px]"
        onSubmit={(e) => {
          e.preventDefault()
          execute({ email, password, redirectTo })
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="email" className="font-cjk text-[13px] font-semibold">
            Email
          </Label>
          <Input
            id="email"
            type="email"
            required
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="font-cjk h-12 rounded-xl border-[1.5px] border-border bg-background px-4 text-sm"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="password" className="font-cjk text-[13px] font-semibold">
            密碼
          </Label>
          <Input
            id="password"
            type="password"
            required
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="font-cjk h-12 rounded-xl border-[1.5px] border-border bg-background px-4 text-sm"
          />
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            variant="default"
            size="pill"
            withArrow="inline"
            disabled={isPending}
          >
            {isPending ? '登入中...' : '登入'}
          </Button>
          <Link
            href={`/signup${redirectTo !== '/' ? `?redirect=${encodeURIComponent(redirectTo)}` : ''}`}
            className={cn(buttonVariants({ variant: 'pill-outline', size: 'pill' }))}
          >
            建立帳號
          </Link>
        </div>
        <p className="font-cjk text-[12px] text-muted-foreground">
          忘記密碼？學員請聯絡您的教練，教練請聯絡平台管理員。
        </p>
        <div className="font-mono mt-1 text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground">
          登入即表示同意服務條款 · 隱私權政策
        </div>
      </form>
    </div>
  )
}

export default function LoginPage() {
  return (
    <div className="grid flex-1 grid-cols-1 lg:grid-cols-2">
      <div className="flex w-full flex-col px-6 py-10 sm:px-12 sm:py-14 lg:px-[88px] lg:py-[72px]">
        <Suspense fallback={null}>
          <LoginForm />
        </Suspense>
      </div>
      <SidePanel title="登入　WELCOME BACK" lines={SIDE_LINES} />
    </div>
  )
}
