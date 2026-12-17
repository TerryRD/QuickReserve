// 公開端四支伺服器動作的輸入檢查（zod）。瀏覽器端的表單也用同一份檢查姓名與電話。
// 回答的逐題檢查要有題目才能做：表單在送出前用 buildAnswersSchema 擋下並標在該題下方；
// 伺服器動作這裡只檢查形狀（不先查資料庫，才能維持「先檢查輸入、再建立後端連線」的順序），
// 逐題的最終檢查以資料庫函式 event_signup_create 為準。
import { z } from 'zod'
import { EVENT_RPC_ERROR_MESSAGE } from '@/lib/events/event-rpc-errors'
import { EVENT_CAPACITY_MAX, LAST5_RE, SIGNUP_NAME_MAX } from '@/lib/events/event-terms'
import { normalizeTwMobile } from '@/lib/events/phone'
import { charLength } from '@/lib/events/questions'
import { EVENT_CODE_RE, TENANT_SLUG_RE, TOKEN_RE } from './copy'

const tenantSlug = z.string().regex(TENANT_SLUG_RE)
const code = z.string().regex(EVENT_CODE_RE)
const token = z.string().regex(TOKEN_RE)
const eventId = z.string().uuid()

export const signupNameSchema = z
  .string()
  .transform((s) => s.trim())
  .refine(
    (s) => charLength(s) >= 1 && charLength(s) <= SIGNUP_NAME_MAX,
    EVENT_RPC_ERROR_MESSAGE.NAME_INVALID,
  )

export const signupPhoneSchema = z.string().transform((s, ctx) => {
  const phone = normalizeTwMobile(s)
  if (phone === null) {
    ctx.addIssue({ code: 'custom', message: EVENT_RPC_ERROR_MESSAGE.PHONE_INVALID })
    return z.NEVER
  }
  return phone
})

export const CreateSignupSchema = z.object({
  tenantSlug,
  code,
  eventId,
  name: signupNameSchema,
  phone: signupPhoneSchema,
  headcount: z.number().int().min(1).max(EVENT_CAPACITY_MAX),
  // 鍵是題目 id；逐題檢查見檔頭說明
  answers: z.record(z.string().max(64), z.unknown()),
  /** 按的是「排候補」才是 true */
  allowWaitlist: z.boolean(),
  /** 給機器填的隱藏欄位：真人看不到也不會填 */
  website: z.string().max(500).optional(),
})
export type CreateSignupInput = z.input<typeof CreateSignupSchema>

export const LookupSignupSchema = z.object({
  tenantSlug,
  code,
  eventId,
  phone: signupPhoneSchema,
  name: signupNameSchema,
})
export type LookupSignupInput = z.input<typeof LookupSignupSchema>

export const ReportTransferSchema = z.object({
  tenantSlug,
  code,
  token,
  last5: z.string().regex(LAST5_RE, EVENT_RPC_ERROR_MESSAGE.LAST5_INVALID),
})
export type ReportTransferInput = z.input<typeof ReportTransferSchema>

export const CancelSelfSchema = z.object({ tenantSlug, code, token })
export type CancelSelfInput = z.input<typeof CancelSelfSchema>
