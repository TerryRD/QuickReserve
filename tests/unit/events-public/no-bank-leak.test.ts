// 收款帳號不外洩（規格 §5.6、§12、Review Focus 8）：
// 活動頁與公開頁區塊用到的資料型別、實際交給瀏覽器端元件的 props，都不含收款帳號的欄位。
import { describe, expect, it } from 'vitest'
import type { PublicEvent, PublicQuestion } from '@/lib/events/queries'
import {
  toEventCardData,
  toLookupFormProps,
  toSignupFormProps,
  type EventCardData,
  type FormQuestion,
  type LookupFormProps,
  type SignupFormProps,
} from '@/app/[tenantSlug]/events/_lib/public-props'

const BANK_KEYS = ['bank_name', 'bank_code', 'account_number', 'account_name', 'bank'] as const
type BankKey = (typeof BANK_KEYS)[number]

// 型別層：這幾個型別的欄位名稱裡沒有任何收款帳號欄位（有的話這裡會編譯不過）
type Leaks = Extract<
  | keyof PublicEvent
  | keyof PublicQuestion
  | keyof SignupFormProps
  | keyof LookupFormProps
  | keyof EventCardData
  | keyof FormQuestion,
  BankKey
>
const noLeakAtTypeLevel: [Leaks] extends [never] ? true : false = true

/** 就算上游多帶了收款帳號，也不能被搬進 props */
const pollutedEvent = {
  id: '11111111-2222-4333-8444-555555555555',
  code: 'abc123',
  title: '新春桌球體驗營',
  description: '球拍現場提供',
  location: '市民運動中心',
  start_at: '2026-12-20T02:00:00Z',
  end_at: '2026-12-20T04:00:00Z',
  capacity: 12,
  max_per_signup: 5,
  waitlist_enabled: true,
  fee: 500,
  payment_method: 'transfer',
  transfer_hold_hours: 24,
  no_refund_days: 3,
  refund_note: '',
  signup_close_at: null,
  status: 'open',
  cancel_reason: null,
  time_changed_at: null,
  signups_purged_at: null,
  // 不該出現的
  bank_name: '台灣銀行',
  bank_code: '004',
  account_number: '012345675678',
  account_name: '王小明',
  host_member_ids: ['m1'],
  notify_new_signup: true,
} as unknown as PublicEvent

const pollutedQuestion = {
  id: 'q1',
  display_order: 0,
  label: '葷食或素食？',
  help_text: '',
  kind: 'single',
  is_required: true,
  options: ['葷', '素'],
  allow_other: true,
  settings: {},
  account_number: '012345675678',
} as unknown as PublicQuestion

function assertNoBank(serialized: string) {
  for (const k of BANK_KEYS) expect(serialized).not.toContain(`"${k}"`)
  expect(serialized).not.toContain('012345675678')
  expect(serialized).not.toContain('王小明')
}

describe('收款帳號不會交給瀏覽器端元件', () => {
  it('型別層沒有收款帳號欄位', () => {
    expect(noLeakAtTypeLevel).toBe(true)
  })

  it('報名表單的 props 只逐欄挑需要的', () => {
    const props = toSignupFormProps({
      tenantSlug: 'demo-wang-coach',
      event: pollutedEvent,
      questions: [pollutedQuestion],
      submitMode: 'signup',
    })
    const s = JSON.stringify(props)
    assertNoBank(s)
    expect(s).not.toContain('host_member_ids')
    expect(s).not.toContain('notify_new_signup')
    expect(Object.keys(props).sort()).toEqual(
      [
        'capacity',
        'code',
        'eventId',
        'fee',
        'maxPerSignup',
        'paymentMethod',
        'transferHoldHours',
        'questions',
        'submitMode',
        'tenantSlug',
      ].sort(),
    )
  })

  it('查詢表單與公開頁活動卡的資料', () => {
    assertNoBank(JSON.stringify(toLookupFormProps('demo-wang-coach', pollutedEvent)))
    assertNoBank(JSON.stringify(toEventCardData(pollutedEvent, '剩 5 個名額')))
  })
})
