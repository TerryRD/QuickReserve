'use server'

// 活動報名公開端的四支伺服器動作：送出報名、填或改末 5 碼、自己取消、查詢我的報名。
// 沒登入的人也能呼叫，所以每一支的順序固定（規格 §9.1）：
//   ① 檢查輸入（inputSchema）→ ② 功能開關 →（送出報名）③ 隱藏欄位有值就回「看起來成功」
//   →（送出報名、查詢）④ 算來源雜湊 → ⑤ 才建立後端連線、呼叫資料庫函式。
// ①～④ 任何一步不過都不建立後端連線（tests/unit/events-public/actions.test.ts 守住）。
// 紀錄（console）不可寫入報名連結、電話、來源雜湊、連線位址。
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { actionClient } from '@/lib/safe-action'
import { AppError } from '@/lib/errors'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { getTenantBySlug } from '@/lib/auth/get-tenant-context'
import { EVENTS_ENABLED } from '@/lib/events/flags'
import {
  EVENT_RPC_ERROR_MESSAGE,
  eventErrorCode,
  toEventAppError,
} from '@/lib/events/event-rpc-errors'
import { clientIpFromHeaders, signupSourceHash } from '@/lib/events/source-hash'
import { getPublicEventByCode, getPublicEventStats } from '@/lib/events/queries'
import { notifyEventSeatFreed, notifyEventTransferReported } from '@/lib/notify-event'
import {
  GENERIC_FAILED_MESSAGE,
  LOOKUP_NOT_FOUND_MESSAGE,
  SUBMIT_FAILED_MESSAGE,
  TOKEN_RE,
  resultPagePath,
} from '../_lib/copy'
import {
  CancelSelfSchema,
  CreateSignupSchema,
  LookupSignupSchema,
  ReportTransferSchema,
} from '../_lib/schemas'
import { shouldNotifySeatFreed, shouldNotifyTransferReported } from '../_lib/notice-rules'
import { fireAndForget, notifyAfterSignup } from './signup-notify'

const TAG = '[event-signup]'

function featureOff(): AppError {
  return new AppError('EVENT_NOT_FOUND', EVENT_RPC_ERROR_MESSAGE.EVENT_NOT_FOUND)
}

/**
 * 來源雜湊。拿不到連線位址時回 null：資料庫函式看到 null 就不數次數（不限制）。
 * 以前用固定字串 'unknown'，結果拿不到位址的人全部共用一個額度，第 6 個人就被擋（2026-12-07 系統檢視 E3）。
 * 有連線位址但密鑰沒設定時擋住動作，不可改傳 null。
 * 次數上限只寫在資料庫函式裡（event_signup_create／event_signup_find 開頭的常數），這裡不寫數字。
 */
async function sourceHashFor(eventId: string): Promise<string | null> {
  const ip = clientIpFromHeaders(await headers())
  if (!ip) return null
  try {
    return signupSourceHash(ip, eventId)
  } catch {
    console.error(`${TAG} 報名來源雜湊的密鑰沒有設定，已擋下`)
    throw new AppError('UNKNOWN', GENERIC_FAILED_MESSAGE)
  }
}

type Admin = ReturnType<typeof createSupabaseAdminClient>

/** 剛剛額滿時順便查目前佔了幾個名額，給畫面提示「目前只剩 N 個名額」；查不到就不提示 */
async function seatsTakenOrNull(admin: Admin, eventId: string): Promise<number | null> {
  try {
    return (await getPublicEventStats(admin, eventId)).seatsTaken
  } catch {
    return null
  }
}

/** 人數超過上限時查這場目前的「每筆最多幾人」（教練可能剛改過）；查不到就用沒有數字的訊息 */
async function maxPerSignupOrUndefined(
  admin: Admin,
  input: { tenantSlug: string; code: string; eventId: string },
): Promise<number | undefined> {
  try {
    const tenant = await getTenantBySlug(input.tenantSlug)
    if (!tenant) return undefined
    const found = await getPublicEventByCode(admin, tenant.id, input.code)
    return found && found.event.id === input.eventId ? found.event.max_per_signup : undefined
  } catch {
    return undefined
  }
}

// ---------- 送出報名 ----------

