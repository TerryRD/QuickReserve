'use client'

// 報名表單的題目編輯（示意圖 E2 第 ④ 段、E2a）。只吃 props；題目的狀態由上層表單持有。
// 有人報名後的限制由 questionRules 決定，這裡只照結果顯示。
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import {
  QUESTION_KINDS,
  QUESTION_KIND_LABEL,
  QUESTION_LIMIT,
  SCALE_MAX_MAX,
  SCALE_MAX_MIN,
  SCALE_MIN_VALUES,
  type QuestionKind,
} from '@/lib/events/event-terms'
import { cn } from '@/lib/utils'
import {
  QUESTION_KIND_HINT,
  allowsOther,
  changeQuestionKind,
  duplicateQuestion,
  isChoiceKind,
  moveItem,
  newEditableQuestion,
  optionsMaxFor,
  questionRules,
  questionSummary,
  type EditableQuestion,
  type FieldIssues,
} from './event-form-logic'
import { CheckSquare, RadioDot, optRow } from './option-marks'

export type QuestionSectionProps = {
  questions: EditableQuestion[]
  onChange: (next: EditableQuestion[]) => void
  hasSignups: boolean
  issues: FieldIssues
  readOnly: boolean
  /** 產生新的 id（題目、選項）；測試時可以換成固定的 */
  makeId?: () => string
}

const defaultMakeId = () => crypto.randomUUID()

const lab = 'mt-3 mb-1 block text-sm font-medium'
const hint = 'mt-1 text-xs text-muted-foreground'
const err = 'mt-1 text-xs text-destructive'
/** 下拉選單：停用時跟唯讀輸入框一樣的灰色 */
const selectCls =
  'h-8 rounded-lg border border-input bg-background px-2 text-sm disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50'
/** 鎖住的選項：跟唯讀輸入框一樣的灰底灰字 */
const lockedOption = 'bg-input/50 text-muted-foreground'
const lockPill = 'ml-1 rounded-full bg-slate-200 px-1.5 py-px text-[10px] text-slate-600'
const linkBtn =
  'text-xs text-primary underline-offset-2 hover:underline disabled:text-muted-foreground disabled:no-underline'

function issueFor(issues: FieldIssues, id: string, field: string): string | undefined {
  return issues[`questions.${id}.${field}`]
}

function hasIssue(issues: FieldIssues, id: string): boolean {
  return Object.keys(issues).some((k) => k.startsWith(`questions.${id}.`))
}

