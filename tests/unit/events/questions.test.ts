import { describe, expect, it } from 'vitest'
import {
  QuestionInputSchema,
  buildAnswersSchema,
  formatAnswer,
  otherAnswer,
  parseOtherAnswer,
  type AnswerQuestion,
} from '@/lib/events/questions'

// ---------- 教練編輯題目 ----------

describe('QuestionInputSchema', () => {
  const ok = (input: unknown) => QuestionInputSchema.safeParse(input).success

  it('簡答：最基本的一題，預設值補齊', () => {
    const r = QuestionInputSchema.parse({ label: '有沒有過敏？', kind: 'short_text' })
    expect(r).toMatchObject({
      label: '有沒有過敏？',
      help_text: '',
      is_required: false,
      options: [],
      allow_other: false,
      is_active: true,
    })
  })

  it('題目文字：空白、超過 100 字不行；剛好 100 字可以', () => {
    expect(ok({ label: '   ', kind: 'short_text' })).toBe(false)
    expect(ok({ label: '字'.repeat(100), kind: 'short_text' })).toBe(true)
    expect(ok({ label: '字'.repeat(101), kind: 'short_text' })).toBe(false)
  })

  it('說明：最多 200 字', () => {
    expect(ok({ label: 'Q', kind: 'paragraph', help_text: '字'.repeat(200) })).toBe(true)
    expect(ok({ label: 'Q', kind: 'paragraph', help_text: '字'.repeat(201) })).toBe(false)
  })

  it('不認得的題型不行', () => {
    expect(ok({ label: 'Q', kind: 'file_upload' })).toBe(false)
  })

  it.each(['single', 'multi'])('%s：2～20 個選項', (kind) => {
    const opts = (n: number) => Array.from({ length: n }, (_, i) => `選項${i + 1}`)
    expect(ok({ label: 'Q', kind, options: opts(1) })).toBe(false)
    expect(ok({ label: 'Q', kind, options: opts(2) })).toBe(true)
    expect(ok({ label: 'Q', kind, options: opts(20) })).toBe(true)
    expect(ok({ label: 'Q', kind, options: opts(21) })).toBe(false)
    expect(ok({ label: 'Q', kind, options: opts(2), allow_other: true })).toBe(true)
  })

  it('下拉選單：2～50 個選項，不可開「其他」', () => {
    const opts = (n: number) => Array.from({ length: n }, (_, i) => `選項${i + 1}`)
    expect(ok({ label: 'Q', kind: 'dropdown', options: opts(50) })).toBe(true)
    expect(ok({ label: 'Q', kind: 'dropdown', options: opts(51) })).toBe(false)
    expect(ok({ label: 'Q', kind: 'dropdown', options: opts(2), allow_other: true })).toBe(false)
  })

  it.each(['short_text', 'paragraph', 'scale', 'date', 'time', 'number'])(
    '%s：不可有選項、不可開「其他」',
    (kind) => {
      const settings = kind === 'scale' ? { min: 1, max: 5 } : {}
      expect(ok({ label: 'Q', kind, settings })).toBe(true)
      expect(ok({ label: 'Q', kind, settings, options: ['a', 'b'] })).toBe(false)
      expect(ok({ label: 'Q', kind, settings, allow_other: true })).toBe(false)
    },
  )

  it('選項：同一題內不可重複（去頭尾空白後比）、每個 1～50 字', () => {
    expect(ok({ label: 'Q', kind: 'single', options: ['葷', '葷'] })).toBe(false)
    expect(ok({ label: 'Q', kind: 'single', options: ['葷', ' 葷 '] })).toBe(false)
    expect(ok({ label: 'Q', kind: 'single', options: ['葷', '  '] })).toBe(false)
    expect(ok({ label: 'Q', kind: 'single', options: ['葷', '字'.repeat(50)] })).toBe(true)
    expect(ok({ label: 'Q', kind: 'single', options: ['葷', '字'.repeat(51)] })).toBe(false)
  })

  it('選項存去頭尾空白後的文字', () => {
    const r = QuestionInputSchema.parse({ label: 'Q', kind: 'single', options: [' 葷 ', '素'] })
    expect(r.options).toEqual(['葷', '素'])
  })

  it('選項不可用「其他：」開頭（會跟其他的回答分不出來）', () => {
    expect(ok({ label: 'Q', kind: 'multi', options: ['其他：自備', '素'] })).toBe(false)
    expect(ok({ label: 'Q', kind: 'multi', options: ['其他', '素'] })).toBe(true)
  })

  it('線性刻度：最小 0 或 1、最大 2～10', () => {
    expect(ok({ label: 'Q', kind: 'scale', settings: { min: 0, max: 2 } })).toBe(true)
    expect(ok({ label: 'Q', kind: 'scale', settings: { min: 1, max: 10 } })).toBe(true)
    expect(ok({ label: 'Q', kind: 'scale', settings: { min: 2, max: 5 } })).toBe(false)
    expect(ok({ label: 'Q', kind: 'scale', settings: { min: 1, max: 1 } })).toBe(false)
    expect(ok({ label: 'Q', kind: 'scale', settings: { min: 1, max: 11 } })).toBe(false)
    expect(ok({ label: 'Q', kind: 'scale', settings: { min: 1, max: 4.5 } })).toBe(false)
    expect(ok({ label: 'Q', kind: 'scale', settings: {} })).toBe(false)
    expect(
      ok({
        label: 'Q',
        kind: 'scale',
        settings: { min: 1, max: 5, min_label: '很輕鬆', max_label: '很累' },
      }),
    ).toBe(true)
  })
})

