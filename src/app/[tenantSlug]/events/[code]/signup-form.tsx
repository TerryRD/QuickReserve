'use client'

// 報名表單（示意圖 E5 下半部）。送出前先在畫面上檢查姓名、電話與每一題，錯誤標在欄位下方；
// 送出失敗一律留在表單、內容保留（規格 §7）。
import { useState, type ReactNode } from 'react'
import { useAction } from 'next-safe-action/hooks'
import { PrimaryCta } from '@/components/ui/primary-cta'
import { Button } from '@/components/ui/button'
import { PAYMENT_METHOD_LABEL } from '@/lib/events/event-terms'
import { cn } from '@/lib/utils'
import { createSignupAction } from './actions'
import { OPEN_LOOKUP_EVENT } from './lookup-form'
import { answerErrors, buildAnswers, emptyDraft, type AnswerDraft } from '../_lib/answers'
import { PRIVACY_NOTE, SUBMIT_FAILED_MESSAGE, formatNtd } from '../_lib/copy'
import { seatsLeftHint } from '../_lib/event-page-view'
import type { FormQuestion, SignupFormProps } from '../_lib/public-props'
import { signupNameSchema, signupPhoneSchema } from '../_lib/schemas'
import { fieldValidationMessage, serverErrorCode, serverErrorMessage } from '../_lib/server-error'

/** 人數上限在這個數字以下用一排按鈕，超過改下拉選單（規格 §5.3） */
const HEADCOUNT_BUTTONS_MAX = 5

const inputClass =
  'font-cjk h-12 w-full rounded-xl border-2 border-border bg-background px-4 text-base outline-none focus-visible:border-foreground aria-invalid:border-rose-500'

type TopError = { message: string; showLookup?: boolean }

function FieldError({ id, message }: { id: string; message: string | undefined }) {
  if (!message) return null
  return (
    <p id={id} role="alert" className="font-cjk mt-1.5 text-xs text-rose-600">
      {message}
    </p>
  )
}

function FieldLabel({
  htmlFor,
  required,
  children,
  hint,
}: {
  htmlFor?: string
  required?: boolean
  children: ReactNode
  hint?: ReactNode
}) {
  const Tag = htmlFor ? 'label' : 'div'
  return (
    <Tag htmlFor={htmlFor} className="font-cjk mb-2 block text-sm font-semibold">
      {children}
      {required && <span aria-hidden>＊</span>}
      {hint && <small className="ml-2 font-normal text-muted-foreground">{hint}</small>}
    </Tag>
  )
}

export function openLookup() {
  window.dispatchEvent(new Event(OPEN_LOOKUP_EVENT))
}

function LookupLink() {
  return (
    <a
      href="#lookup"
      onClick={openLookup}
      className="font-cjk ml-2 font-semibold underline underline-offset-4"
    >
      查詢我的報名
    </a>
  )
}

