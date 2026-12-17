// @vitest-environment node
// 收款帳號的檢查（與 tenant_payment_settings 的 check 一致）。
import { describe, expect, it } from 'vitest'
import {
  PaymentSettingsSchema,
  normalizeAccountNumber,
  paymentSettingsIssues,
} from '@/app/(tenant)/settings/payment/_components/payment-schema'

const ok = {
  bankName: '台灣銀行',
  bankCode: '004',
  accountNumber: '012345675678',
  accountName: '王小明',
}

describe('收款帳號檢查', () => {
  it('合法；帳號去掉空白與連字號、名稱去頭尾空白', () => {
    expect(paymentSettingsIssues(ok)).toEqual({})
    const parsed = PaymentSettingsSchema.parse({
      ...ok,
      accountNumber: '0123-4567 5678',
      bankName: ' 台灣銀行 ',
    })
    expect(parsed.accountNumber).toBe('012345675678')
    expect(parsed.bankName).toBe('台灣銀行')
    expect(normalizeAccountNumber('12 34-56')).toBe('123456')
  })
  it('銀行代碼：2 碼、4 碼、含字母被擋；3 碼可以', () => {
    expect(paymentSettingsIssues({ ...ok, bankCode: '04' }).bankCode).toBe('銀行代碼請填 3 碼數字')
    expect(paymentSettingsIssues({ ...ok, bankCode: '0045' }).bankCode).toBeDefined()
    expect(paymentSettingsIssues({ ...ok, bankCode: '00a' }).bankCode).toBeDefined()
  })
  it('帳號：5 碼被擋、6 碼與 16 碼可以、17 碼被擋', () => {
    expect(paymentSettingsIssues({ ...ok, accountNumber: '12345' }).accountNumber).toBe(
      '帳號請填 6～16 碼數字',
    )
    expect(paymentSettingsIssues({ ...ok, accountNumber: '123456' }).accountNumber).toBeUndefined()
    expect(
      paymentSettingsIssues({ ...ok, accountNumber: '1'.repeat(16) }).accountNumber,
    ).toBeUndefined()
    expect(
      paymentSettingsIssues({ ...ok, accountNumber: '1'.repeat(17) }).accountNumber,
    ).toBeDefined()
  })
  it('銀行名稱、戶名：空白被擋、30 字可以、31 字被擋', () => {
    expect(paymentSettingsIssues({ ...ok, bankName: '  ' }).bankName).toBe('請填銀行名稱')
    expect(
      paymentSettingsIssues({ ...ok, accountName: '名'.repeat(30) }).accountName,
    ).toBeUndefined()
    expect(paymentSettingsIssues({ ...ok, accountName: '名'.repeat(31) }).accountName).toBe(
      '戶名請在 30 字以內',
    )
  })
})