// ---------- 報名者的回答 ----------

const q = (id: string, kind: string, extra: Partial<AnswerQuestion> = {}): AnswerQuestion => ({
  id,
  kind,
  is_required: false,
  options: [],
  allow_other: false,
  settings: {},
  is_active: true,
  ...extra,
})

function check(question: AnswerQuestion, value: unknown) {
  const r = buildAnswersSchema([question]).safeParse(
    value === undefined ? {} : { [question.id]: value },
  )
  if (r.success) return 'ok'
  return r.error.issues[0]!.message
}

const REQUIRED = '這一題必填'
const INVALID = '這一題的回答格式不對'

describe('buildAnswersSchema：必填', () => {
  it.each([undefined, null, '', '   ', []])('必填題沒回答（%j）→ 這一題必填', (value) => {
    expect(check(q('a', 'short_text', { is_required: true }), value)).toBe(REQUIRED)
  })

  it('非必填題沒回答可以', () => {
    expect(check(q('a', 'short_text'), undefined)).toBe('ok')
    expect(check(q('a', 'multi', { options: ['x', 'y'] }), [])).toBe('ok')
  })

  it('錯誤掛在該題 id 底下', () => {
    const r = buildAnswersSchema([q('q-1', 'number', { is_required: true })]).safeParse({})
    expect(r.success).toBe(false)
    expect(r.error!.issues[0]!.path).toEqual(['q-1'])
  })

  it('停用的題目不檢查、不出現在結果；不認得的鍵拿掉', () => {
    const schema = buildAnswersSchema([
      q('on', 'short_text'),
      q('off', 'short_text', { is_required: true, is_active: false }),
    ])
    const r = schema.parse({ on: 'hi', off: 123, junk: 'x' })
    expect(r).toEqual({ on: 'hi' })
  })
})

