// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCronBudget, settleWithin } from '@/lib/cron-budget'

describe('createCronBudget', () => {
  it('剩餘時間隨時間減少，到了就算超時，不會變負數', () => {
    let t = 1_000
    const budget = createCronBudget(500, () => t)
    expect(budget.remainingMs()).toBe(500)
    expect(budget.expired()).toBe(false)
    t = 1_499
    expect(budget.remainingMs()).toBe(1)
    expect(budget.expired()).toBe(false)
    t = 1_500
    expect(budget.remainingMs()).toBe(0)
    expect(budget.expired()).toBe(true)
    t = 9_999
    expect(budget.remainingMs()).toBe(0)
  })

  it('時限到了之後仍然給得出中止訊號', () => {
    let t = 0
    const budget = createCronBudget(10, () => t)
    t = 100
    expect(budget.signal()).toBeInstanceOf(AbortSignal)
  })
})

describe('settleWithin', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('時限內完成 → 回結果', async () => {
    expect(await settleWithin(Promise.resolve(7), 1_000)).toEqual({ timedOut: false, value: 7 })
  })

  it('超過時限 → 回 timedOut', async () => {
    vi.useFakeTimers()
    const never = new Promise<void>(() => {})
    const result = settleWithin(never, 1_000)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await result).toEqual({ timedOut: true })
  })

  it('剩餘時間是 0 → 立刻超時', async () => {
    vi.useFakeTimers()
    const result = settleWithin(new Promise<void>(() => {}), 0)
    await vi.advanceTimersByTimeAsync(0)
    expect(await result).toEqual({ timedOut: true })
  })
})
