// 名單頁單元測試共用的假資料
import type { TenantSignupRow } from '@/lib/events/queries'
import type { RosterSignup } from '@/app/(tenant)/events/[eventId]/_components/roster-model'

export const NOW = new Date('2026-12-10T04:00:00.000Z') // 台灣時間 12/10 12:00

/** 名單頁的一筆報名（預設：轉帳、已收款、1 人、NT$ 500） */
export function rosterSignup(over: Partial<RosterSignup> = {}): RosterSignup {
  const status = over.status ?? 'paid'
  return {
    id: '00000000-0000-4000-8000-000000000001',
    signupNo: 1,
    code: 'B01',
    name: '陳美玲',
    phone: '0955888777',
    headcount: 1,
    answers: {},
    status,
    effectiveStatus: over.effectiveStatus ?? status,
    paymentMethod: 'transfer',
    amount: 500,
    transferLast5: null,
    transferReportedAt: null,
    holdExpiresAt: null,
    promotedAt: null,
    promotedByName: null,
    statusBeforePaid: null,
    paidAt: null,
    paidByName: null,
    cancelledAt: null,
    cancelledBy: null,
    cancelledByName: null,
    cancelReason: null,
    refundState: null,
    refundMarkedAt: null,
    refundMarkedByName: null,
    createdAt: '2026-11-28T01:12:00.000Z',
    waitlistPosition: null,
    ...over,
  }
}

/** 資料庫的一列報名（不含報名連結與來源雜湊，同 listEventSignups） */
export function signupDbRow(over: Partial<TenantSignupRow> = {}): TenantSignupRow {
  // 直接用型別檢查：資料表之後多欄位時，這裡少寫會讓型別檢查報錯，提醒一起補
  const base: TenantSignupRow = {
    id: '00000000-0000-4000-8000-000000000001',
    event_id: '00000000-0000-4000-8000-0000000000e1',
    tenant_id: '00000000-0000-4000-8000-0000000000a1',
    signup_no: 1,
    name: '陳美玲',
    phone: '0955888777',
    headcount: 1,
    answers: {},
    status: 'registered',
    payment_method: 'free',
    amount: 0,
    transfer_last5: null,
    transfer_reported_at: null,
    hold_expires_at: null,
    promoted_at: null,
    promoted_by: null,
    status_before_paid: null,
    paid_at: null,
    paid_by: null,
    cancelled_at: null,
    cancelled_by: null,
    cancelled_by_user_id: null,
    cancel_reason: null,
    refund_state: null,
    refund_marked_at: null,
    refund_marked_by: null,
    created_at: '2026-11-28T01:12:00.000Z',
    updated_at: '2026-11-28T01:12:00.000Z',
  }
  return { ...base, ...over }
}
