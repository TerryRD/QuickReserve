'use client'

// 建立／編輯活動（示意圖 E2、E2a、E9 下半）。只吃 props；資料由伺服器端頁面查好傳進來。
// 鎖定規則來自 eventEditRules／questionRules，檢查來自 eventPayloadIssues（伺服器端會再跑一次）。
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import ConfirmDialog from '@/components/confirm-dialog'
import {
  EVENT_CAPACITY_MAX,
  EVENT_CAPACITY_MIN,
  EVENT_FEE_MAX,
  EVENT_STATUS_LABEL,
  HOLD_HOURS_OPTIONS,
  MAX_PER_SIGNUP_MIN,
  NO_REFUND_DAYS_MAX,
  PAYMENT_METHOD_LABEL,
  type EventStatus,
} from '@/lib/events/event-terms'
import { refundRuleSentence } from '@/lib/events/refund-text'
import { cn } from '@/lib/utils'
import {
  changeEventStatusAction,
  checkBookingConflictsAction,
  deleteDraftEventAction,
  saveEventAction,
} from '../actions'
import BookingConflictsNotice, { type ConflictCheckState } from './booking-conflicts-notice'
import CopyButton from './copy-button'
import { formatEventRangeShort, paymentAccountWarning } from './event-list-logic'
import PaymentMissingNotice from './payment-missing-notice'
import {
  conflictCheckNeeded,
  eventEditRules,
  eventPayloadIssues,
  formToPayload,
  refundNoteAfterMethodChange,
  taipeiLocalToIso,
  timeChanged,
  type EditableQuestion,
  type EventFormValues,
  type FieldIssues,
  type HostOption,
  type PaidMethod,
  type PaymentSummary,
  type SaveIntent,
  type TimeAndHosts,
} from './event-form-logic'
import QuestionSection from './question-editor'
import { RadioDot, optRow } from './option-marks'

export type EventFormProps = {
  /** 新活動也先給一個 id（頁面產生），重送時不會多建一場 */
  eventId: string
  /** 新活動是 null */
  status: EventStatus | null
  initialValues: EventFormValues
  initialQuestions: EditableQuestion[]
  /** 編輯前的時間與帶活動的教練；新活動是 null */
  original: TimeAndHosts | null
  /** 有任何一筆報名（含已取消） */
  hasSignups: boolean
  /** 報名個資已刪除 */
  purged: boolean
  /** 個資刪除後留下的統計（每行一句）；沒有刪除是 null */
  purgeStats: string[] | null
  /** 已佔名額（人數） */
  seatsTaken: number
  /** 正式報名的電話（改時間時「複製全部電話」用） */
  occupyingPhones: string[]
  hostOptions: HostOption[]
  paymentSummary: PaymentSummary | null
  isOwner: boolean
  /** 教練有沒有填 LINE */
  hasLine: boolean
  /** 公開的活動頁路徑；草稿或新活動是 null */
  publicPath: string | null
}

const INTENT_LABEL: Record<SaveIntent, string> = {
  draft: '儲存草稿',
  open: '開放報名',
  save: '儲存',
}

const GENERIC_ERROR = '操作失敗，請稍後再試'

/** 查撞期時等著做的事：底部的三種儲存方式，或「重新開放報名」 */
type PendingAction = SaveIntent | 'reopen'

const sec = 'rounded-2xl border bg-card p-4 sm:p-5'
const h = 'mb-2 text-base font-semibold'
const lab = 'mt-3 mb-1 block text-sm font-medium'
const hintCls = 'mt-1 text-xs text-muted-foreground'
const errCls = 'mt-1 text-xs text-destructive'
const amber = 'mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900'
const gray = 'mt-3 rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground'
const lockPill = 'ml-1 rounded-full bg-slate-200 px-1.5 py-px text-[10px] text-slate-600'
/** 鎖住的欄位：示意圖的 .inp.lock（灰底、灰字） */
const lockedBox = 'rounded-lg border bg-muted px-2.5 py-1.5 text-sm text-muted-foreground'
const textareaCls =
  'w-full resize-none overflow-hidden rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50'

