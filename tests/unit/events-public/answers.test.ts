// 報名表單：填寫狀態 → 回答，以及送出前的逐題檢查（錯誤標在該題下方）。
import { describe, expect, it } from 'vitest'
import {
  OTHER_EMPTY_MESSAGE,
  answerErrors,
  buildAnswers,
  emptyDraft,
} from '@/app/[tenantSlug]/events/_lib/answers'
import type { FormQuestion } from '@/app/[tenantSlug]/events/_lib/public-props'
import { CreateSignupSchema } from '@/app/[tenantSlug]/events/_lib/schemas'

function q(id: string, kind: FormQuestion['kind'], over: Partial<FormQuestion> = {}): FormQuestion {
  return {
    id,
    label: id,
    help_text: '',
    kind,
    is_required: false,
    options: [],
    allow_other: false,
    settings: {},
    ...over,
  }
}

const QS: FormQuestion[] = [
  q('short', 'short_text', { is_required: true }),
  q('single', 'single', { options: ['葷', '素'], allow_other: true, is_required: true }),
  q('multi', 'multi', { options: ['發球', '正手', '反手'], allow_other: true }),
  q('drop', 'dropdown', { options: ['IG', 'FB'] }),
  q('scale', 'scale', { settings: { min: 1, max: 5 }, is_required: true }),
  q('num', 'number'),
  q('date', 'date'),
  q('time', 'time'),
  q('para', 'paragraph'),
]

describe('buildAnswers', () => {
  it('組出資料庫要的形狀：其他寫成「其他：…」、多選依選項順序、數字轉成數字、沒填的不放', () => {
    const d = emptyDraft()
    d.text = { short: '小安', drop: 'IG', num: '12', date: '2026-02-28', time: '09:30', para: ' ' }
    d.otherOn = { single: true, multi: true }
    d.otherText = { single: '蛋奶素', multi: '步法' }
    d.multi = { multi: ['反手', '發球'] }
    d.scale = { scale: 2 }
    expect(buildAnswers(QS, d)).toEqual({
      short: '小安',
      single: '其他：蛋奶素',
      multi: ['發球', '反手', '其他：步法'],
      drop: 'IG',
      scale: 2,
      num: 12,
      date: '2026-02-28',
      time: '09:30',
    })
  })
})

describe('answerErrors', () => {
  it('必填沒填、格式不對、選了其他沒填字 → 標在該題', () => {
    const d = emptyDraft()
    d.text = { num: '-1', date: '2026-02-30', time: '25:00' }
    d.otherOn = { multi: true }
    const errors = answerErrors(QS, buildAnswers(QS, d), d)
    expect(errors.short).toBe('這一題必填')
    expect(errors.single).toBe('這一題必填')
    expect(errors.scale).toBe('這一題必填')
    expect(errors.num).toBe('這一題的回答格式不對')
    expect(errors.date).toBe('這一題的回答格式不對')
    expect(errors.time).toBe('這一題的回答格式不對')
    expect(errors.multi).toBe(OTHER_EMPTY_MESSAGE)
    expect(errors.drop).toBeUndefined()
  })

  it('數字題 99999 可以、100000 不行；簡答 100 字可以、101 字不行', () => {
    const d = emptyDraft()
    d.otherOn = {}
    d.scale = { scale: 1 }
    d.text = { short: '字'.repeat(100), single: '葷', num: '99999' }
    expect(answerErrors(QS, buildAnswers(QS, d), d)).toEqual({})
    d.text = { short: '字'.repeat(101), single: '葷', num: '100000' }
    const e = answerErrors(QS, buildAnswers(QS, d), d)
    expect(Object.keys(e).sort()).toEqual(['num', 'short'])
  })
})

describe('送出報名的輸入檢查', () => {
  const base = {
    tenantSlug: 'demo-wang-coach',
    code: 'abc123',
    eventId: '11111111-2222-4333-8444-555555555555',
    name: ' 張小安 ',
    phone: '0912 345-678',
    headcount: 1,
    answers: {},
    allowWaitlist: false,
  }
  it('電話去掉空白與連字號、姓名去頭尾空白', () => {
    const r = CreateSignupSchema.parse(base)
    expect(r.phone).toBe('0912345678')
    expect(r.name).toBe('張小安')
  })
  it('姓名 30 字可以、31 字不行；電話不是 09 開頭 10 碼不行', () => {
    expect(CreateSignupSchema.safeParse({ ...base, name: '字'.repeat(30) }).success).toBe(true)
    expect(CreateSignupSchema.safeParse({ ...base, name: '字'.repeat(31) }).success).toBe(false)
    expect(CreateSignupSchema.safeParse({ ...base, phone: '0812345678' }).success).toBe(false)
    expect(CreateSignupSchema.safeParse({ ...base, phone: '091234567' }).success).toBe(false)
  })
})
