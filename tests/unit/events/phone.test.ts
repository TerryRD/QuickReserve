import { describe, expect, it } from 'vitest'
import { TW_MOBILE_RE, formatTwMobile, normalizeTwMobile } from '@/lib/events/phone'

describe('formatTwMobile：畫面顯示用', () => {
  // 前兩條原本在 tests/unit/events-roster/roster-model.test.ts（formatPhone），搬進共用基礎後案例照舊
  it('電話格式', () => {
    expect(formatTwMobile('0912345678')).toBe('0912-345-678')
    expect(formatTwMobile('123')).toBe('123')
  })

  it.each([
    ['091234567'], // 9 碼
    ['09123456789'], // 11 碼
    ['0812345678'], // 10 碼但不是 09 開頭
    ['0912-345-678'], // 已經有連字號
    [''],
  ])('不是 09 開頭 10 碼就原樣回傳：%s', (input) => {
    expect(formatTwMobile(input)).toBe(input)
  })
})

describe('normalizeTwMobile', () => {
  it.each([
    ['0912345678', '0912345678'],
    ['0912-345-678', '0912345678'],
    ['0912 345 678', '0912345678'],
    [' 0912345678 ', '0912345678'],
    ['(09)12345678', '0912345678'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeTwMobile(input)).toBe(expected)
  })

  it.each([
    ['091234567'], // 9 碼
    ['09123456789'], // 11 碼
    ['0812345678'], // 不是 09 開頭
    ['+886912345678'], // 國碼格式，與資料庫相同不收
    ['０９１２３４５６７８'], // 全形數字：資料庫會把它們當成非數字去掉
    [''],
    ['abc'],
  ])('%s → null', (input) => {
    expect(normalizeTwMobile(input)).toBeNull()
  })

  it('null／undefined 回 null', () => {
    expect(normalizeTwMobile(null)).toBeNull()
    expect(normalizeTwMobile(undefined)).toBeNull()
  })

  it('格式與資料庫 event_signups_phone_check 相同', () => {
    expect(TW_MOBILE_RE.source).toBe('^09[0-9]{8}$')
  })
})