/** 付款方式的兩個選項（名稱與說明照示意圖 E2） */
const PAID_METHOD_OPTIONS = [
  ['transfer', PAYMENT_METHOD_LABEL.transfer, '報名完會看到你的收款帳號，轉帳後回來填帳號末 5 碼'],
  ['onsite', '活動當天現場付款', '報名就算數，當天你收到錢再按「已收款」'],
] as const

/** 隨內容長高的文字框（預設文字要整段看得到，手機上也不被切掉） */
function AutoTextarea({
  value,
  onChange,
  minRows,
  className,
  ...rest
}: {
  value: string
  onChange: (text: string) => void
  minRows: number
  className?: string
  id?: string
  'aria-label'?: string
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => {
      el.style.height = 'auto'
      el.style.height = `${el.scrollHeight + 2}px`
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [value])
  return (
    <textarea
      ref={ref}
      rows={minRows}
      className={cn(textareaCls, className)}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      {...rest}
    />
  )
}

function Field({
  id,
  label,
  error,
  hint,
  children,
}: {
  id?: string
  label: ReactNode
  error?: string
  hint?: ReactNode
  children: ReactNode
}) {
  return (
    <div>
      <label className={lab} htmlFor={id}>
        {label}
      </label>
      {children}
      {hint && <p className={hintCls}>{hint}</p>}
      {error && <p className={errCls}>{error}</p>}
    </div>
  )
}

function serverErrorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    const m = (error as { message?: unknown }).message
    if (typeof m === 'string' && m.trim()) return m
  }
  return GENERIC_ERROR
}

function serverErrorIssues(error: unknown): FieldIssues | null {
  if (!error || typeof error !== 'object' || !('details' in error)) return null
  const d = (error as { details?: unknown }).details
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null
  const out: FieldIssues = {}
  for (const [k, v] of Object.entries(d)) if (typeof v === 'string') out[k] = v
  return Object.keys(out).length > 0 ? out : null
}

