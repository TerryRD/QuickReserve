// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { rosterSignup } from './fixtures'

/**
 * 卡片上的一行說明（示意圖 E8、E8c）：顯示是誰轉成正式報名、哪位教練取消的。
 *   - 拿得到名字：「由候補轉入（王教練 12/18 10:30）」「王教練 12/18 10:30 取消」
 *   - 拿不到名字：「由候補轉入（12/18 10:30）」「教練 12/18 10:30 取消」
 *   - 報名者自己取消、活動取消：不顯示成某位教練
 */
// 動作鈕是瀏覽器端元件（會連到伺服器動作），這裡只測說明文字
vi.mock('@/app/(tenant)/events/[eventId]/_components/signup-actions', () => ({
  SignupActions: () => null,
}))

const AT = '2026-12-18T02:30:00.000Z' // 台灣時間 12/18 10:30
const FUTURE = '2026-12-20T02:30:00.000Z' // 台灣時間 12/20 10:30

async function detail(over: Parameters<typeof rosterSignup>[0]) {
  const { detailLine } = await import('@/app/(tenant)/events/[eventId]/_components/signup-card')
  return detailLine(rosterSignup(over))
}

describe('由候補轉入', () => {
  it('知道是誰轉的：寫出名字', async () => {
    expect(
      await detail({
        status: 'awaiting_transfer',
        holdExpiresAt: FUTURE,
        promotedAt: AT,
        promotedByName: '王教練',
      }),
    ).toContain('由候補轉入（王教練 12/18 10:30）')
  })

  it('查不到是誰：只寫時間', async () => {
    expect(
      await detail({
        status: 'registered',
        paymentMethod: 'free',
        promotedAt: AT,
        promotedByName: null,
      }),
    ).toBe('由候補轉入（12/18 10:30）')
  })
})

describe('已取消', () => {
  const cancelled = { status: 'cancelled' as const, cancelledAt: AT, cancelReason: '本人來電' }

  it('教練取消、知道是誰：「王教練 12/18 10:30 取消」', async () => {
    expect(await detail({ ...cancelled, cancelledBy: 'tenant', cancelledByName: '王教練' })).toBe(
      '原因：本人來電・王教練 12/18 10:30 取消',
    )
  })

  it('教練取消、查不到是誰：「教練 12/18 10:30 取消」', async () => {
    expect(await detail({ ...cancelled, cancelledBy: 'tenant', cancelledByName: null })).toBe(
      '原因：本人來電・教練 12/18 10:30 取消',
    )
  })

  it('活動取消：照舊寫「活動取消」，不寫教練名字', async () => {
    const line = await detail({ ...cancelled, cancelledBy: 'event', cancelledByName: '王教練' })
    expect(line).toBe('原因：本人來電・12/18 10:30 活動取消')
  })

  it('報名者自己取消：不顯示成教練', async () => {
    const line = await detail({ ...cancelled, cancelledBy: 'self', cancelledByName: null })
    expect(line).toBe('報名者自己取消（還沒付款，沒有退款紀錄）')
    expect(line).not.toContain('教練')
  })
})
