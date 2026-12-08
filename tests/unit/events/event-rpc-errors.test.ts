import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppError } from '@/lib/errors'
import {
  EVENT_RPC_ERROR_MESSAGE,
  eventErrorCode,
  toEventAppError,
} from '@/lib/events/event-rpc-errors'

const GENERIC = '操作失敗，請稍後再試'
const CODES = Object.keys(EVENT_RPC_ERROR_MESSAGE) as (keyof typeof EVENT_RPC_ERROR_MESSAGE)[]

// 規格 §9.3 列的代碼＋資料庫檔新增的代碼，一個都不能少
const REQUIRED_CODES = [
  'EVENT_NOT_FOUND',
  'EVENT_NOT_OPEN',
  'SIGNUP_CLOSED',
  'EVENT_FULL',
  'EVENT_FULL_CAN_WAITLIST',
  'NAME_INVALID',
  'PHONE_INVALID',
  'HEADCOUNT_INVALID',
  'PHONE_ALREADY_SIGNED',
  'TOO_MANY_ATTEMPTS',
  'ANSWER_REQUIRED',
  'ANSWER_INVALID',
  'LAST5_INVALID',
  'SIGNUP_NOT_FOUND',
  'HOLD_EXPIRED_FULL',
  'ALREADY_PAID',
  'CANCEL_NEEDS_COACH',
  'NOT_ALLOWED',
  'PAYMENT_ACCOUNT_MISSING',
  'REASON_REQUIRED',
  'OVER_CAPACITY',
  'EVENT_LOCKED_FIELD',
  'CAPACITY_BELOW_TAKEN',
  'HOST_INVALID',
  'EVENT_NOT_DELETABLE',
  'QUESTION_LOCKED',
  'QUESTION_LIMIT',
  'EVENT_PREFIX_EXHAUSTED',
]

describe('EVENT_RPC_ERROR_MESSAGE', () => {
  afterEach(() => vi.restoreAllMocks())

  it('規格與資料庫的每個代碼都有中文訊息', () => {
    for (const code of REQUIRED_CODES) {
      expect(EVENT_RPC_ERROR_MESSAGE, code).toHaveProperty(code)
      expect(EVENT_RPC_ERROR_MESSAGE[code as keyof typeof EVENT_RPC_ERROR_MESSAGE].trim()).not.toBe(
        '',
      )
    }
  })

  it('資料庫檔丟出的每個代碼都對照得到', async () => {
    const { readFileSync } = await import('node:fs')
    const path = await import('node:path')
    const sql = readFileSync(
      path.resolve(__dirname, '../../../supabase/migrations/20261202100000_event_signup.sql'),
      'utf-8',
    )
    const raised = new Set([...sql.matchAll(/raise exception '([A-Z0-9_]+)'/g)].map((m) => m[1]!))
    expect(raised.size).toBeGreaterThan(10)
    for (const code of raised) expect(CODES, code).toContain(code)
  })

  it('訊息不含任何代碼字串、底線、英文大寫代碼', () => {
    for (const code of CODES) {
      const msg = EVENT_RPC_ERROR_MESSAGE[code]
      expect(msg).not.toContain('_')
      expect(msg).not.toMatch(/[A-Z]{2,}/)
      for (const other of CODES) expect(msg).not.toContain(other)
    }
  })
})

