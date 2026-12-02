import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({ createSupabaseAdminClient: vi.fn() }))
vi.mock('@/lib/push', () => ({ pushToUser: vi.fn() }))

import {
  notifyLeaveAutoRejected,
  notifyLeaveReminder,
  notifyLeaveResolved,
  notifyLeaveSubmitted,
} from '@/lib/notify-leave'
import { notifyRescheduled, notifySlotFormed } from '@/lib/notify-booking'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { pushToUser } from '@/lib/push'

// 第 2 階段的通知先只定簽章：呼叫後要 resolve、不丟錯、不讀資料庫、不發通知
describe('第 2 階段通知的空實作', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  const CALLS: [string, () => Promise<void>][] = [
    ['notifySlotFormed', () => notifySlotFormed('slot-1')],
    ['notifyRescheduled（學員改期）', () => notifyRescheduled('booking-2', 'customer')],
    ['notifyRescheduled（教練代改期）', () => notifyRescheduled('booking-2', 'tenant')],
    ['notifyLeaveSubmitted', () => notifyLeaveSubmitted('req-1')],
    ['notifyLeaveReminder', () => notifyLeaveReminder('req-1')],
    ['notifyLeaveResolved', () => notifyLeaveResolved('req-1')],
    ['notifyLeaveAutoRejected', () => notifyLeaveAutoRejected('req-1')],
  ]

  it.each(CALLS)('%s：呼叫後 resolve、不讀資料庫、不發通知', async (_name, call) => {
    await expect(call()).resolves.toBeUndefined()
    expect(createSupabaseAdminClient).not.toHaveBeenCalled()
    expect(pushToUser).not.toHaveBeenCalled()
  })
})
