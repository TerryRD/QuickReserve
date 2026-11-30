// src/lib/cron-budget.ts
// 排程路由的總時限：資料庫變慢時不無限等，沒做完的留給下一輪（各路由的工作都可以重做）。

export type CronBudget = {
  /** 還剩多少毫秒（不會小於 0） */
  remainingMs: () => number
  /** 時限到了沒 */
  expired: () => boolean
  /** 給查詢用的中止訊號：剩餘時間一到就放棄這句查詢 */
  signal: () => AbortSignal
}

export function createCronBudget(totalMs: number, now: () => number = Date.now): CronBudget {
  const startedAt = now()
  const remainingMs = () => Math.max(0, totalMs - (now() - startedAt))
  return {
    remainingMs,
    expired: () => remainingMs() <= 0,
    // 至少給 1 毫秒：AbortSignal.timeout(0) 的行為各環境不一致
    signal: () => AbortSignal.timeout(Math.max(1, remainingMs())),
  }
}

/** 等 promise 完成，最多等 ms 毫秒。超時回 timedOut: true（promise 本身不會被中止）。 */
export async function settleWithin<T>(
  promise: Promise<T>,
  ms: number,
): Promise<{ timedOut: false; value: T } | { timedOut: true }> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<{ timedOut: true }>((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true }), Math.max(0, ms))
  })
  try {
    return await Promise.race([
      promise.then((value) => ({ timedOut: false as const, value })),
      timeout,
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