describe('toEventAppError', () => {
  afterEach(() => vi.restoreAllMocks())

  it.each(CODES)('%s → 指定訊息', (code) => {
    const err = toEventAppError({ message: code })
    expect(err).toBeInstanceOf(AppError)
    expect(err.code).toBe(code)
    expect(err.message).toBe(EVENT_RPC_ERROR_MESSAGE[code])
  })

  it('資料庫錯誤原文夾帶代碼時也能對應', () => {
    expect(toEventAppError({ message: 'P0001: OVER_CAPACITY' }).code).toBe('OVER_CAPACITY')
    expect(toEventAppError({ message: 'ERROR:  EVENT_FULL\nCONTEXT: x' }).code).toBe('EVENT_FULL')
  })

  it('互為子字串的代碼不會比對錯', () => {
    expect(toEventAppError({ message: 'EVENT_FULL_CAN_WAITLIST' }).code).toBe(
      'EVENT_FULL_CAN_WAITLIST',
    )
    expect(toEventAppError({ message: 'EVENT_FULL' }).code).toBe('EVENT_FULL')
    expect(toEventAppError({ message: 'SIGNUP_NOT_FOUND' }).code).toBe('SIGNUP_NOT_FOUND')
    expect(toEventAppError({ message: 'EVENT_NOT_FOUND' }).code).toBe('EVENT_NOT_FOUND')
    expect(toEventAppError({ message: 'NOT_ALLOWED' }).code).toBe('NOT_ALLOWED')
  })

  it('代碼前後接著其他英文大寫或底線時不算（不是這個代碼）', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(toEventAppError({ message: 'XNOT_ALLOWED' }).code).toBe('UNKNOWN')
    expect(toEventAppError({ message: 'EVENT_FULL_SOMETHING' }).code).toBe('UNKNOWN')
  })

  it('ctx.maxPerSignup 有帶進人數的訊息', () => {
    const err = toEventAppError({ message: 'HEADCOUNT_INVALID' }, { maxPerSignup: 4 })
    expect(err.code).toBe('HEADCOUNT_INVALID')
    expect(err.message).toBe('這場活動一次最多報 4 人')
  })

  it('沒帶 ctx 時人數錯誤用不含數字的訊息', () => {
    const err = toEventAppError({ message: 'HEADCOUNT_INVALID' })
    expect(err.message).toBe(EVENT_RPC_ERROR_MESSAGE.HEADCOUNT_INVALID)
  })

  it('對照不到回通用訊息並記錄原始錯誤', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const err = toEventAppError({ message: 'duplicate key value violates unique constraint' })
    expect(err.code).toBe('UNKNOWN')
    expect(err.message).toBe(GENERIC)
    expect(spy).toHaveBeenCalled()
  })

  it('null／undefined／沒有訊息不丟例外', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(toEventAppError(null).message).toBe(GENERIC)
    expect(toEventAppError(undefined).message).toBe(GENERIC)
    expect(toEventAppError({}).message).toBe(GENERIC)
  })
})

describe('eventErrorCode', () => {
  it('回代碼給畫面判斷特別流程', () => {
    expect(eventErrorCode({ message: 'EVENT_FULL_CAN_WAITLIST' })).toBe('EVENT_FULL_CAN_WAITLIST')
    expect(eventErrorCode({ message: 'P0001: OVER_CAPACITY' })).toBe('OVER_CAPACITY')
    expect(eventErrorCode({ message: 'EVENT_FULL' })).toBe('EVENT_FULL')
  })

  it('對照不到回 null', () => {
    expect(eventErrorCode({ message: 'network error' })).toBeNull()
    expect(eventErrorCode(null)).toBeNull()
    expect(eventErrorCode({})).toBeNull()
  })
})

describe('safeErrorForLog（對照不到的錯誤寫進紀錄前先去掉個資）', () => {
  it('只留錯誤類別代碼與訊息，不留 details、hint', async () => {
    const { safeErrorForLog } = await import('@/lib/events/event-rpc-errors')
    const out = safeErrorForLog({
      code: '23505',
      message: 'duplicate key value violates unique constraint "event_signups_active_phone_unique"',
      details:
        'Key (event_id, phone)=(3f0c2a4e-1111-2222-3333-444455556666, 0912345678) already exists.',
      hint: '0912345678',
    })
    expect(out).toEqual({
      code: '23505',
      message: 'duplicate key value violates unique constraint "event_signups_active_phone_unique"',
    })
    expect(JSON.stringify(out)).not.toContain('0912345678')
  })

  it('訊息裡的電話、末 5 碼、報名連結、id 都被遮掉', async () => {
    const { safeErrorForLog } = await import('@/lib/events/event-rpc-errors')
    const out = safeErrorForLog({
      message:
        'invalid input: phone 0912345678 last5 54321 token 0123456789abcdef0123456789abcdef id 3f0c2a4e-1111-2222-3333-444455556666',
    })
    for (const secret of [
      '0912345678',
      '54321',
      '0123456789abcdef0123456789abcdef',
      '3f0c2a4e-1111-2222-3333-444455556666',
    ]) {
      expect(out.message).not.toContain(secret)
    }
    expect(out.code).toBeNull()
  })

  it('不是物件、沒有訊息也不會丟錯；訊息最多 300 字', async () => {
    const { safeErrorForLog } = await import('@/lib/events/event-rpc-errors')
    expect(safeErrorForLog(null)).toEqual({ code: null, message: '' })
    expect(safeErrorForLog('boom')).toEqual({ code: null, message: '' })
    expect(safeErrorForLog({ message: 'x'.repeat(500) }).message).toHaveLength(300)
  })
})