export default function EventForm(props: EventFormProps) {
  const {
    eventId,
    status,
    original,
    hasSignups,
    purged,
    purgeStats,
    seatsTaken,
    occupyingPhones,
    hostOptions,
    paymentSummary,
    isOwner,
    hasLine,
    publicPath,
  } = props
  const router = useRouter()
  const rules = eventEditRules({ status, hasSignups, purged })
  const editable = !rules.readOnly
  const [v, setV] = useState<EventFormValues>(props.initialValues)
  const [questions, setQuestions] = useState<EditableQuestion[]>(props.initialQuestions)
  const [issues, setIssues] = useState<FieldIssues>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<ConflictCheckState>({ kind: 'idle' })
  const [pendingIntent, setPendingIntent] = useState<PendingAction | null>(null)
  /** 這次查撞期用的時間與教練（提醒上顯示的教練名字與時間照這一份） */
  const [checkedTarget, setCheckedTarget] = useState<TimeAndHosts | null>(null)
  const startRef = useRef<HTMLInputElement>(null)

  const save = useAction(saveEventAction)
  const check = useAction(checkBookingConflictsAction)
  const changeStatus = useAction(changeEventStatusAction)
  const removeDraft = useAction(deleteDraftEventAction)
  const busy = save.isPending || check.isPending || changeStatus.isPending || removeDraft.isPending

  function patch(next: Partial<EventFormValues>) {
    setV((prev) => ({ ...prev, ...next }))
    // 改了任何欄位，先前的撞期結果就不算數
    setConflict({ kind: 'idle' })
  }

  const fee = /^\d+$/.test(v.fee.trim()) ? Number(v.fee) : Number.NaN
  const isPaid = Number.isFinite(fee) && fee > 0
  const isTransfer = isPaid && v.paymentMethod === 'transfer'
  const paymentWarning = paymentAccountWarning({
    status,
    fee: Number.isFinite(fee) ? fee : 0,
    paymentMethod: v.paymentMethod,
    hasPaymentAccount: paymentSummary !== null,
  })
  const startIso = taipeiLocalToIso(v.startDate, v.startTime)
  const endIso = taipeiLocalToIso(v.endDate, v.endTime)
  const current: TimeAndHosts = {
    startAt: startIso ?? '',
    endAt: endIso ?? '',
    hostMemberIds: v.hostMemberIds,
  }
  const showTimeChangeWarning = hasSignups && timeChanged(original, current)
  const noRefundDays = /^\d+$/.test(v.noRefundDays.trim()) ? Number(v.noRefundDays) : null
  const hostNamesOf = (ids: readonly string[]) =>
    hostOptions
      .filter((o) => ids.includes(o.id))
      .map((o) => o.label.replace(/（我）$/, ''))
      .join('、')

  /**
   * 查撞期（只提醒、不擋）。沒有撞到回 true，呼叫端直接繼續；
   * 有撞到或查詢失敗回 false，留下提醒，等教練按「知道了，照樣…」才繼續。
   */
  async function conflictsClear(action: PendingAction, target: TimeAndHosts): Promise<boolean> {
    setPendingIntent(action)
    setCheckedTarget(target)
    setConflict({ kind: 'checking' })
    const res = await check.executeAsync({
      hostMemberIds: [...target.hostMemberIds],
      startAt: target.startAt,
      endAt: target.endAt,
    })
    if (!res?.data) {
      setConflict({ kind: 'error' })
      return false
    }
    if (res.data.conflicts.length > 0) {
      setConflict({ kind: 'found', conflicts: res.data.conflicts })
      return false
    }
    setConflict({ kind: 'idle' })
    return true
  }

  async function doSave(intent: SaveIntent) {
    setFormError(null)
    const payload = formToPayload(eventId, intent, v, questions)
    const res = await save.executeAsync(payload)
    if (res?.data) {
      setConflict({ kind: 'idle' })
      toast.success(intent === 'open' ? '已開放報名' : '已儲存')
      router.push('/events')
      router.refresh()
      return
    }
    const fieldIssues = serverErrorIssues(res?.serverError)
    if (fieldIssues) setIssues(fieldIssues)
    setFormError(res?.serverError ? serverErrorMessage(res.serverError) : GENERIC_ERROR)
  }

  async function submit(intent: SaveIntent) {
    setFormError(null)
    const payload = formToPayload(eventId, intent, v, questions)
    const found = eventPayloadIssues(payload, {
      now: new Date(),
      originalStartAt: original?.startAt ?? null,
      seatsTaken,
    })
    setIssues(found)
    if (Object.keys(found).length > 0) {
      setFormError('有欄位需要修正，請看標示紅字的地方')
      return
    }
    if (conflictCheckNeeded(intent, original, payload) && !(await conflictsClear(intent, payload)))
      return
    await doSave(intent)
  }

  /**
   * 停止報名、重新開放報名：只改狀態，表單上沒存的修改不送出（與原本一樣）。
   * 要不要先查撞期照 conflictCheckNeeded；查的是資料庫裡現在存的時間與教練（original），不是表單上的。
   */
  async function changeStatusWithCheck(to: 'open' | 'closed') {
    setFormError(null)
    const action = to === 'open' ? 'reopen' : 'close'
    if (
      original &&
      conflictCheckNeeded(action, original, original) &&
      !(await conflictsClear('reopen', original))
    )
      return
    await runStatus(to)
  }

  async function runStatus(to: 'open' | 'closed') {
    setFormError(null)
    const res = await changeStatus.executeAsync({ eventId, to })
    if (res?.data) {
      setConflict({ kind: 'idle' })
      toast.success(to === 'closed' ? '已停止報名' : '已重新開放報名')
      router.refresh()
      return
    }
    setFormError(serverErrorMessage(res?.serverError))
  }

  async function runDelete() {
    setFormError(null)
    const res = await removeDraft.executeAsync({ eventId })
    if (res?.data) {
      toast.success('已刪除草稿')
      router.push('/events')
      router.refresh()
      return
    }
    setFormError(serverErrorMessage(res?.serverError))
  }

  function toggleHost(id: string) {
    const has = v.hostMemberIds.includes(id)
    patch({
      hostMemberIds: has ? v.hostMemberIds.filter((x) => x !== id) : [...v.hostMemberIds, id],
    })
  }

  function changeMethod(to: PaidMethod) {
    patch({
      paymentMethod: to,
      refundNote: refundNoteAfterMethodChange(v.refundNote, v.paymentMethod, to),
    })
  }

  return (
    <div className="space-y-5 pb-16">
      <div>
        <Link href="/events" className="text-sm text-muted-foreground hover:text-foreground">
          ← 活動
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight">
            {status === null ? '新增活動' : '編輯活動'}
          </h1>
          {status && (
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
              {EVENT_STATUS_LABEL[status]}
            </span>
          )}
          {publicPath && (
            <CopyButton
              value={publicPath}
              absolutePath
              label="複製連結"
              successMessage="已複製報名連結"
            />
          )}
        </div>
        {status === null && (
          <p className="mt-1 text-sm text-muted-foreground">
            填好名稱和時間就可以開放報名，其他都有預設值
          </p>
        )}
      </div>

      {rules.readOnly && (
        <div className={gray} role="status">
          {rules.readOnlyReason}
          {purgeStats && purgeStats.length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {purgeStats.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {!hasLine && !rules.readOnly && (
        <div className={amber}>
          你還沒填 LINE，報名者會找不到你。
          {isOwner ? (
            <Link href="/settings/profile" className="ml-1 underline underline-offset-2">
              到公開頁設定填寫
            </Link>
          ) : (
            '請負責人到公開頁設定填寫。'
          )}
        </div>
      )}

      <fieldset disabled={rules.readOnly || busy} className="space-y-5">
        {/* ① 基本資料 */}
        <section className={sec}>
          <h2 className={h}>① 基本資料</h2>
          <Field id="ev-title" label="活動名稱＊" error={issues.title}>
            <Input
              id="ev-title"
              value={v.title}
              onChange={(e) => patch({ title: e.target.value })}
              aria-invalid={!!issues.title}
            />
          </Field>
          <div className="grid gap-x-4 sm:grid-cols-2">
            <Field id="ev-start-date" label="開始＊" error={issues.startAt}>
              <div className="flex gap-2">
                <Input
                  id="ev-start-date"
                  ref={startRef}
                  type="date"
                  value={v.startDate}
                  onChange={(e) => patch({ startDate: e.target.value })}
                  aria-invalid={!!issues.startAt}
                />
                <Input
                  type="time"
                  aria-label="開始時間"
                  value={v.startTime}
                  onChange={(e) => patch({ startTime: e.target.value })}
                />
              </div>
            </Field>
            <Field id="ev-end-date" label="結束＊" error={issues.endAt}>
              <div className="flex gap-2">
                <Input
                  id="ev-end-date"
                  type="date"
                  value={v.endDate}
                  onChange={(e) => patch({ endDate: e.target.value })}
                  aria-invalid={!!issues.endAt}
                />
                <Input
                  type="time"
                  aria-label="結束時間"
                  value={v.endTime}
                  onChange={(e) => patch({ endTime: e.target.value })}
                />
              </div>
            </Field>
          </div>

          {showTimeChangeWarning && (
            <div className={amber} data-testid="time-change-warning">
              <b>
                時間可以改，但系統不會通知已報名的
                {seatsTaken > 0 ? ` ${seatsTaken} 個人` : '人'}，請自行聯絡。
              </b>
              他們打開報名連結會看到新時間與「活動時間已更改」。
              <div className="mt-2">
                <CopyButton
                  value={occupyingPhones.join('\n')}
                  label="複製全部電話"
                  successMessage={`已複製 ${occupyingPhones.length} 支電話`}
                  disabled={occupyingPhones.length === 0}
                />
              </div>
            </div>
          )}

          <div>
            <div className={lab}>
              帶活動的教練＊{' '}
              {editable && (
                <small className="font-normal text-muted-foreground">
                  （可以複選，至少一位；勾選的人的時段在活動期間不開放預約）
                </small>
              )}
            </div>
            <div className="mt-1 flex flex-col gap-0.5">
              {hostOptions.map((m) => (
                <label
                  key={m.id}
                  className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted"
                >
                  <input
                    type="checkbox"
                    checked={v.hostMemberIds.includes(m.id)}
                    onChange={() => toggleHost(m.id)}
                    className="h-4 w-4 rounded border-border accent-primary"
                  />
                  <span className="flex-1">{m.label}</span>
                </label>
              ))}
            </div>
            {issues.hostMemberIds && <p className={errCls}>{issues.hostMemberIds}</p>}
          </div>

          <Field
            id="ev-location"
            label={
              <>地點 {editable && <small className="text-muted-foreground">（選填）</small>}</>
            }
            error={issues.location}
          >
            <Input
              id="ev-location"
              value={v.location}
              onChange={(e) => patch({ location: e.target.value })}
            />
          </Field>
          <Field
            id="ev-description"
            label={
              <>說明 {editable && <small className="text-muted-foreground">（選填）</small>}</>
            }
            error={issues.description}
          >
            <AutoTextarea
              id="ev-description"
              minRows={3}
              value={v.description}
              onChange={(text) => patch({ description: text })}
            />
          </Field>
          <Field
            id="ev-close-date"
            label={
              <>
                報名截止{' '}
                <small className="text-muted-foreground">
                  {editable ? '（選填，沒填就是活動開始時）' : '（沒填就是活動開始時）'}
                </small>
              </>
            }
            error={issues.signupCloseAt}
          >
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="ev-close-date"
                type="date"
                className="w-auto"
                value={v.signupCloseDate}
                onChange={(e) => patch({ signupCloseDate: e.target.value })}
              />
              <Input
                type="time"
                aria-label="報名截止時間"
                className="w-auto"
                value={v.signupCloseTime}
                onChange={(e) => patch({ signupCloseTime: e.target.value })}
              />
              {editable && (v.signupCloseDate || v.signupCloseTime) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => patch({ signupCloseDate: '', signupCloseTime: '' })}
                >
                  清除
                </Button>
              )}
            </div>
          </Field>
          <div className="mt-4 flex items-start justify-between gap-3">
            <div className="text-sm">
              有新報名時通知我
              <p className={hintCls}>
                每一筆新報名（含候補）都推播給你。額滿、有人填末 5 碼一定會通知。
              </p>
            </div>
            <Switch
              checked={v.notifyNewSignup}
              onCheckedChange={(x) => patch({ notifyNewSignup: x })}
              aria-label="有新報名時通知我"
              disabled={rules.readOnly}
            />
          </div>
        </section>

        {/* ② 名額與候補 */}
        <section className={sec}>
          <h2 className={h}>② 名額與候補</h2>
          <div className="grid grid-cols-2 gap-x-4">
            <Field id="ev-capacity" label="名額上限＊" error={issues.capacity}>
              <Input
                id="ev-capacity"
                type="number"
                inputMode="numeric"
                min={Math.max(EVENT_CAPACITY_MIN, seatsTaken)}
                max={EVENT_CAPACITY_MAX}
                value={v.capacity}
                onChange={(e) => patch({ capacity: e.target.value })}
                aria-invalid={!!issues.capacity}
              />
            </Field>
            <Field id="ev-max-per" label="每筆最多幾人＊" error={issues.maxPerSignup}>
              <Input
                id="ev-max-per"
                type="number"
                inputMode="numeric"
                min={MAX_PER_SIGNUP_MIN}
                value={v.maxPerSignup}
                onChange={(e) => patch({ maxPerSignup: e.target.value })}
                aria-invalid={!!issues.maxPerSignup}
              />
            </Field>
          </div>
          {editable && (
            <p className={hintCls}>
              一筆報名可以幫朋友一起報，上限由你自己填（最少 {MAX_PER_SIGNUP_MIN}
              、不能超過名額上限）。設成 1 時，表單就不會出現「人數」。
            </p>
          )}
          {editable && hasSignups && (
            <p className={gray}>名額上限不能改到比已佔名額（{seatsTaken}）還少。</p>
          )}
          <div className="mt-4 flex items-start justify-between gap-3">
            <div className="text-sm">
              額滿後接受候補
              <p className={hintCls}>
                額滿後還可以排隊；有人取消時，你打電話給候補的人再轉成正式報名。
              </p>
            </div>
            <Switch
              checked={v.waitlistEnabled}
              onCheckedChange={(x) => patch({ waitlistEnabled: x })}
              aria-label="額滿後接受候補"
              disabled={rules.readOnly}
            />
          </div>
        </section>

        {/* ③ 費用與付款 */}
        <section className={sec}>
          <h2 className={h}>③ 費用與付款</h2>
          <Field
            id="ev-fee"
            label={
              <>
                每人費用（元）＊
                {rules.feeLocked && <span className={lockPill}>已鎖住</span>}{' '}
                {!rules.feeLocked && <small className="text-muted-foreground">填 0 就是免費</small>}
              </>
            }
            error={issues.fee}
            hint={
              rules.feeLocked ? undefined : `0～${EVENT_FEE_MAX.toLocaleString('en-US')} 的整數`
            }
          >
            <Input
              id="ev-fee"
              type="number"
              inputMode="numeric"
              min={0}
              max={EVENT_FEE_MAX}
              value={v.fee}
              disabled={rules.feeLocked}
              onChange={(e) => patch({ fee: e.target.value })}
              aria-invalid={!!issues.fee}
            />
          </Field>

          {isPaid && (
            <>
              <div className={lab}>
                怎麼付款＊
                {rules.paymentMethodLocked && <span className={lockPill}>已鎖住</span>}
              </div>
              {rules.paymentMethodLocked ? (
                <div className={lockedBox} data-testid="payment-method-locked">
                  {PAYMENT_METHOD_LABEL[v.paymentMethod]}
                </div>
              ) : (
                <div role="radiogroup" aria-label="怎麼付款">
                  {PAID_METHOD_OPTIONS.map(([method, title, desc]) => (
                    <button
                      key={method}
                      type="button"
                      role="radio"
                      aria-checked={v.paymentMethod === method}
                      onClick={() => changeMethod(method)}
                      className={cn(
                        optRow,
                        'w-full text-left disabled:opacity-60',
                        v.paymentMethod === method ? 'border-foreground' : 'hover:bg-muted',
                      )}
                    >
                      <RadioDot on={v.paymentMethod === method} />
                      <span>
                        <b>{title}</b>
                        <span className="mt-0.5 block text-xs text-muted-foreground">{desc}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {isTransfer && (
                <>
                  <div className={lab}>名額保留時間</div>
                  <div
                    className="flex flex-wrap gap-1.5"
                    role="radiogroup"
                    aria-label="名額保留時間"
                  >
                    {HOLD_HOURS_OPTIONS.map((hrs) => (
                      <button
                        key={hrs}
                        type="button"
                        role="radio"
                        aria-checked={v.holdHours === hrs}
                        onClick={() => patch({ holdHours: hrs })}
                        className={cn(
                          'rounded-full border px-3 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50',
                          v.holdHours === hrs
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'enabled:hover:bg-muted',
                        )}
                      >
                        {hrs} 小時
                      </button>
                    ))}
                  </div>
                  {editable && (
                    <p className={hintCls}>超過時間還沒填末 5 碼，名額會自動讓給別人。</p>
                  )}
                  {issues.holdHours && <p className={errCls}>{issues.holdHours}</p>}

                  {paymentSummary ? (
                    <div className={gray}>
                      收款帳號：{paymentSummary.bankName}（{paymentSummary.bankCode}）・帳號末 4 碼{' '}
                      {paymentSummary.accountLast4}・戶名 {paymentSummary.accountName}
                      {isOwner && !rules.readOnly && (
                        <Link
                          href="/settings/payment"
                          target="_blank"
                          className="ml-2 underline underline-offset-2"
                        >
                          修改
                        </Link>
                      )}
                    </div>
                  ) : paymentWarning !== 'none' && editable ? (
                    <PaymentMissingNotice
                      kind={paymentWarning}
                      isOwner={isOwner}
                      newTab
                      className="mt-3"
                    />
                  ) : null}
                </>
              )}

              <div className={lab}>
                取消與退費說明{' '}
                <small className="text-muted-foreground">（顯示在活動頁與報名結果頁）</small>
              </div>
              {isTransfer && (
                <div className="rounded-lg border p-3 text-sm">
                  <label htmlFor="ev-no-refund" className="flex flex-wrap items-center gap-1.5">
                    1. 活動開始前
                    <Input
                      id="ev-no-refund"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={NO_REFUND_DAYS_MAX}
                      className="w-16"
                      value={v.noRefundDays}
                      disabled={rules.noRefundDaysLocked}
                      onChange={(e) => patch({ noRefundDays: e.target.value })}
                    />
                    天內取消，恕不退費。
                    {rules.noRefundDaysLocked && <span className={lockPill}>已鎖住</span>}
                  </label>
                  {startIso && noRefundDays !== null && noRefundDays <= NO_REFUND_DAYS_MAX && (
                    <p className={hintCls}>
                      報名者看到的：{refundRuleSentence(startIso, noRefundDays)}
                      {!rules.noRefundDaysLocked && '填 0 就是「報名完成後恕不退費」。'}
                    </p>
                  )}
                  {issues.noRefundDays && <p className={errCls}>{issues.noRefundDays}</p>}
                </div>
              )}
              <AutoTextarea
                aria-label="取消與退費說明的補充文字"
                className="mt-2"
                minRows={5}
                value={v.refundNote}
                onChange={(text) => patch({ refundNote: text })}
              />
              {editable && <p className={hintCls}>這一段可以自由改、刪。</p>}
              {issues.refundNote && <p className={errCls}>{issues.refundNote}</p>}
            </>
          )}

          {rules.lockReason && <p className={gray}>{rules.lockReason}</p>}
        </section>

        {/* ④ 報名表單 */}
        <section className={sec}>
          <h2 className={h}>
            ④ 報名表單 <small className="font-normal text-muted-foreground">報名的人要填什麼</small>
          </h2>
          <QuestionSection
            questions={questions}
            onChange={(next) => {
              setQuestions(next)
              setConflict({ kind: 'idle' })
            }}
            hasSignups={hasSignups}
            issues={issues}
            readOnly={rules.readOnly}
          />
        </section>
      </fieldset>

      {(conflict.kind === 'found' || conflict.kind === 'error') &&
        pendingIntent &&
        checkedTarget && (
          <BookingConflictsNotice
            state={conflict}
            hostNames={hostNamesOf(checkedTarget.hostMemberIds)}
            rangeText={
              checkedTarget.startAt && checkedTarget.endAt
                ? formatEventRangeShort(checkedTarget.startAt, checkedTarget.endAt)
                : ''
            }
            pending={busy}
            onChangeTime={() => {
              setConflict({ kind: 'idle' })
              startRef.current?.focus()
            }}
            onProceed={() =>
              void (pendingIntent === 'reopen' ? runStatus('open') : doSave(pendingIntent))
            }
            // 按鈕文字跟實際動作一致：開放報名、重新開放都是「照樣開放報名」；只存檔才是預設的「照樣儲存」
            proceedLabel={
              pendingIntent === 'reopen' || pendingIntent === 'open'
                ? '知道了，照樣開放報名'
                : undefined
            }
          />
        )}

      {formError && (
        <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {formError}
        </p>
      )}

      {!rules.readOnly && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {rules.statusActions.includes('delete') && (
            <ConfirmDialog
              trigger={
                <Button type="button" variant="destructive" disabled={busy}>
                  刪除草稿
                </Button>
              }
              title="刪除這份草稿？"
              description="刪除後就找不回來了。"
              confirmLabel="刪除"
              variant="destructive"
              onConfirm={runDelete}
            />
          )}
          {rules.statusActions.includes('close') && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void changeStatusWithCheck('closed')}
            >
              停止報名
            </Button>
          )}
          {rules.statusActions.includes('reopen') && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void changeStatusWithCheck('open')}
            >
              {conflict.kind === 'checking' && pendingIntent === 'reopen'
                ? '檢查中…'
                : '重新開放報名'}
            </Button>
          )}
          {rules.submitIntents.map((intent) => (
            <Button
              key={intent}
              type="button"
              size="lg"
              variant={intent === 'draft' ? 'outline' : 'default'}
              disabled={busy}
              onClick={() => void submit(intent)}
            >
              {conflict.kind === 'checking' && pendingIntent === intent
                ? '檢查中…'
                : INTENT_LABEL[intent]}
            </Button>
          ))}
        </div>
      )}
    </div>
  )
}
