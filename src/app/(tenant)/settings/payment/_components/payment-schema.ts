// 收款帳號的檢查（規格 §4.3、示意圖 E3）。與 tenant_payment_settings 的 check 一致；
// 長度與格式一律取自 src/lib/events/event-terms.ts。瀏覽器端與伺服器端共用。
import { z } from 'zod'
import {
  ACCOUNT_NAME_MAX,
  ACCOUNT_NUMBER_RE,
  BANK_CODE_RE,
  BANK_NAME_MAX,
} from '@/lib/events/event-terms'
import { charLength } from '@/lib/events/questions'

/** 帳號：去掉空白與連字號後只留數字（與資料庫只存數字一致） */
export function normalizeAccountNumber(input: string): string {
  return input.replace(/[\s-]/g, '')
}

const name = (label: string, max: number) =>
  z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length > 0, `請填${label}`)
    .refine((s) => charLength(s) <= max, `${label}請在 ${max} 字以內`)

export const PaymentSettingsSchema = z.object({
  bankName: name('銀行名稱', BANK_NAME_MAX),
  bankCode: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => BANK_CODE_RE.test(s), '銀行代碼請填 3 碼數字'),
  accountNumber: z
    .string()
    .transform(normalizeAccountNumber)
    .refine((s) => ACCOUNT_NUMBER_RE.test(s), '帳號請填 6～16 碼數字'),
  accountName: name('戶名', ACCOUNT_NAME_MAX),
})

export type PaymentSettingsInput = z.input<typeof PaymentSettingsSchema>

/** 欄位 → 錯誤訊息（每個欄位只留第一則） */
export function paymentSettingsIssues(input: PaymentSettingsInput): Record<string, string> {
  const parsed = PaymentSettingsSchema.safeParse(input)
  if (parsed.success) return {}
  const out: Record<string, string> = {}
  for (const issue of parsed.error.issues) {
    const key = String(issue.path[0] ?? 'form')
    if (!(key in out)) out[key] = issue.message
  }
  return out
}
