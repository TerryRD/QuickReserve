// 名單頁伺服器動作的輸入檢查（roster-actions.ts 用）。
// 獨立一個檔：'use server' 的檔只能匯出非同步函式，檢查規則放這裡才能寫單元測試、也能給畫面共用。
// 原因的規則與資料庫 event_signup_tenant_action、event_cancel 相同：去頭尾空白（含換行與全形空白）後 1～200 字。
import { z } from 'zod'
import { CANCEL_REASON_MAX } from '@/lib/events/event-terms'
import { charLength } from '@/lib/events/questions'

export const REASON_REQUIRED_MESSAGE = '請填原因'
export const REASON_TOO_LONG_MESSAGE = `原因請在 ${CANCEL_REASON_MAX} 字以內`

/** 與資料庫相同：去掉頭尾的空白、換行、全形空白 */
export function trimReason(value: string): string {
  return value.replace(/^[\s　]+|[\s　]+$/g, '')
}

/** 取消原因：去頭尾空白後 1～CANCEL_REASON_MAX 字 */
export const ReasonSchema = z
  .string({ error: REASON_REQUIRED_MESSAGE })
  .transform(trimReason)
  .refine((s) => s.length > 0, REASON_REQUIRED_MESSAGE)
  .refine((s) => charLength(s) <= CANCEL_REASON_MAX, REASON_TOO_LONG_MESSAGE)

const Uuid = z.string().uuid()

/** 已收款／取消已收款 */
export const SetPaidSchema = z.object({
  eventId: Uuid,
  signupId: Uuid,
  paid: z.boolean(),
})

/** 不用填原因的報名動作 */
export const SIGNUP_SIMPLE_ACTIONS = [
  'request_refill',
  'promote',
  'restore',
  'refund_refunded',
  'refund_not_refunded',
  'refund_pending',
] as const

export const SignupActionSchema = z.object({
  eventId: Uuid,
  signupId: Uuid,
  action: z.enum(SIGNUP_SIMPLE_ACTIONS),
  /** 會超過名額上限時，教練確認後帶 true 再送（只對轉成正式報名、恢復報名有作用） */
  force: z.boolean().default(false),
})

/** 取消一筆報名 */
export const CancelSignupSchema = z.object({
  eventId: Uuid,
  signupId: Uuid,
  reason: ReasonSchema,
})

/** 停止報名／重新開放 */
export const SetEventOpenSchema = z.object({
  eventId: Uuid,
  open: z.boolean(),
})

/** 取消整場活動 */
export const CancelEventSchema = z.object({
  eventId: Uuid,
  reason: ReasonSchema,
})

/** event_signup_tenant_action 取消報名的回傳（用來決定要不要通知「活動有空位」） */
export const CancelSignupResultSchema = z.object({
  freed_seats: z.number().int(),
  waitlist_count: z.number().int(),
  event_id: z.string(),
  tenant_id: z.string(),
  event_title: z.string(),
})
