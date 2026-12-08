'use client'

// 查詢我的報名（示意圖 E7）：活動頁上按「查詢我的報名」展開的小表單，手機＋姓名。
// 查到了伺服器直接導到那筆報名的結果頁；查不到一律同一句，不透露是哪一個不對。
import { useEffect, useState } from 'react'
import { useAction } from 'next-safe-action/hooks'
import { Button } from '@/components/ui/button'
import { lookupSignupAction } from './actions'
import { GENERIC_FAILED_MESSAGE } from '../_lib/copy'
import type { LookupFormProps } from '../_lib/public-props'
import { signupNameSchema, signupPhoneSchema } from '../_lib/schemas'
import { fieldValidationMessage, serverErrorMessage } from '../_lib/server-error'

/** 其他元件（報名表單的「查詢我的報名」連結）用這個事件把查詢表單打開 */
export const OPEN_LOOKUP_EVENT = 'event-signup:open-lookup'

const inputClass =
  'font-cjk h-12 w-full rounded-xl border-2 border-border bg-background px-4 text-base outline-none focus-visible:border-foreground aria-invalid:border-rose-500'

export default function LookupForm(props: LookupFormProps) {
  const [open, setOpen] = useState(false)
  const [phone, setPhone] = useState('')
  const [name, setName] = useState('')
  const [errors, setErrors] = useState<{ phone?: string; name?: string }>({})
  const [topError, setTopError] = useState<string | null>(null)

  useEffect(() => {
    const sync = () => {
      if (window.location.hash === '#lookup') setOpen(true)
    }
    const openNow = () => setOpen(true)
    sync()
    window.addEventListener('hashchange', sync)
    window.addEventListener(OPEN_LOOKUP_EVENT, openNow)
    return () => {
      window.removeEventListener('hashchange', sync)
      window.removeEventListener(OPEN_LOOKUP_EVENT, openNow)
    }
  }, [])

  const { execute, isPending } = useAction(lookupSignupAction, {
    onError: ({ error }) => {
      const phoneMsg = fieldValidationMessage(error.validationErrors, 'phone')
      const nameMsg = fieldValidationMessage(error.validationErrors, 'name')
      if (phoneMsg || nameMsg) {
        setErrors({ phone: phoneMsg ?? undefined, name: nameMsg ?? undefined })
        return
      }
      setTopError(serverErrorMessage(error.serverError, GENERIC_FAILED_MESSAGE))
    },
  })

  return (
    <section id="lookup" className="scroll-mt-6">
      {!open ? (
        <p className="font-cjk text-sm text-muted-foreground">
          已經報名過了？
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="ml-2 font-semibold text-foreground underline underline-offset-4"
          >
            查詢我的報名
          </button>
        </p>
      ) : (
        <form
          noValidate
          className="rounded-2xl border border-border bg-card p-5"
          onSubmit={(e) => {
            e.preventDefault()
            setTopError(null)
            const p = signupPhoneSchema.safeParse(phone)
            const n = signupNameSchema.safeParse(name)
            const next = {
              phone: p.success ? undefined : p.error.issues[0]?.message,
              name: n.success ? undefined : n.error.issues[0]?.message,
            }
            setErrors(next)
            if (next.phone || next.name) return
            execute({
              tenantSlug: props.tenantSlug,
              code: props.code,
              eventId: props.eventId,
              phone,
              name,
            })
          }}
        >
          <h2 className="font-cjk mb-4 text-base font-bold">查詢我的報名</h2>
          {topError && (
            <p
              role="alert"
              className="font-cjk mb-4 rounded-xl border border-border bg-muted px-4 py-3 text-sm"
            >
              {topError}
            </p>
          )}
          <label htmlFor="lookup-phone" className="font-cjk mb-2 block text-sm font-semibold">
            報名時填的手機<span aria-hidden>＊</span>
          </label>
          <input
            id="lookup-phone"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="0912345678"
            inputMode="tel"
            autoComplete="tel"
            aria-invalid={Boolean(errors.phone)}
            className={inputClass}
          />
          {errors.phone && (
            <p role="alert" className="font-cjk mt-1.5 text-xs text-rose-600">
              {errors.phone}
            </p>
          )}
          <label htmlFor="lookup-name" className="font-cjk mb-2 mt-4 block text-sm font-semibold">
            報名時填的姓名<span aria-hidden>＊</span>
          </label>
          <input
            id="lookup-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="您的名字"
            autoComplete="name"
            aria-invalid={Boolean(errors.name)}
            className={inputClass}
          />
          {errors.name && (
            <p role="alert" className="font-cjk mt-1.5 text-xs text-rose-600">
              {errors.name}
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="pill"
              disabled={isPending}
              onClick={() => {
                setOpen(false)
                setTopError(null)
              }}
            >
              返回
            </Button>
            <Button type="submit" size="pill" disabled={isPending}>
              {isPending ? '查詢中…' : '查詢'}
            </Button>
          </div>
        </form>
      )}
    </section>
  )
}