describe('buildAnswersSchema：九種題型', () => {
  it('簡答：字串、最多 100 字', () => {
    const question = q('a', 'short_text')
    expect(check(question, '字'.repeat(100))).toBe('ok')
    expect(check(question, '字'.repeat(101))).toBe(INVALID)
    expect(check(question, 5)).toBe(INVALID)
    // 表情符號一個算一個字（與資料庫 char_length 相同）
    expect(check(question, '😀'.repeat(100))).toBe('ok')
  })

  it('段落：字串、最多 1000 字', () => {
    const question = q('a', 'paragraph')
    expect(check(question, '字'.repeat(1000))).toBe('ok')
    expect(check(question, '字'.repeat(1001))).toBe(INVALID)
    expect(check(question, ['x'])).toBe(INVALID)
  })

  it('單選：要是選項之一', () => {
    const question = q('a', 'single', { options: ['葷', '素'] })
    expect(check(question, '葷')).toBe('ok')
    expect(check(question, '蛋奶素')).toBe(INVALID)
    expect(check(question, ['葷'])).toBe(INVALID)
  })

  it('單選＋其他：「其他：」後面 1～100 字', () => {
    const question = q('a', 'single', { options: ['葷', '素'], allow_other: true })
    expect(check(question, '其他：蛋奶素')).toBe('ok')
    expect(check(question, '其他：' + '字'.repeat(100))).toBe('ok')
    expect(check(question, '其他：' + '字'.repeat(101))).toBe(INVALID)
    expect(check(question, '其他：')).toBe(INVALID)
    expect(check(question, '其他：   ')).toBe(INVALID)
    expect(check(question, '其他:半形冒號')).toBe(INVALID)
    expect(check(question, '隨便填')).toBe(INVALID)
  })

  it('單選沒開「其他」時，「其他：…」不收', () => {
    expect(check(q('a', 'single', { options: ['葷', '素'] }), '其他：蛋奶素')).toBe(INVALID)
  })

  it('下拉選單：要是選項之一，不收「其他」', () => {
    const question = q('a', 'dropdown', { options: ['S', 'M', 'L'] })
    expect(check(question, 'M')).toBe('ok')
    expect(check(question, 'XL')).toBe(INVALID)
    expect(check(question, '其他：XL')).toBe(INVALID)
  })

  it('多選：陣列、每個是選項之一', () => {
    const question = q('a', 'multi', { options: ['游泳', '跑步', '單車'] })
    expect(check(question, ['游泳', '單車'])).toBe('ok')
    expect(check(question, ['游泳', '登山'])).toBe(INVALID)
    expect(check(question, '游泳')).toBe(INVALID)
    expect(check(question, [1])).toBe(INVALID)
  })

  it('多選＋其他：最多一個「其他」', () => {
    const question = q('a', 'multi', { options: ['游泳', '跑步'], allow_other: true })
    expect(check(question, ['游泳', '其他：登山'])).toBe('ok')
    expect(check(question, ['其他：登山', '其他：攀岩'])).toBe(INVALID)
    expect(check(question, ['游泳', '其他：'])).toBe(INVALID)
  })

  it('線性刻度：整數、在最小與最大之間', () => {
    const question = q('a', 'scale', { settings: { min: 1, max: 5 } })
    expect(check(question, 1)).toBe('ok')
    expect(check(question, 5)).toBe('ok')
    expect(check(question, 0)).toBe(INVALID)
    expect(check(question, 6)).toBe(INVALID)
    expect(check(question, 2.5)).toBe(INVALID)
    expect(check(question, '3')).toBe(INVALID)
  })

  it('線性刻度：設定存成字串也照樣比（資料庫用 ->> 取值）', () => {
    expect(check(q('a', 'scale', { settings: { min: '0', max: '3' } }), 0)).toBe('ok')
    expect(check(q('a', 'scale', { settings: { min: '0', max: '3' } }), 4)).toBe(INVALID)
  })

  it('數字：0～99999 的整數', () => {
    const question = q('a', 'number')
    expect(check(question, 0)).toBe('ok')
    expect(check(question, 99999)).toBe('ok')
    expect(check(question, 100000)).toBe(INVALID)
    expect(check(question, -1)).toBe(INVALID)
    expect(check(question, 1.5)).toBe(INVALID)
    expect(check(question, '12')).toBe(INVALID)
  })

  it('日期：YYYY-MM-DD 而且真的存在', () => {
    const question = q('a', 'date')
    expect(check(question, '2026-12-02')).toBe('ok')
    expect(check(question, '2028-02-29')).toBe('ok')
    expect(check(question, '2026-02-29')).toBe(INVALID)
    expect(check(question, '2026-02-30')).toBe(INVALID)
    expect(check(question, '2026-13-01')).toBe(INVALID)
    expect(check(question, '2026-04-31')).toBe(INVALID)
    expect(check(question, '2026/12/02')).toBe(INVALID)
    expect(check(question, '2026-1-2')).toBe(INVALID)
  })

  it('時間：HH:MM，00:00～23:59', () => {
    const question = q('a', 'time')
    expect(check(question, '00:00')).toBe('ok')
    expect(check(question, '23:59')).toBe('ok')
    expect(check(question, '24:00')).toBe(INVALID)
    expect(check(question, '9:30')).toBe(INVALID)
    expect(check(question, '09:60')).toBe(INVALID)
  })
})

describe('formatAnswer', () => {
  it('每種題型', () => {
    expect(formatAnswer(q('a', 'short_text'), '牛奶過敏')).toBe('牛奶過敏')
    expect(formatAnswer(q('a', 'paragraph'), '第一行\n第二行')).toBe('第一行\n第二行')
    expect(formatAnswer(q('a', 'single'), '其他：蛋奶素')).toBe('其他：蛋奶素')
    expect(formatAnswer(q('a', 'dropdown'), 'M')).toBe('M')
    expect(formatAnswer(q('a', 'multi'), ['游泳', '其他：登山'])).toBe('游泳、其他：登山')
    expect(formatAnswer(q('a', 'scale'), 4)).toBe('4')
    expect(formatAnswer(q('a', 'number'), 0)).toBe('0')
    expect(formatAnswer(q('a', 'date'), '2026-12-02')).toBe('2026-12-02')
    expect(formatAnswer(q('a', 'time'), '09:30')).toBe('09:30')
  })

  it('沒回答回空字串', () => {
    for (const v of [undefined, null, '', '  ', []]) {
      expect(formatAnswer(q('a', 'short_text'), v)).toBe('')
    }
  })
})

describe('otherAnswer／parseOtherAnswer', () => {
  it('組合與拆解', () => {
    expect(otherAnswer(' 登山 ')).toBe('其他：登山')
    expect(parseOtherAnswer('其他：登山')).toBe('登山')
    expect(parseOtherAnswer('登山')).toBeNull()
    expect(parseOtherAnswer(3)).toBeNull()
  })
})