export default function SignupForm(props: SignupFormProps) {
  const { questions, maxPerSignup, fee, paymentMethod, submitMode } = props
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [headcount, setHeadcount] = useState(1)
  const [draft, setDraft] = useState<AnswerDraft>(emptyDraft)
  const [website, setWebsite] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [topError, setTopError] = useState<TopError | null>(null)
  const [waitlistPrompt, setWaitlistPrompt] = useState<{ hint: string | null } | null>(null)
  const [submitted, setSubmitted] = useState(false)

  const { execute, isPending } = useAction(createSignupAction, {
    onSuccess: ({ data }) => {
      if (data?.kind === 'can_waitlist') {
        setWaitlistPrompt({ hint: seatsLeftHint(props.capacity, data.seatsTaken, headcount) })
      } else if (data?.kind === 'submitted') {
        setSubmitted(true)
      }
    },
    onError: ({ error }) => {
      const nameMsg = fieldValidationMessage(error.validationErrors, 'name')
      const phoneMsg = fieldValidationMessage(error.validationErrors, 'phone')
      if (nameMsg || phoneMsg) {
        setErrors((prev) => ({
          ...prev,
          ...(nameMsg ? { name: nameMsg } : {}),
          ...(phoneMsg ? { phone: phoneMsg } : {}),
        }))
        return
      }
      if (error.validationErrors) {
        setTopError({ message: SUBMIT_FAILED_MESSAGE })
        return
      }
      const code = serverErrorCode(error.serverError)
      const message = serverErrorMessage(error.serverError, SUBMIT_FAILED_MESSAGE)
      switch (code) {
        case 'PHONE_ALREADY_SIGNED':
          setErrors((prev) => ({ ...prev, phone: message }))
          setTopError({ message, showLookup: true })
          return
        case 'NAME_INVALID':
          setErrors((prev) => ({ ...prev, name: message }))
          return
        case 'PHONE_INVALID':
          setErrors((prev) => ({ ...prev, phone: message }))
          return
        case 'HEADCOUNT_INVALID':
          setErrors((prev) => ({ ...prev, headcount: message }))
          return
        // 資料庫不會說是哪一題，只能放在上方的通用位置
        case 'ANSWER_REQUIRED':
          setTopError({ message: '有必填的題目還沒填，請檢查後再送出' })
          return
        case 'ANSWER_INVALID':
          setTopError({ message: '有題目的回答格式不對，請檢查後再送出' })
          return
        case 'EVENT_FULL': {
          const details = (error.serverError as { details?: { seatsTaken?: unknown } }).details
          const taken = typeof details?.seatsTaken === 'number' ? details.seatsTaken : null
          const hint = seatsLeftHint(props.capacity, taken, headcount)
          setTopError({ message: hint ? `${message}，${hint}` : message })
          return
        }
        default:
          setTopError({ message })
      }
    },
  })

  if (submitted) {
    return (
      <p
        role="status"
        className="font-cjk rounded-xl border border-border bg-muted px-4 py-3 text-sm"
      >
        報名已送出。
      </p>
    )
  }

  const setText = (id: string, v: string) =>
    setDraft((d) => ({ ...d, text: { ...d.text, [id]: v } }))

  function validate(): { answers: Record<string, unknown> } | null {
    const next: Record<string, string> = {}
    const n = signupNameSchema.safeParse(name)
    if (!n.success) next.name = n.error.issues[0]?.message ?? ''
    const p = signupPhoneSchema.safeParse(phone)
    if (!p.success) next.phone = p.error.issues[0]?.message ?? ''
    const answers = buildAnswers(questions, draft)
    Object.assign(next, answerErrors(questions, answers, draft))
    setErrors(next)
    return Object.keys(next).length === 0 ? { answers } : null
  }

  function submit(allowWaitlist: boolean) {
    setTopError(null)
    setWaitlistPrompt(null)
    const ok = validate()
    if (!ok) {
      setTopError({ message: '有欄位需要修正，請看標示的地方' })
      return
    }
    execute({
      tenantSlug: props.tenantSlug,
      code: props.code,
      eventId: props.eventId,
      name,
      phone,
      headcount: maxPerSignup > 1 ? headcount : 1,
      answers: ok.answers,
      allowWaitlist,
      website,
    })
  }

  const count = maxPerSignup > 1 ? headcount : 1
  const isWaitlist = submitMode === 'waitlist'

  return (
    <form
      noValidate
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault()
        // 按鈕寫「排候補」時就是同意排候補（規格 §9.2）
        submit(isWaitlist)
      }}
    >
      {topError && (
        <p
          role="alert"
          className="font-cjk rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-100"
        >
          {topError.message}
          {topError.showLookup && <LookupLink />}
        </p>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <FieldLabel htmlFor="signup-name" required>
            姓名
          </FieldLabel>
          <input
            id="signup-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="你的名字"
            autoComplete="name"
            aria-invalid={Boolean(errors.name)}
            aria-describedby={errors.name ? 'signup-name-error' : undefined}
            className={inputClass}
          />
          <FieldError id="signup-name-error" message={errors.name} />
        </div>
        <div>
          <FieldLabel htmlFor="signup-phone" required>
            手機
          </FieldLabel>
          <input
            id="signup-phone"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="0912345678"
            inputMode="tel"
            autoComplete="tel"
            aria-invalid={Boolean(errors.phone)}
            aria-describedby={errors.phone ? 'signup-phone-error' : undefined}
            className={inputClass}
          />
          <FieldError id="signup-phone-error" message={errors.phone} />
        </div>
      </div>

      {maxPerSignup > 1 && (
        <div>
          <FieldLabel
            htmlFor={maxPerSignup > HEADCOUNT_BUTTONS_MAX ? 'signup-headcount' : undefined}
            required
            hint={`（幫朋友一起報；這場一筆最多 ${maxPerSignup} 人）`}
          >
            人數
          </FieldLabel>
          {maxPerSignup <= HEADCOUNT_BUTTONS_MAX ? (
            <div role="group" aria-label="人數" className="flex flex-wrap gap-2">
              {Array.from({ length: maxPerSignup }, (_, i) => i + 1).map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={headcount === n}
                  onClick={() => setHeadcount(n)}
                  className={cn(
                    'font-cjk min-w-[64px] rounded-full border px-4 py-2 text-sm transition',
                    headcount === n
                      ? 'border-foreground bg-primary text-primary-foreground'
                      : 'border-border bg-card hover:border-foreground/40',
                  )}
                >
                  {n} 人
                </button>
              ))}
            </div>
          ) : (
            <select
              id="signup-headcount"
              value={headcount}
              onChange={(e) => setHeadcount(Number(e.target.value))}
              className={inputClass}
            >
              {Array.from({ length: maxPerSignup }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n} 人
                </option>
              ))}
            </select>
          )}
          <p className="font-cjk mt-1.5 text-xs text-muted-foreground">
            題目只要填你這一份，同行的人不用各填。
          </p>
          <FieldError id="signup-headcount-error" message={errors.headcount} />
        </div>
      )}

      {questions.map((q) => (
        <QuestionField
          key={q.id}
          q={q}
          draft={draft}
          setDraft={setDraft}
          setText={setText}
          error={errors[q.id]}
        />
      ))}

      {/* 給機器填的隱藏欄位：畫面外、螢幕閱讀器與鍵盤都略過；有值就當作成功但不寫入 */}
      <div
        aria-hidden="true"
        className="absolute left-[-10000px] top-auto h-px w-px overflow-hidden"
      >
        <label htmlFor="signup-website">網站</label>
        <input
          id="signup-website"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
      </div>

      {!isWaitlist && paymentMethod !== 'free' && (
        <div className="font-cjk rounded-xl border border-border bg-muted px-4 py-3 text-sm">
          應付金額：{formatNtd(fee)} × {count} 人 = <b>{formatNtd(fee * count)}</b>。
          {paymentMethod === 'transfer'
            ? `送出後會看到收款帳號，名額替你保留 ${props.transferHoldHours} 小時。`
            : `${PAYMENT_METHOD_LABEL.onsite}：當天到場再付給教練。`}
        </div>
      )}

      {waitlistPrompt && (
        <div
          role="alert"
          className="font-cjk rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
        >
          <b>剛剛額滿了，要改排候補嗎？</b>
          <p className="mt-1 leading-relaxed">
            {waitlistPrompt.hint ? `${waitlistPrompt.hint}，你報了 ${count} 人。` : ''}
            排候補不用付款，有空位時教練會打電話給你。你填的內容都還在。
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="accent"
              size="pill"
              disabled={isPending}
              onClick={() => submit(true)}
            >
              排候補
            </Button>
            <Button
              type="button"
              variant="outline"
              size="pill"
              disabled={isPending}
              onClick={() => setWaitlistPrompt(null)}
            >
              先不要
            </Button>
          </div>
        </div>
      )}

      <PrimaryCta type="submit" disabled={isPending} className="w-full justify-between sm:w-auto">
        {isPending ? '送出中…' : isWaitlist ? '排候補' : '送出報名'}
      </PrimaryCta>
      <p className="font-cjk text-xs leading-relaxed text-muted-foreground">{PRIVACY_NOTE}</p>
    </form>
  )
}

