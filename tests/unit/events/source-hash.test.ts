// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// server-only 沒裝在 node_modules（由 Next 在建置時處理），測試環境解析不到
vi.mock('server-only', () => ({}))

import { clientIpFromHeaders, signupSourceHash } from '@/lib/events/source-hash'

const ORIGINAL = process.env.CRON_SECRET

describe('signupSourceHash', () => {
  beforeEach(() => {
    process.env.CRON_SECRET = 'test-secret-for-unit-test'
  })
  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = ORIGINAL
  })

  it('沒有密鑰時丟錯，不可用空字串頂替', () => {
    delete process.env.CRON_SECRET
    expect(() => signupSourceHash('1.2.3.4', 'event-1')).toThrow()
    process.env.CRON_SECRET = ''
    expect(() => signupSourceHash('1.2.3.4', 'event-1')).toThrow()
    process.env.CRON_SECRET = '   '
    expect(() => signupSourceHash('1.2.3.4', 'event-1')).toThrow()
  })

  it('同樣輸入同樣輸出', () => {
    expect(signupSourceHash('1.2.3.4', 'event-1')).toBe(signupSourceHash('1.2.3.4', 'event-1'))
  })

  it('不同活動、不同位址、不同密鑰的輸出都不同', () => {
    const a = signupSourceHash('1.2.3.4', 'event-1')
    expect(signupSourceHash('1.2.3.4', 'event-2')).not.toBe(a)
    expect(signupSourceHash('1.2.3.5', 'event-1')).not.toBe(a)
    process.env.CRON_SECRET = 'another-secret'
    expect(signupSourceHash('1.2.3.4', 'event-1')).not.toBe(a)
  })

  it('輸出是 64 個十六進位字元，不含原始位址與活動 id', () => {
    const h = signupSourceHash('203.0.113.9', 'event-abc')
    expect(h).toMatch(/^[0-9a-f]{64}$/)
    expect(h).not.toContain('203.0.113.9')
    expect(h).not.toContain('event-abc')
  })
})

describe('clientIpFromHeaders', () => {
  it('取 x-forwarded-for 的第一段', () => {
    const h = new Headers({ 'x-forwarded-for': ' 203.0.113.9 , 10.0.0.1', 'x-real-ip': '1.1.1.1' })
    expect(clientIpFromHeaders(h)).toBe('203.0.113.9')
  })

  it('沒有 x-forwarded-for 改看 x-real-ip', () => {
    expect(clientIpFromHeaders(new Headers({ 'x-real-ip': ' 1.1.1.1 ' }))).toBe('1.1.1.1')
  })

  it('x-forwarded-for 是空的也改看 x-real-ip', () => {
    expect(
      clientIpFromHeaders(new Headers({ 'x-forwarded-for': ' , ', 'x-real-ip': '1.1.1.1' })),
    ).toBe('1.1.1.1')
  })

  it('都沒有回 null', () => {
    expect(clientIpFromHeaders(new Headers())).toBeNull()
  })
})
