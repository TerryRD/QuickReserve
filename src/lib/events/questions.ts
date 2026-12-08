// src/lib/events/questions.ts
// 報名表單的題目與回答（規格 §5.2、§6 第 4 步）。
// - QuestionInputSchema：教練編輯題目用，與 event_questions 的 check 一致。
// - buildAnswersSchema：報名者送出前的檢查，逐條對齊資料庫 event_signup_create 的逐題檢查。
//   伺服器端仍以資料庫函式為準；這裡是讓畫面在送出前就能指出哪一題不對。
// 字數一律照資料庫的 char_length 算（一個中文字、一個表情符號都算 1 個字）。
// 這個檔瀏覽器端元件也可以 import。
import { z } from 'zod'
import {
  CHOICE_OPTIONS_MAX,
  CHOICE_OPTIONS_MIN,
  DROPDOWN_OPTIONS_MAX,
  DROPDOWN_OPTIONS_MIN,
  NUMBER_ANSWER_MAX,
  OPTION_TEXT_MAX,
  OTHER_TEXT_MAX,
  PARAGRAPH_MAX,
  QUESTION_HELP_MAX,
  QUESTION_KINDS,
  QUESTION_LABEL_MAX,
  SCALE_LABEL_MAX,
  SCALE_MAX_MAX,
  SCALE_MAX_MIN,
  SHORT_TEXT_MAX,
  type QuestionKind,
} from './event-terms'

export { QUESTION_KINDS, type QuestionKind }

/** 「其他」回答的開頭：資料庫存成「其他：〈報名者填的文字〉」 */
export const OTHER_PREFIX = '其他：'

const MSG_REQUIRED = '這一題必填'
const MSG_INVALID = '這一題的回答格式不對'

/** 與資料庫 char_length 相同的字數（以字元算，不是以 UTF-16 單位算） */
export function charLength(s: string): number {
  return [...s].length
}

/** 與資料庫 btrim(text) 相同：只去頭尾的半形空白 */
function pgBtrim(s: string): string {
  return s.replace(/^ +| +$/g, '')
}

function isChoiceKind(kind: QuestionKind): boolean {
  return kind === 'single' || kind === 'multi' || kind === 'dropdown'
}

// ---------- 教練編輯題目 ----------

const ScaleSettingsSchema = z.object({
  min: z.union([z.literal(0), z.literal(1)], { error: '最小值只能是 0 或 1' }),
  max: z
    .number({ error: `最大值請填 ${SCALE_MAX_MIN}～${SCALE_MAX_MAX}` })
    .int(`最大值請填 ${SCALE_MAX_MIN}～${SCALE_MAX_MAX}`)
    .min(SCALE_MAX_MIN, `最大值請填 ${SCALE_MAX_MIN}～${SCALE_MAX_MAX}`)
    .max(SCALE_MAX_MAX, `最大值請填 ${SCALE_MAX_MIN}～${SCALE_MAX_MAX}`),
  min_label: z.string().optional(),
  max_label: z.string().optional(),
})

export type ScaleSettings = z.infer<typeof ScaleSettingsSchema>

/**
 * 一題的設定（欄位名稱與 event_questions 相同，可以直接寫表）。
 * 九種題型各自的限制：
 * - 單選、多選：2～20 個選項，可以開「其他」
 * - 下拉選單：2～50 個選項，不可開「其他」
 * - 其他題型：沒有選項、不可開「其他」
 * - 線性刻度：settings.min 是 0 或 1，settings.max 是 2～10
 * 選項：去頭尾空白後 1～50 字、同一題內不可重複、不可用「其他：」開頭（會和「其他」的回答分不出來）。
 */
