// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { rejectUnauthorizedCron } from '@/lib/cron-auth'

/**
 * 排程路由的密鑰檢查：沒設密鑰時一律拒絕（fail-closed），
 * 避免有人帶「Bearer undefined」就能觸發排程。
 */
function req(authorization?: string): Request {
  const headers = new Headers()
  if (authorization !== undefined) headers.set('authorization', authorization)
  return new Request('http://localhost/api/cron/test', { headers })
}

function expect401(res: Response | null) {
  expect(res).not.toBeNull()
  expect(res!.status).toBe(401)
}

describe('rejectUnauthorizedCron', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  describe('沒設 CRON_SECRET', () => {
    it.each([
      ['Bearer undefined'],
      ['Bearer '],
      ['Bearer'],
      ['Bearer some-guess'],
    ])('帶 %j → 401', (header) => {
      vi.stubEnv('CRON_SECRET', undefined)
      expect(process.env.CRON_SECRET).toBeUndefined()
      expect401(rejectUnauthorizedCron(req(header)))
    })

    it('沒帶標頭 → 401', () => {
      vi.stubEnv('CRON_SECRET', undefined)
      expect401(rejectUnauthorizedCron(req()))
    })
  })

  describe('CRON_SECRET 是空字串', () => {
    it.each([['Bearer '], ['Bearer'], ['Bearer undefined']])('帶 %j → 401', (header) => {
      vi.stubEnv('CRON_SECRET', '')
      expect401(rejectUnauthorizedCron(req(header)))
    })
  })

  describe('CRON_SECRET 只有空白', () => {
    it.each([['Bearer    '], ['Bearer '], ['Bearer undefined']])('帶 %j → 401', (header) => {
      vi.stubEnv('CRON_SECRET', '   ')
      expect401(rejectUnauthorizedCron(req(header)))
    })
  })

  describe('有設 CRON_SECRET', () => {
    it('帶對 → 通過（回 null）', () => {
      vi.stubEnv('CRON_SECRET', 's3cret')
      expect(rejectUnauthorizedCron(req('Bearer s3cret'))).toBeNull()
    })

    it.each([
      ['Bearer wrong'],
      ['Bearer undefined'],
      ['Bearer s3cret-extra'],
      ['bearer s3cret'],
      ['s3cret'],
      ['Bearer '],
    ])('帶錯 %j → 401', (header) => {
      vi.stubEnv('CRON_SECRET', 's3cret')
      expect401(rejectUnauthorizedCron(req(header)))
    })

    it('沒帶標頭 → 401', () => {
      vi.stubEnv('CRON_SECRET', 's3cret')
      expect401(rejectUnauthorizedCron(req()))
    })

    it('每次呼叫才讀環境變數（換密鑰後立即生效）', () => {
      vi.stubEnv('CRON_SECRET', 'first')
      expect(rejectUnauthorizedCron(req('Bearer first'))).toBeNull()
      vi.stubEnv('CRON_SECRET', 'second')
      expect401(rejectUnauthorizedCron(req('Bearer first')))
      expect(rejectUnauthorizedCron(req('Bearer second'))).toBeNull()
    })
  })
})