function QuestionField({
  q,
  draft,
  setDraft,
  setText,
  error,
}: {
  q: FormQuestion
  draft: AnswerDraft
  setDraft: (fn: (d: AnswerDraft) => AnswerDraft) => void
  setText: (id: string, v: string) => void
  error: string | undefined
}) {
  const inputId = `q-${q.id}`
  const errorId = `q-${q.id}-error`
  const describedBy = error ? errorId : undefined
  const hint = q.help_text || undefined
  const otherOn = Boolean(draft.otherOn[q.id])
  const setOther = (on: boolean) =>
    setDraft((d) => ({ ...d, otherOn: { ...d.otherOn, [q.id]: on } }))
  const otherInput = otherOn && (
    <input
      aria-label={`${q.label}：其他的內容`}
      value={draft.otherText[q.id] ?? ''}
      onChange={(e) =>
        setDraft((d) => ({ ...d, otherText: { ...d.otherText, [q.id]: e.target.value } }))
      }
      maxLength={100}
      className="font-cjk ml-2 h-9 min-w-0 flex-1 rounded-lg border border-border bg-background px-2 text-sm"
    />
  )

  let control: ReactNode
  switch (q.kind) {
    case 'short_text':
    case 'number':
    case 'date':
    case 'time':
      control = (
        <input
          id={inputId}
          type={q.kind === 'date' ? 'date' : q.kind === 'time' ? 'time' : 'text'}
          inputMode={q.kind === 'number' ? 'numeric' : undefined}
          placeholder={
            q.kind === 'number' ? '填數字' : q.kind === 'short_text' ? '你的回答' : undefined
          }
          value={draft.text[q.id] ?? ''}
          onChange={(e) => setText(q.id, e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className={inputClass}
        />
      )
      break
    case 'paragraph':
      control = (
        <textarea
          id={inputId}
          rows={3}
          placeholder="你的回答"
          value={draft.text[q.id] ?? ''}
          onChange={(e) => setText(q.id, e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className="font-cjk min-h-[88px] w-full rounded-xl border-2 border-border bg-background px-4 py-3 text-base outline-none focus-visible:border-foreground aria-invalid:border-rose-500"
        />
      )
      break
    case 'dropdown':
      control = (
        <select
          id={inputId}
          value={draft.text[q.id] ?? ''}
          onChange={(e) => setText(q.id, e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className={inputClass}
        >
          <option value="">請選擇</option>
          {q.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      )
      break
    case 'single':
      control = (
        <div role="radiogroup" aria-describedby={describedBy} className="space-y-1">
          {q.options.map((o) => (
            <label key={o} className="font-cjk flex min-h-10 items-center gap-3 text-sm">
              <input
                type="radio"
                name={inputId}
                checked={!otherOn && draft.text[q.id] === o}
                onChange={() => {
                  setOther(false)
                  setText(q.id, o)
                }}
                className="size-4 accent-foreground"
              />
              {o}
            </label>
          ))}
          {q.allow_other && (
            <label className="font-cjk flex min-h-10 items-center gap-3 text-sm">
              <input
                type="radio"
                name={inputId}
                checked={otherOn}
                onChange={() => setOther(true)}
                className="size-4 accent-foreground"
              />
              其他
              {otherInput}
            </label>
          )}
        </div>
      )
      break
    case 'multi':
      control = (
        <div role="group" aria-describedby={describedBy} className="space-y-1">
          {q.options.map((o) => {
            const checked = (draft.multi[q.id] ?? []).includes(o)
            return (
              <label key={o} className="font-cjk flex min-h-10 items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) =>
                    setDraft((d) => {
                      const cur = d.multi[q.id] ?? []
                      const next = e.target.checked ? [...cur, o] : cur.filter((x) => x !== o)
                      return { ...d, multi: { ...d.multi, [q.id]: next } }
                    })
                  }
                  className="size-4 accent-foreground"
                />
                {o}
              </label>
            )
          })}
          {q.allow_other && (
            <label className="font-cjk flex min-h-10 items-center gap-3 text-sm">
              <input
                type="checkbox"
                checked={otherOn}
                onChange={(e) => setOther(e.target.checked)}
                className="size-4 accent-foreground"
              />
              其他
              {otherInput}
            </label>
          )}
        </div>
      )
      break
    case 'scale': {
      const min = typeof q.settings.min === 'number' ? q.settings.min : 1
      const max = typeof q.settings.max === 'number' ? q.settings.max : 5
      const minLabel = typeof q.settings.min_label === 'string' ? q.settings.min_label : ''
      const maxLabel = typeof q.settings.max_label === 'string' ? q.settings.max_label : ''
      control = (
        <div
          role="radiogroup"
          aria-describedby={describedBy}
          className="font-cjk flex flex-wrap items-center gap-2 text-sm"
        >
          {minLabel && <span className="text-muted-foreground">{minLabel}</span>}
          {Array.from({ length: max - min + 1 }, (_, i) => min + i).map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={draft.scale[q.id] === n}
              onClick={() => setDraft((d) => ({ ...d, scale: { ...d.scale, [q.id]: n } }))}
              className={cn(
                'size-10 rounded-full border text-sm transition',
                draft.scale[q.id] === n
                  ? 'border-foreground bg-primary text-primary-foreground'
                  : 'border-border bg-card hover:border-foreground/40',
              )}
            >
              {n}
            </button>
          ))}
          {maxLabel && <span className="text-muted-foreground">{maxLabel}</span>}
        </div>
      )
      break
    }
    default:
      control = null
  }

  const labelFor =
    q.kind === 'single' || q.kind === 'multi' || q.kind === 'scale' ? undefined : inputId
  return (
    <div>
      <FieldLabel
        htmlFor={labelFor}
        required={q.is_required}
        hint={q.kind === 'multi' ? (hint ?? '可以複選') : hint}
      >
        {q.label}
      </FieldLabel>
      {control}
      <FieldError id={errorId} message={error} />
    </div>
  )
}