export const QuestionInputSchema = z
  .object({
    label: z
      .string()
      .refine((s) => pgBtrim(s).length > 0, '請填題目')
      .refine(
        (s) => charLength(pgBtrim(s)) <= QUESTION_LABEL_MAX,
        `題目請在 ${QUESTION_LABEL_MAX} 字以內`,
      ),
    help_text: z
      .string()
      .refine((s) => charLength(s) <= QUESTION_HELP_MAX, `說明請在 ${QUESTION_HELP_MAX} 字以內`)
      .default(''),
    kind: z.enum(QUESTION_KINDS, { error: '請選擇題型' }),
    is_required: z.boolean().default(false),
    // 選項存去頭尾空白後的文字
    options: z.array(z.string().transform((s) => s.trim())).default([]),
    allow_other: z.boolean().default(false),
    settings: z.record(z.string(), z.unknown()).default({}),
    is_active: z.boolean().default(true),
  })
  .superRefine((q, ctx) => {
    const n = q.options.length
    if (q.kind === 'single' || q.kind === 'multi') {
      if (n < CHOICE_OPTIONS_MIN || n > CHOICE_OPTIONS_MAX) {
        ctx.addIssue({
          code: 'custom',
          path: ['options'],
          message: `選項請設 ${CHOICE_OPTIONS_MIN}～${CHOICE_OPTIONS_MAX} 個`,
        })
      }
    } else if (q.kind === 'dropdown') {
      if (n < DROPDOWN_OPTIONS_MIN || n > DROPDOWN_OPTIONS_MAX) {
        ctx.addIssue({
          code: 'custom',
          path: ['options'],
          message: `選項請設 ${DROPDOWN_OPTIONS_MIN}～${DROPDOWN_OPTIONS_MAX} 個`,
        })
      }
    } else if (n > 0) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: '這種題型沒有選項' })
    }

    if (isChoiceKind(q.kind)) {
      const seen = new Set<string>()
      q.options.forEach((opt, i) => {
        const len = charLength(opt)
        if (len < 1 || len > OPTION_TEXT_MAX) {
          ctx.addIssue({
            code: 'custom',
            path: ['options', i],
            message: `每個選項請填 1～${OPTION_TEXT_MAX} 字`,
          })
        }
        if (opt.startsWith(OTHER_PREFIX)) {
          ctx.addIssue({
            code: 'custom',
            path: ['options', i],
            message: `選項不能用「${OTHER_PREFIX}」開頭，要讓報名者自己填請打開「其他」`,
          })
        }
        if (seen.has(opt)) {
          ctx.addIssue({ code: 'custom', path: ['options', i], message: '選項不能重複' })
        }
        seen.add(opt)
      })
    }

    if (q.allow_other && q.kind !== 'single' && q.kind !== 'multi') {
      ctx.addIssue({
        code: 'custom',
        path: ['allow_other'],
        message: '只有單選、多選可以加「其他」',
      })
    }

    if (q.kind === 'scale') {
      const parsed = ScaleSettingsSchema.safeParse(q.settings)
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          ctx.addIssue({
            code: 'custom',
            path: ['settings', ...issue.path.map((p) => (typeof p === 'symbol' ? String(p) : p))],
            message: issue.message,
          })
        }
      } else {
        for (const key of ['min_label', 'max_label'] as const) {
          const label = parsed.data[key]
          if (label !== undefined && charLength(label) > SCALE_LABEL_MAX) {
            ctx.addIssue({
              code: 'custom',
              path: ['settings', key],
              message: `兩端文字請在 ${SCALE_LABEL_MAX} 字以內`,
            })
          }
        }
      }
    }
  })

/** 實作計畫「共用介面」用的名稱，與 QuestionInputSchema 是同一個 */
export const QuestionSchema = QuestionInputSchema

export type QuestionInput = z.input<typeof QuestionInputSchema>
export type QuestionValue = z.output<typeof QuestionInputSchema>

// ---------- 報名者的回答 ----------

/** buildAnswersSchema、formatAnswer 需要的題目欄位（資料庫 event_questions 的一列即可） */
export type AnswerQuestion = {
  id: string
  kind: string
  is_required: boolean
  options: unknown
  allow_other: boolean
  settings: unknown
  is_active?: boolean
}

/** 組出「其他：〈文字〉」 */
export function otherAnswer(text: string): string {
  return `${OTHER_PREFIX}${text.trim()}`
}

/** 拆出「其他：〈文字〉」的文字；不是「其他」的回答回 null */
export function parseOtherAnswer(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith(OTHER_PREFIX)) return null
  return value.slice(OTHER_PREFIX.length)
}

function optionList(options: unknown): string[] {
  return Array.isArray(options) ? options.filter((o): o is string => typeof o === 'string') : []
}

/** 與 event_signup_create 相同：「其他：」後面去頭尾空白後 1～100 字 */
function isValidOther(text: string, allowOther: boolean): boolean {
  if (!allowOther || !text.startsWith(OTHER_PREFIX)) return false
  const len = charLength(pgBtrim(text.slice(OTHER_PREFIX.length)))
  return len >= 1 && len <= OTHER_TEXT_MAX
}

