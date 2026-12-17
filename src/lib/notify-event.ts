// src/lib/notify-event.ts
// 活動報名給教練的通知（規格 §10.2）。寫法照 src/lib/notify-booking.ts：
// 後端身分的連線、外層 try/catch 只記錄不往外丟、對每個收件人呼叫 pushToUser。
// 呼叫端一律 `void notifyXxx(...)`，不等結果；通知失敗不影響已成立的動作。
// 收件人＝這場活動帶活動的教練＋這個教練團隊的 Owner（只算在職的、去掉重複）。
// 記錄錯誤時只記活動 id，不記報名連結用的字串、電話、姓名。
import type { SupabaseClient } from '@supabase/supabase-js'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { pushToUser } from '@/lib/push'
import type { NotificationEventKey } from '@/lib/notification-events'
import type { Database } from '@/lib/supabase/types'

export type EventNoticeCopy = { title: string; body: string }

type BaseArgs = {
  eventId: string
  tenantId: string
  eventTitle: string
}

export type EventTransferReportedArgs = BaseArgs & {
  signupName: string
  /** 報名編號，例：B07 */
  signupCode: string
  /** 報名者填的末 5 碼 */
  last5: string
}

export type EventFullArgs = BaseArgs & {
  seatsTaken: number
  capacity: number
}

export type EventSeatFreedArgs = BaseArgs & {
  freedSeats: number
  waitlistCount: number
}

export type EventNewSignupArgs = BaseArgs & {
  signupName: string
  headcount: number
  seatsTaken: number
  capacity: number
  /** 這一筆是排候補 */
  waitlisted: boolean
}

// ---------- 標題與內文（純函式） ----------

export function transferReportedNotice(a: EventTransferReportedArgs): EventNoticeCopy {
  return {
    title: '活動報名待核對',
    body: `${a.signupName}（${a.signupCode}）填了末 5 碼 ${a.last5}（${a.eventTitle}），請核對收款`,
  }
}

export function eventFullNotice(a: EventFullArgs): EventNoticeCopy {
  return {
    title: '活動額滿',
    body: `${a.eventTitle}已額滿（${a.seatsTaken}/${a.capacity}）`,
  }
}

export function seatFreedNotice(a: EventSeatFreedArgs): EventNoticeCopy {
  return {
    title: '活動有空位',
    body: `${a.eventTitle}空出 ${a.freedSeats} 個名額，候補還有 ${a.waitlistCount} 筆，請聯絡候補的人`,
  }
}

export function newSignupNotice(a: EventNewSignupArgs): EventNoticeCopy {
  return {
    title: '新的活動報名',
    body: a.waitlisted
      ? `${a.signupName}排了${a.eventTitle}的候補 ${a.headcount} 人`
      : `${a.signupName}報名了${a.eventTitle} ${a.headcount} 人（${a.seatsTaken}/${a.capacity}）`,
  }
}

// ---------- 收件人 ----------

/**
 * 這場活動要通知的使用者：帶活動的教練＋Owner，只算在職而且已綁帳號的，去掉重複。
 * 查詢失敗會丟錯——不可回空陣列冒充「沒有人要通知」。
 */
export async function eventRecipientUserIds(
  admin: SupabaseClient<Database>,
  eventId: string,
  tenantId: string,
): Promise<string[]> {
  const { data: event, error: eventError } = await admin
    .from('events')
    .select('host_member_ids')
    .eq('id', eventId)
    .eq('tenant_id', tenantId)
    .maybeSingle()
  if (eventError) throw new Error(`讀取活動失敗：${eventError.message}`)
  if (!event) throw new Error('找不到活動')

  const { data: members, error: membersError } = await admin
    .from('tenant_members')
    .select('id, user_id, role, status')
    .eq('tenant_id', tenantId)
    .eq('status', 'active')
  if (membersError || !members) {
    throw new Error(`讀取教練團隊成員失敗：${membersError?.message ?? '沒有回傳資料'}`)
  }

  const hosts = new Set(event.host_member_ids ?? [])
  const userIds = new Set<string>()
  for (const m of members) {
    if (m.status !== 'active' || !m.user_id) continue
    if (hosts.has(m.id) || m.role === 'owner') userIds.add(m.user_id)
  }
  return [...userIds]
}

async function sendToRecipients(
  logTag: string,
  base: BaseArgs,
  type: NotificationEventKey,
  copy: EventNoticeCopy,
): Promise<void> {
  try {
    const admin = createSupabaseAdminClient()
    let recipients: string[]
    try {
      recipients = await eventRecipientUserIds(admin, base.eventId, base.tenantId)
    } catch (err) {
      console.error(`[${logTag}] 查詢收件人失敗，未發通知`, base.eventId, err)
      return
    }
    for (const userId of recipients) {
      try {
        await pushToUser(admin, {
          userId,
          type,
          payload: {
            ...copy,
            url: `/events/${base.eventId}`,
            tag: `${type}-${base.eventId}`,
          },
          relatedId: base.eventId,
        })
      } catch (err) {
        // 一位收件人失敗不影響其他人
        console.error(`[${logTag}] 發送失敗`, base.eventId, err)
      }
    }
  } catch (err) {
    console.error(`[${logTag}]`, base.eventId, err)
  }
}

/** 有人第一次填了末 5 碼 */
export async function notifyEventTransferReported(args: EventTransferReportedArgs): Promise<void> {
  await sendToRecipients(
    'notify-event-transfer',
    args,
    'event_transfer_reported',
    transferReportedNotice(args),
  )
}

/** 這一筆報名讓活動額滿 */
export async function notifyEventFull(args: EventFullArgs): Promise<void> {
  await sendToRecipients('notify-event-full', args, 'event_full', eventFullNotice(args))
}

/** 有人取消、空出名額，而且有人在候補（呼叫端確認 freedSeats > 0 且 waitlistCount > 0 才呼叫） */
export async function notifyEventSeatFreed(args: EventSeatFreedArgs): Promise<void> {
  await sendToRecipients('notify-event-seat-freed', args, 'event_seat_freed', seatFreedNotice(args))
}

/** 有新報名（含候補）；呼叫端確認這場活動有開「有新報名時通知我」才呼叫 */
export async function notifyEventNewSignup(args: EventNewSignupArgs): Promise<void> {
  await sendToRecipients('notify-event-new-signup', args, 'event_new_signup', newSignupNotice(args))
}
