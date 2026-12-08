// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { assertServiceInTenant } from '@/lib/service-ownership'

/**
 * assertServiceInTenant：新增時段、重複規則、建立或修改方案前，確認服務屬於這個教練團隊。
 * 查不到、屬於別的團隊 → SERVICE_NOT_FOUND（白話「服務不存在」）；
 * 查詢失敗 → SERVICE_CHECK_FAILED，擋下而不是當成通過，訊息不含資料庫原文。
 */
const TENANT = '33333333-3333-4333-8333-333333333333'
const OTHER = '44444444-4444-4444-8444-444444444444'
const SERVICE = '22222222-2222-4222-8222-222222222222'

function client(result: { data: unknown; error: { message: string } | null }) {
  const maybeSingle = vi.fn(async () => result)
  const eq = vi.fn(() => ({ maybeSingle }))
  const select = vi.fn(() => ({ eq }))
  const from = vi.fn(() => ({ select }))
  return { from, select, eq }
}

type Arg = Parameters<typeof assertServiceInTenant>[0]

describe('assertServiceInTenant', () => {
  it('服務屬於這個團隊 → 通過；查的是 services 這一筆', async () => {
    const c = client({ data: { id: SERVICE, tenant_id: TENANT }, error: null })
    await expect(
      assertServiceInTenant(c as unknown as Arg, SERVICE, TENANT),
    ).resolves.toBeUndefined()
    expect(c.from).toHaveBeenCalledWith('services')
    expect(c.eq).toHaveBeenCalledWith('id', SERVICE)
  })

  it('服務屬於別的團隊 → 服務不存在', async () => {
    const c = client({ data: { id: SERVICE, tenant_id: OTHER }, error: null })
    await expect(assertServiceInTenant(c as unknown as Arg, SERVICE, TENANT)).rejects.toMatchObject(
      {
        code: 'SERVICE_NOT_FOUND',
        message: '服務不存在',
      },
    )
  })

  it('查不到服務 → 服務不存在', async () => {
    const c = client({ data: null, error: null })
    await expect(assertServiceInTenant(c as unknown as Arg, SERVICE, TENANT)).rejects.toMatchObject(
      {
        code: 'SERVICE_NOT_FOUND',
      },
    )
  })

  it('查詢失敗 → 擋下，不當成通過，訊息不含資料庫原文', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const c = client({ data: null, error: { message: 'connection reset' } })
    const p = assertServiceInTenant(c as unknown as Arg, SERVICE, TENANT)
    await expect(p).rejects.toMatchObject({ code: 'SERVICE_CHECK_FAILED' })
    await expect(p).rejects.not.toMatchObject({ message: expect.stringContaining('connection') })
  })
})