export default function QuestionSection({
  questions,
  onChange,
  hasSignups,
  issues,
  readOnly,
  makeId = defaultMakeId,
}: QuestionSectionProps) {
  const [picking, setPicking] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const atLimit = questions.length >= QUESTION_LIMIT

  function update(index: number, q: EditableQuestion) {
    onChange(questions.map((x, i) => (i === index ? q : x)))
  }

  function add(kind: QuestionKind) {
    const q = newEditableQuestion(kind, makeId)
    onChange([...questions, q])
    setOpenId(q.id)
    setPicking(false)
  }

  return (
    <div className="space-y-3">
      <div className="rounded-xl border bg-muted/40 p-3">
        <div className="flex items-center justify-between gap-2 text-sm font-medium">
          <span>姓名、手機、人數</span>
          <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] text-slate-600">
            固定欄位
          </span>
        </div>
        <p className={hint}>每場活動都會問，姓名與手機不能拿掉。</p>
      </div>

      {questions.map((q, index) => (
        <QuestionCard
          key={q.id}
          q={q}
          index={index}
          total={questions.length}
          hasSignups={hasSignups}
          issues={issues}
          readOnly={readOnly}
          open={openId === q.id || hasIssue(issues, q.id)}
          atLimit={atLimit}
          makeId={makeId}
          onToggle={() => setOpenId(openId === q.id ? null : q.id)}
          onChange={(next) => update(index, next)}
          onMove={(delta) => onChange(moveItem(questions, index, delta))}
          onDuplicate={() => {
            const copy = duplicateQuestion(q, makeId)
            const next = [...questions]
            next.splice(index + 1, 0, copy)
            onChange(next)
            setOpenId(copy.id)
          }}
          onDelete={() => onChange(questions.filter((x) => x.id !== q.id))}
        />
      ))}

      {issues.questions && <p className={err}>{issues.questions}</p>}

      {!readOnly && (
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={() => setPicking((v) => !v)}
            disabled={atLimit}
            aria-expanded={picking}
          >
            <Plus className="mr-1 size-4" />
            新增題目
          </Button>
          <p className={hint}>
            最多 {QUESTION_LIMIT} 題（停用的也算），有 {QUESTION_KINDS.length}{' '}
            種題型可選。只問辦活動真的需要的資料。
          </p>
          {picking && (
            <ul
              className="mt-2 divide-y rounded-xl border bg-popover"
              role="menu"
              aria-label="選題型"
            >
              {QUESTION_KINDS.map((kind) => (
                <li key={kind}>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => add(kind)}
                    className="flex w-full items-baseline gap-3 px-3 py-2.5 text-left text-sm hover:bg-muted"
                  >
                    <b className="w-16 shrink-0">{QUESTION_KIND_LABEL[kind]}</b>
                    <span className="text-xs text-muted-foreground">
                      {QUESTION_KIND_HINT[kind]}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

function QuestionCard({
  q,
  index,
  total,
  hasSignups,
  issues,
  readOnly,
  open,
  atLimit,
  makeId,
  onToggle,
  onChange,
  onMove,
  onDuplicate,
  onDelete,
}: {
  q: EditableQuestion
  index: number
  total: number
  hasSignups: boolean
  issues: FieldIssues
  readOnly: boolean
  open: boolean
  atLimit: boolean
  makeId: () => string
  onToggle: () => void
  onChange: (q: EditableQuestion) => void
  onMove: (delta: -1 | 1) => void
  onDuplicate: () => void
  onDelete: () => void
}) {
  const rules = questionRules(q, hasSignups)
  const inputId = `q-${q.id}`
  return (
    <div
      className={cn('rounded-xl border bg-card p-3', !q.is_active && 'opacity-70')}
      data-testid="question-card"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium break-words">
            {index + 1}.　{q.label.trim() || '（還沒填題目）'}
            {!q.is_active && (
              <span className="ml-2 inline-block rounded-full bg-slate-200 px-2 py-px text-[11px] whitespace-nowrap text-slate-600">
                已停用
              </span>
            )}
            {q.answerCount > 0 && (
              <span className="ml-2 inline-block rounded-full bg-slate-100 px-2 py-px text-[11px] whitespace-nowrap text-slate-600">
                已有 {q.answerCount} 筆回答
              </span>
            )}
          </div>
          <p className={hint}>{questionSummary(q)}</p>
        </div>
        <button
          type="button"
          className={cn(linkBtn, 'shrink-0 whitespace-nowrap')}
          onClick={onToggle}
          aria-expanded={open}
        >
          {open ? '收起' : readOnly ? '查看' : '編輯'}
        </button>
      </div>

      {open && (
        <fieldset disabled={readOnly} className="mt-2 border-t pt-2">
          <label className={lab} htmlFor={`${inputId}-label`}>
            題目＊
          </label>
          <Input
            id={`${inputId}-label`}
            value={q.label}
            onChange={(e) => onChange({ ...q, label: e.target.value })}
            aria-invalid={!!issueFor(issues, q.id, 'label')}
          />
          {issueFor(issues, q.id, 'label') && (
            <p className={err}>{issueFor(issues, q.id, 'label')}</p>
          )}

          <label className={lab} htmlFor={`${inputId}-help`}>
            說明文字 {!readOnly && <small className="text-muted-foreground">（選填）</small>}
          </label>
          <Input
            id={`${inputId}-help`}
            value={q.help_text}
            onChange={(e) => onChange({ ...q, help_text: e.target.value })}
          />
          {issueFor(issues, q.id, 'help_text') && (
            <p className={err}>{issueFor(issues, q.id, 'help_text')}</p>
          )}

          <div className="mt-3 flex flex-wrap items-end gap-4">
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor={`${inputId}-kind`}>
                題型{rules.kindLocked && <span className={lockPill}>已鎖住</span>}
              </label>
              <select
                id={`${inputId}-kind`}
                className={selectCls}
                value={q.kind}
                disabled={rules.kindLocked}
                onChange={(e) =>
                  onChange(changeQuestionKind(q, e.target.value as QuestionKind, makeId))
                }
              >
                {QUESTION_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {QUESTION_KIND_LABEL[k]}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2 pb-1 text-sm">
              <span>必填</span>
              <Switch
                checked={q.is_required}
                onCheckedChange={(v) => onChange({ ...q, is_required: v })}
                aria-label="必填"
                disabled={readOnly}
              />
            </div>
          </div>

          {isChoiceKind(q.kind) && (
            <OptionsEditor
              q={q}
              readOnly={readOnly}
              rules={rules}
              issues={issues}
              makeId={makeId}
              onChange={onChange}
            />
          )}

          {q.kind === 'scale' && <ScaleEditor q={q} issues={issues} onChange={onChange} />}

          <div className="mt-3">
            <div className="mb-1 text-xs text-muted-foreground">報名者看到的樣子</div>
            <QuestionPreview q={q} />
          </div>

          {!readOnly && (
            <div className="mt-3 flex flex-wrap gap-3 border-t pt-2">
              <button
                type="button"
                className={linkBtn}
                onClick={() => onMove(-1)}
                disabled={index === 0}
              >
                上移
              </button>
              <button
                type="button"
                className={linkBtn}
                onClick={() => onMove(1)}
                disabled={index === total - 1}
              >
                下移
              </button>
              <button type="button" className={linkBtn} onClick={onDuplicate} disabled={atLimit}>
                複製這一題
              </button>
              {!q.is_active ? (
                <button
                  type="button"
                  className={linkBtn}
                  onClick={() => onChange({ ...q, is_active: true })}
                >
                  重新啟用
                </button>
              ) : rules.canDelete ? (
                <button
                  type="button"
                  className={linkBtn}
                  onClick={() => onChange({ ...q, is_active: false })}
                >
                  停用
                </button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onChange({ ...q, is_active: false })}
                >
                  停用這一題
                </Button>
              )}
              {rules.canDelete && (
                <button
                  type="button"
                  className={cn(linkBtn, 'text-destructive')}
                  onClick={onDelete}
                >
                  刪除
                </button>
              )}
            </div>
          )}
          {rules.lockReason && !readOnly && (
            <p className="mt-2 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
              {rules.lockReason}
            </p>
          )}
        </fieldset>
      )}
    </div>
  )
}

/** 編輯選項時前面的記號：單選圓圈、多選方塊、下拉選單是序號（照示意圖 E2a） */
function OptionMark({ kind, index }: { kind: EditableQuestion['kind']; index: number }) {
  if (kind === 'single') return <RadioDot />
  if (kind === 'multi') return <CheckSquare />
  return (
    <span aria-hidden className="w-5 shrink-0 text-xs text-muted-foreground">
      {index + 1}.
    </span>
  )
}

function OptionsEditor({
  q,
  readOnly,
  rules,
  issues,
  makeId,
  onChange,
}: {
  q: EditableQuestion
  readOnly: boolean
  rules: ReturnType<typeof questionRules>
  issues: FieldIssues
  makeId: () => string
  onChange: (q: EditableQuestion) => void
}) {
  const max = optionsMaxFor(q.kind)
  const setOptions = (options: EditableQuestion['options']) => onChange({ ...q, options })
  return (
    <div>
      <div className={lab}>選項</div>
      <ul className="flex flex-col gap-1.5">
        {q.options.map((o, i) => {
          const locked = readOnly || rules.optionLocked(o)
          return (
            <li
              key={o.key}
              data-locked={locked ? 'true' : undefined}
              className={cn(optRow, 'mb-0 gap-1.5 py-1', locked && lockedOption)}
            >
              <OptionMark kind={q.kind} index={i} />
              <input
                value={o.text}
                aria-label={`選項 ${i + 1}`}
                placeholder={`選項 ${i + 1}`}
                readOnly={locked}
                className={cn(
                  'h-7 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground',
                  locked && 'text-muted-foreground',
                )}
                onChange={(e) =>
                  setOptions(
                    q.options.map((x) => (x.key === o.key ? { ...x, text: e.target.value } : x)),
                  )
                }
              />
              {!readOnly && (
                <>
                  <button
                    type="button"
                    className={linkBtn}
                    aria-label={`選項 ${i + 1} 上移`}
                    disabled={i === 0}
                    onClick={() => setOptions(moveItem(q.options, i, -1))}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className={linkBtn}
                    aria-label={`選項 ${i + 1} 下移`}
                    disabled={i === q.options.length - 1}
                    onClick={() => setOptions(moveItem(q.options, i, 1))}
                  >
                    ↓
                  </button>
                </>
              )}
              {!locked && (
                <button
                  type="button"
                  className={linkBtn}
                  aria-label={`刪除選項 ${i + 1}`}
                  onClick={() => setOptions(q.options.filter((x) => x.key !== o.key))}
                >
                  ✕
                </button>
              )}
            </li>
          )
        })}
        {q.allow_other && (
          <li className={cn(optRow, 'mb-0 text-muted-foreground', readOnly && lockedOption)}>
            <OptionMark kind={q.kind} index={q.options.length} />
            <span className="flex-1">其他：（報名者自己填）</span>
            {!readOnly && (
              <button
                type="button"
                className={linkBtn}
                aria-label="拿掉「其他」"
                onClick={() => onChange({ ...q, allow_other: false })}
              >
                ✕
              </button>
            )}
          </li>
        )}
      </ul>
      {issueFor(issues, q.id, 'options') && (
        <p className={err}>{issueFor(issues, q.id, 'options')}</p>
      )}
      {!readOnly && (
        <div className="mt-2 flex flex-wrap gap-4">
          <button
            type="button"
            className={linkBtn}
            disabled={q.options.length >= max}
            onClick={() => setOptions([...q.options, { key: makeId(), text: '', original: false }])}
          >
            ＋ 新增選項
          </button>
          {allowsOther(q.kind) && (
            <button
              type="button"
              className={linkBtn}
              disabled={q.allow_other}
              onClick={() => onChange({ ...q, allow_other: true })}
            >
              {q.allow_other ? '加上「其他」（已加）' : '加上「其他」'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function ScaleEditor({
  q,
  issues,
  onChange,
}: {
  q: EditableQuestion
  issues: FieldIssues
  onChange: (q: EditableQuestion) => void
}) {
  const maxChoices: number[] = []
  for (let n = SCALE_MAX_MIN; n <= SCALE_MAX_MAX; n += 1) maxChoices.push(n)
  return (
    <div className="mt-3 grid grid-cols-2 gap-3">
      <label className="text-sm">
        最小
        <select
          className={cn(selectCls, 'mt-1 block w-full')}
          value={q.scaleMin}
          onChange={(e) => onChange({ ...q, scaleMin: Number(e.target.value) === 0 ? 0 : 1 })}
        >
          {SCALE_MIN_VALUES.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        最大
        <select
          className={cn(selectCls, 'mt-1 block w-full')}
          value={q.scaleMax}
          onChange={(e) => onChange({ ...q, scaleMax: Number(e.target.value) })}
        >
          {maxChoices.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        最小那一端的文字（選填）
        <Input
          className="mt-1"
          value={q.minLabel}
          onChange={(e) => onChange({ ...q, minLabel: e.target.value })}
        />
      </label>
      <label className="text-sm">
        最大那一端的文字（選填）
        <Input
          className="mt-1"
          value={q.maxLabel}
          onChange={(e) => onChange({ ...q, maxLabel: e.target.value })}
        />
      </label>
      {issueFor(issues, q.id, 'settings') && (
        <p className={cn(err, 'col-span-2')}>{issueFor(issues, q.id, 'settings')}</p>
      )}
    </div>
  )
}

/** 報名者看到的樣子（只是預覽，不能填） */
export function QuestionPreview({ q }: { q: EditableQuestion }) {
  const title = (
    <div className="mb-1 text-sm font-medium">
      {q.label.trim() || '題目'}
      {q.is_required && '＊'}
      {q.help_text && <small className="ml-1 text-muted-foreground">（{q.help_text}）</small>}
    </div>
  )
  const box = 'rounded-lg border bg-background px-3 py-1.5 text-sm text-muted-foreground'
  const options = q.options.map((o) => o.text || '（選項）')
  let body: React.ReactNode
  switch (q.kind) {
    case 'short_text':
      body = <div className={box}>您的回答</div>
      break
    case 'paragraph':
      body = <div className={cn(box, 'min-h-14')}>您的回答</div>
      break
    case 'single':
      body = (
        <div>
          {[...options, ...(q.allow_other ? ['其他：＿＿＿'] : [])].map((t, i) => (
            <div key={i} className={cn(optRow, 'text-muted-foreground')}>
              <RadioDot />
              {t}
            </div>
          ))}
        </div>
      )
      break
    case 'multi':
      body = (
        <div className="space-y-1">
          {[...options, ...(q.allow_other ? ['其他：＿＿＿'] : [])].map((t, i) => (
            <label key={i} className="flex items-center gap-2 text-sm">
              <input type="checkbox" disabled className="size-4 accent-primary" />
              {t}
            </label>
          ))}
        </div>
      )
      break
    case 'dropdown':
      body = <div className={box}>{options[0] ?? '請選擇'}　▾</div>
      break
    case 'scale': {
      const nums: number[] = []
      for (let n = q.scaleMin; n <= q.scaleMax; n += 1) nums.push(n)
      body = (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {q.minLabel && <span>{q.minLabel}</span>}
          {nums.map((n) => (
            <span key={n} className="grid size-7 place-items-center rounded-full border text-sm">
              {n}
            </span>
          ))}
          {q.maxLabel && <span>{q.maxLabel}</span>}
        </div>
      )
      break
    }
    case 'date':
      body = <div className={box}>年 / 月 / 日　▾</div>
      break
    case 'time':
      body = <div className={box}>-- : --　▾</div>
      break
    case 'number':
      body = <div className={box}>填數字</div>
      break
  }
  return (
    <div className="rounded-lg bg-muted/50 p-3" aria-hidden>
      {title}
      {body}
    </div>
  )
}
