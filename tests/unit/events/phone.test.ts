import { describe, expect, it } from 'vitest'
import { TW_MOBILE_RE, normalizeTwMobile } from '@/lib/events/phone'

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
