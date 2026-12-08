// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PURCHASE_ERROR_MESSAGE, toPurchaseAppError } from '@/lib/purchase-guard-errors'

/**
 * 購買寫入錯誤轉白話：資料庫那一道（20261207100000）擋下的三個代碼，以及其他錯誤，
 * 都不把錯誤代碼或資料庫原文顯示給使用者。
 */
const GUARD = ['SERVICE_TENANT_MISMATCH', 'PACKAGE_MISMATCH', 'PURCHASE_REQUEST_INVALID']
const pgError = (code: string) => ({ message: code, code: 'P0001' })

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('toPurchaseAppError：核准', () => {
  it.each(GUARD)('%s → 告訴 Owner 無法核准、請按拒絕', (code) => {
    const e = toPurchaseAppError('approve', pgError(code))
    expect(e.code).toBe('PURCHASE_NOT_APPROVABLE')
    expect(e.message).toBe(PURCHASE_ERROR_MESSAGE.approveMismatch)
    expect(e.message).toContain('請按「拒絕」')
    expect(e.message).not.toMatch(/[A-Z_]{5,}/)
  })

  it('其他錯誤 → 固定白話，不帶原文，原文記在伺服器紀錄', () => {
    const e = toPurchaseAppError('approve', { message: 'new row violates row-level security' })
    expect(e.code).toBe('APPROVE_FAILED')
    expect(e.message).toBe(PURCHASE_ERROR_MESSAGE.approveFailed)
    expect(e.message).not.toContain('row-level')
    expect(console.error).toHaveBeenCalled()
  })
})

describe('toPurchaseAppError：學員送審', () => {
  it.each(GUARD)('%s → 方案目前無法申請', (code) => {
    const e = toPurchaseAppError('request', pgError(code))
    expect(e.code).toBe('PURCHASE_REQUEST_INVALID')
    expect(e.message).toBe(PURCHASE_ERROR_MESSAGE.requestInvalid)
  })

  it('其他錯誤或沒有錯誤內容 → 送出失敗的白話', () => {
    expect(toPurchaseAppError('request', { message: 'boom' }).message).toBe(
      PURCHASE_ERROR_MESSAGE.requestFailed,
    )
    expect(toPurchaseAppError('request', null).message).toBe(PURCHASE_ERROR_MESSAGE.requestFailed)
  })
})

describe('toPurchaseAppError：拒絕', () => {
  it('任何錯誤 → 拒絕失敗的白話，不帶原文', () => {
    const e = toPurchaseAppError('reject', { message: 'connection reset' })
    expect(e.code).toBe('REJECT_FAILED')
    expect(e.message).toBe(PURCHASE_ERROR_MESSAGE.rejectFailed)
  })
})