/** 與 event_signup_create 相同的「沒有回答」判斷 */
function isEmptyAnswer(value: unknown): boolean {
  if (value === undefined || value === null) return true
  if (typeof value === 'string') return pgBtrim(value) === ''
  if (Array.isArray(value)) return value.length === 0
  return false
}

/** YYYY-MM-DD 而且是真的存在的日期（擋 2026-02-30） */
function isValidDate(text: string): boolean {
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(text)
  if (!m) return false
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (y < 1 || mo < 1 || mo > 12 || d < 1) return false
  const date = new Date(0)
  date.setUTCFullYear(y, mo, 0) // 這個月的最後一天
  return d <= date.getUTCDate()
}

function scaleBound(settings: unknown, key: 'min' | 'max'): number | null {
  if (!settings || typeof settings !== 'object') return null
  const raw = (settings as Record<string, unknown>)[key]
  const n = typeof raw === 'string' ? Number(raw) : raw
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

/** 有回答時，格式對不對（逐條對齊 event_signup_create 第 6 步） */
function isValidAnswer(q: AnswerQuestion, value: unknown): boolean {
  const options = optionList(q.options)
  switch (q.kind as QuestionKind) {
    case 'short_text':
      return typeof value === 'string' && charLength(value) <= SHORT_TEXT_MAX
    case 'paragraph':
      return typeof value === 'string' && charLength(value) <= PARAGRAPH_MAX
    case 'single':
    case 'dropdown':
      return (
        typeof value === 'string' && (options.includes(value) || isValidOther(value, q.allow_other))
      )
    case 'multi': {
      if (!Array.isArray(value)) return false
      let others = 0
      for (const item of value) {
        if (typeof item !== 'string') return false
        if (options.includes(item)) continue
        if (!isValidOther(item, q.allow_other)) return false
        others += 1
      }
      return others <= 1
    }
    case 'scale': {
      const min = scaleBound(q.settings, 'min')
      const max = scaleBound(q.settings, 'max')
      return (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        min !== null &&
        max !== null &&
        value >= min &&
        value <= max
      )
    }
    case 'number':
      return (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 0 &&
        value <= NUMBER_ANSWER_MAX
      )
    case 'date':
      return typeof value === 'string' && isValidDate(value)
    case 'time':
      return typeof value === 'string' && /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value)
    default:
      // 資料庫對不認得的題型不檢查；畫面端照做
      return true
  }
}

/**
 * 依啟用中的題目產生回答的檢查（鍵是題目 id）。
 * 停用的題目不檢查、不出現在結果裡；不認得的鍵會被拿掉。
 * 錯誤訊息掛在該題 id 底下：「這一題必填」或「這一題的回答格式不對」。
 */
export function buildAnswersSchema(questions: readonly AnswerQuestion[]) {
  const active = questions.filter((q) => q.is_active !== false)
  return z
    .record(z.string(), z.unknown())
    .superRefine((answers, ctx) => {
      for (const q of active) {
        const value = answers[q.id]
        if (isEmptyAnswer(value)) {
          if (q.is_required) ctx.addIssue({ code: 'custom', path: [q.id], message: MSG_REQUIRED })
          continue
        }
        if (!isValidAnswer(q, value)) {
          ctx.addIssue({ code: 'custom', path: [q.id], message: MSG_INVALID })
        }
      }
    })
    .transform((answers) => {
      const out: Record<string, unknown> = {}
      for (const q of active) {
        if (Object.prototype.hasOwnProperty.call(answers, q.id)) out[q.id] = answers[q.id]
      }
      return out
    })
}

/** 名單與匯出顯示用的回答文字：多選用「、」連接；沒回答回空字串 */
// 目前九種題型的顯示方式都一樣；保留題目參數，之後要依題型調整顯示時不用改呼叫端
export function formatAnswer(_question: Pick<AnswerQuestion, 'kind'>, value: unknown): string {
  if (isEmptyAnswer(value)) return ''
  if (Array.isArray(value)) {
    return value
      .filter((v) => v !== null && v !== undefined && String(v) !== '')
      .map(String)
      .join('、')
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  // 不該出現的形狀（資料被改壞）：照原樣轉成文字，不讓名單整頁壞掉
  return JSON.stringify(value)
}