export const createSignupAction = actionClient
  .inputSchema(CreateSignupSchema)
  .action(async ({ parsedInput: p }) => {
    if (!EVENTS_ENABLED) throw featureOff()
    // 給機器填的隱藏欄位有值：回「看起來成功」，不碰資料庫
    if (p.website && p.website.trim() !== '') return { kind: 'submitted' as const }
    const sourceHash = await sourceHashFor(p.eventId)

    const admin = createSupabaseAdminClient()
    const { data, error } = await admin.rpc('event_signup_create', {
      p_event_id: p.eventId,
      p_name: p.name,
      p_phone: p.phone,
      p_headcount: p.headcount,
      p_answers: p.answers as never,
      // 資料庫函式接受 null（不數次數）；自動產生的型別把參數都標成必填，所以這裡註明後轉型
      p_source_hash: sourceHash as string,
      p_allow_waitlist: p.allowWaitlist,
    })

    if (error) {
      const code = eventErrorCode(error)
      if (code === 'EVENT_FULL_CAN_WAITLIST') {
        // 不是成功也不是錯誤：畫面留在表單，問他要不要改排候補
        return {
          kind: 'can_waitlist' as const,
          seatsTaken: await seatsTakenOrNull(admin, p.eventId),
        }
      }
      if (code === 'EVENT_FULL') {
        throw new AppError('EVENT_FULL', EVENT_RPC_ERROR_MESSAGE.EVENT_FULL, {
          seatsTaken: await seatsTakenOrNull(admin, p.eventId),
        })
      }
      if (code === 'HEADCOUNT_INVALID') {
        throw toEventAppError(error, { maxPerSignup: await maxPerSignupOrUndefined(admin, p) })
      }
      throw toEventAppError(error)
    }

    if (typeof data !== 'string' || !TOKEN_RE.test(data)) {
      console.error(`${TAG} 送出報名沒有回傳報名連結`, p.eventId)
      throw new AppError('UNKNOWN', SUBMIT_FAILED_MESSAGE)
    }

    fireAndForget(notifyAfterSignup(admin, { token: data, eventId: p.eventId }), p.eventId)
    redirect(resultPagePath(p.tenantSlug, p.code, data))
  })

// ---------- 查詢我的報名 ----------

function lookupNotFound(): AppError {
  return new AppError('LOOKUP_NOT_FOUND', LOOKUP_NOT_FOUND_MESSAGE)
}

export const lookupSignupAction = actionClient
  .inputSchema(LookupSignupSchema)
  .action(async ({ parsedInput: p }) => {
    if (!EVENTS_ENABLED) throw featureOff()
    const sourceHash = await sourceHashFor(p.eventId)

    const admin = createSupabaseAdminClient()
    const { data, error } = await admin.rpc('event_signup_find', {
      p_event_id: p.eventId,
      p_phone: p.phone,
      p_name: p.name,
      // 資料庫函式接受 null（不數次數）；自動產生的型別把參數都標成必填，所以這裡註明後轉型
      p_source_hash: sourceHash as string,
    })

    if (error) {
      const code = eventErrorCode(error)
      // 任何「找不到」都同一句，不透露是電話不對、姓名不對還是活動不對
      if (code === 'SIGNUP_NOT_FOUND' || code === 'EVENT_NOT_FOUND') throw lookupNotFound()
      throw toEventAppError(error)
    }
    if (typeof data !== 'string' || !TOKEN_RE.test(data)) throw lookupNotFound()

    // 除了導向之外，不回傳任何報名內容給瀏覽器
    redirect(resultPagePath(p.tenantSlug, p.code, data))
  })

// ---------- 填或改末 5 碼 ----------

function readString(o: Record<string, unknown>, k: string): string | null {
  return typeof o[k] === 'string' ? (o[k] as string) : null
}

function asRecord(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {}
}

export const reportTransferAction = actionClient
  .inputSchema(ReportTransferSchema)
  .action(async ({ parsedInput: p }) => {
    if (!EVENTS_ENABLED) throw featureOff()

    const admin = createSupabaseAdminClient()
    const { data, error } = await admin.rpc('event_signup_report_transfer', {
      p_access_token: p.token,
      p_last5: p.last5,
    })
    if (error) throw toEventAppError(error)

    const r = asRecord(data)
    if (shouldNotifyTransferReported(r)) {
      const eventId = readString(r, 'event_id')
      const tenantId = readString(r, 'tenant_id')
      if (eventId && tenantId) {
        fireAndForget(
          notifyEventTransferReported({
            eventId,
            tenantId,
            eventTitle: readString(r, 'event_title') ?? '',
            signupName: readString(r, 'name') ?? '',
            signupCode: readString(r, 'signup_code') ?? '',
            last5: p.last5,
          }),
          eventId,
        )
      }
    }

    revalidatePath(resultPagePath(p.tenantSlug, p.code, p.token))
    return { ok: true as const }
  })

// ---------- 自己取消 ----------

export const cancelSelfAction = actionClient
  .inputSchema(CancelSelfSchema)
  .action(async ({ parsedInput: p }) => {
    if (!EVENTS_ENABLED) throw featureOff()

    const admin = createSupabaseAdminClient()
    const { data, error } = await admin.rpc('event_signup_cancel_self', {
      p_access_token: p.token,
    })
    if (error) throw toEventAppError(error)

    const r = asRecord(data)
    if (shouldNotifySeatFreed(r)) {
      const eventId = readString(r, 'event_id')
      const tenantId = readString(r, 'tenant_id')
      if (eventId && tenantId) {
        fireAndForget(
          notifyEventSeatFreed({
            eventId,
            tenantId,
            eventTitle: readString(r, 'event_title') ?? '',
            freedSeats: r.freed_seats as number,
            waitlistCount: r.waitlist_count as number,
          }),
          eventId,
        )
      }
    }

    revalidatePath(resultPagePath(p.tenantSlug, p.code, p.token))
    return { ok: true as const }
  })
