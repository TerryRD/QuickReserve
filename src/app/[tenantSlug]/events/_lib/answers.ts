// 報名表單：畫面上的填寫狀態 → 送給資料庫的回答，以及送出前的逐題檢查。
// 檢查用共用的 buildAnswersSchema（與資料庫 event_signup_create 的逐題檢查一致），錯誤標在該題下方。
// 這個檔瀏覽器端元件也可以 import。
import { buildAnswersSchema, otherAnswer, type AnswerQuestion } from '@/lib/events/questions'
import type { FormQuestion } from './public-props'

/** 畫面上的填寫狀態，鍵都是題目 id */
export type AnswerDraft = {
  /** 簡答、段落、下拉、日期、時間、數字（原始文字）、單選（選了哪個選項） */
  text: Record<string, string>
  /** 多選勾了哪些選項 */
  multi: Record<string, string[]>
  /** 單選：選了「其他」；多選：勾了「其他」 */
  otherOn: Record<string, boolean>
  /** 「其他」後面填的文字 */
  otherText: Record<string, string>
  /** 線性刻度選的數字 */
  scale: Record<string, number>
}

export function emptyDraft(): AnswerDraft {
  return { text: {}, multi: {}, otherOn: {}, otherText: {}, scale: {} }
}

export const OTHER_EMPTY_MESSAGE = '選了「其他」請填寫內容'

/** 組出送給資料庫的回答；沒填的題目不放進去 */
export function buildAnswers(
  questions: readonly FormQuestion[],
  d: AnswerDraft,
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const q of questions) {
    switch (q.kind) {
      case 'single': {
        if (d.otherOn[q.id]) out[q.id] = otherAnswer(d.otherText[q.id] ?? '')
        else if (d.text[q.id]) out[q.id] = d.text[q.id]
        break
      }
      case 'multi': {
        // 依選項原本的順序排
        const picked = q.options.filter((o) => (d.multi[q.id] ?? []).includes(o))
        if (d.otherOn[q.id]) picked.push(otherAnswer(d.otherText[q.id] ?? ''))
        if (picked.length > 0) out[q.id] = picked
        break
      }
      case 'scale': {
        if (d.scale[q.id] !== undefined) out[q.id] = d.scale[q.id]
        break
      }
      case 'number': {
        const raw = (d.text[q.id] ?? '').trim()
        // 不是整數的照原樣送字串，讓檢查標出「格式不對」
        if (raw !== '') out[q.id] = /^[0-9]+$/.test(raw) ? Number(raw) : raw
        break
      }
      default: {
        const v = d.text[q.id] ?? ''
        if (v.trim() !== '') out[q.id] = v
      }
    }
  }
  return out
}

/** 送出前的逐題檢查；回傳「題目 id → 錯誤訊息」，沒有錯回空物件 */
export function answerErrors(
  questions: readonly FormQuestion[],
  answers: Record<string, unknown>,
  d: AnswerDraft,
): Record<string, string> {
  const errors: Record<string, string> = {}
  const parsed = buildAnswersSchema(questions as readonly AnswerQuestion[]).safeParse(answers)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const id = issue.path[0]
      if (typeof id === 'string' && !errors[id]) errors[id] = issue.message
    }
  }
  // 選了「其他」卻沒填字：給比較清楚的說法
  for (const q of questions) {
    if (d.otherOn[q.id] && (d.otherText[q.id] ?? '').trim() === '') {
      errors[q.id] = OTHER_EMPTY_MESSAGE
    }
  }
  return errors
}
