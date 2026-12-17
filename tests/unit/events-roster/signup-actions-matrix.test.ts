import { describe, expect, it } from 'vitest'
import {
  eventActions,
  signupActions,
  type SignupAction,
  type SignupActionInput,
} from '@/app/(tenant)/events/[eventId]/_components/roster-model'
import type { EventStatus } from '@/lib/events/event-terms'
import { NOW } from './fixtures'

/**
 * 「狀態 × 動作」整張表（規格 §5.8；以資料庫 event_signup_set_paid、event_signup_tenant_action 的實際行為為準）。
 * 每一列寫出「主要的鈕」與「更多裡的鈕」，其餘的動作一律不可以出現。
 */
const PAST = new Date(NOW.getTime() - 60_000).toISOString()
const FUTURE = new Date(NOW.getTime() + 3_600_000).toISOString()
const EXACTLY_NOW = NOW.toISOString()

function input(over: Partial<SignupActionInput>): SignupActionInput {
  return {
    status: 'registered',
    holdExpiresAt: null,
    paymentMethod: 'transfer',
    statusBeforePaid: null,
    refundState: null,
    ...over,
  }
}

type Row = {
  name: string
  signup: SignupActionInput
  primary: SignupAction[]
  more: SignupAction[]
}

const ROWS: Row[] = [
  {
    name: '待核對',
    signup: input({ status: 'transfer_reported' }),
    primary: ['mark_paid'],
    more: ['request_refill', 'cancel'],
  },
  {
    name: '待付款（保留期限內）',
    signup: input({ status: 'awaiting_transfer', holdExpiresAt: FUTURE }),
    primary: ['mark_paid'],
    more: ['cancel'],
  },
  {
    name: '待付款而期限已過＝逾期釋出',
    signup: input({ status: 'awaiting_transfer', holdExpiresAt: PAST }),
    primary: ['restore'],
    more: ['mark_paid', 'cancel'],
  },
  {
    name: '待付款而期限剛好等於現在＝已過期（逾期釋出）',
    signup: input({ status: 'awaiting_transfer', holdExpiresAt: EXACTLY_NOW }),
    primary: ['restore'],
    more: ['mark_paid', 'cancel'],
  },
  {
    name: '逾期釋出（資料庫已改）',
    signup: input({ status: 'expired', holdExpiresAt: PAST }),
    primary: ['restore'],
    more: ['mark_paid', 'cancel'],
  },
  {
    name: '現場付款・未收',
    signup: input({ status: 'registered', paymentMethod: 'onsite' }),
    primary: ['mark_paid'],
    more: ['cancel'],
  },
  {
    name: '已報名（免費）',
    signup: input({ status: 'registered', paymentMethod: 'free' }),
    primary: [],
    more: ['cancel'],
  },
  {
    name: '已收款（轉帳，按之前是待核對）',
    signup: input({ status: 'paid', statusBeforePaid: 'transfer_reported' }),
    primary: [],
    more: ['unmark_paid', 'cancel'],
  },
  {
    name: '已收款（現場付款，按之前是現場付款・未收）',
    signup: input({ status: 'paid', paymentMethod: 'onsite', statusBeforePaid: 'registered' }),
    primary: [],
    more: ['unmark_paid', 'cancel'],
  },
  {
    name: '已收款但沒有記下按之前的狀態（資料庫不允許取消已收款）',
    signup: input({ status: 'paid', statusBeforePaid: null }),
    primary: [],
    more: ['cancel'],
  },
  {
    name: '候補（轉帳）',
    signup: input({ status: 'waitlisted' }),
    primary: ['promote'],
    more: ['cancel'],
  },
  {
    name: '候補（現場付款）',
    signup: input({ status: 'waitlisted', paymentMethod: 'onsite' }),
    primary: ['promote'],
    more: ['cancel'],
  },
  {
    name: '候補（免費）',
    signup: input({ status: 'waitlisted', paymentMethod: 'free' }),
    primary: ['promote'],
    more: ['cancel'],
  },
  {
    name: '已取消、待處理退款',
    signup: input({ status: 'cancelled', refundState: 'pending' }),
    primary: ['refund_refunded', 'refund_not_refunded'],
    more: [],
  },
  {
    name: '已取消、已退款',
    signup: input({ status: 'cancelled', refundState: 'refunded' }),
    primary: [],
    more: ['refund_pending'],
  },
  {
    name: '已取消、不退款',
    signup: input({ status: 'cancelled', refundState: 'not_refunded' }),
    primary: [],
    more: ['refund_pending'],
  },
  {
    name: '已取消、沒有退款紀錄（取消時沒付過錢）',
    signup: input({ status: 'cancelled', refundState: null }),
    primary: [],
    more: [],
  },
]

describe('signupActions：狀態 × 動作（活動開放報名中）', () => {
  it.each(ROWS)('$name', ({ signup, primary, more }) => {
    expect(signupActions(signup, { status: 'open' }, NOW)).toEqual({ primary, more })
  })

  it('逾期釋出但不是轉帳（資料上不該出現）：沒有恢復報名，只剩已收款與取消', () => {
    expect(
      signupActions(input({ status: 'expired', paymentMethod: 'onsite' }), { status: 'open' }, NOW),
    ).toEqual({ primary: [], more: ['mark_paid', 'cancel'] })
  })
})

describe('signupActions：活動狀態的影響', () => {
  it.each(['closed', 'draft'] as EventStatus[])(
    '活動是「%s」時與開放報名相同（資料庫不看活動狀態）',
    (status) => {
      for (const row of ROWS) {
        expect(signupActions(row.signup, { status }, NOW), row.name).toEqual({
          primary: row.primary,
          more: row.more,
        })
      }
    },
  )

  it('活動已結束（時間已過）不另外限制：當天收現金後仍可按已收款', () => {
    // signupActions 不看活動時間；活動狀態仍是 open/closed
    expect(
      signupActions(
        input({ status: 'registered', paymentMethod: 'onsite' }),
        { status: 'closed' },
        NOW,
      ),
    ).toEqual({ primary: ['mark_paid'], more: ['cancel'] })
  })

  it('活動已取消：只剩登記退款，其他一律不能按', () => {
    for (const row of ROWS) {
      const got = signupActions(row.signup, { status: 'cancelled' }, NOW)
      const all = [...got.primary, ...got.more]
      for (const a of all) {
        expect(['refund_refunded', 'refund_not_refunded', 'refund_pending'], row.name).toContain(a)
      }
      if (row.signup.status === 'cancelled') {
        expect(got, row.name).toEqual({ primary: row.primary, more: row.more })
      } else {
        expect(all, row.name).toEqual([])
      }
    }
  })
})

describe('eventActions：停止報名、重新開放、取消活動', () => {
  it.each([
    ['draft', { close: false, reopen: false, cancel: false }],
    ['open', { close: true, reopen: false, cancel: true }],
    ['closed', { close: false, reopen: true, cancel: true }],
    ['cancelled', { close: false, reopen: false, cancel: false }],
  ] as const)('活動 %s', (status, expected) => {
    expect(eventActions({ status })).toEqual(expected)
  })
})
