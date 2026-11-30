import { vi } from 'vitest'

type Result = unknown | (() => unknown | Promise<unknown>)

const CHAIN_METHODS = [
  'select',
  'eq',
  'neq',
  'is',
  'in',
  'not',
  'gte',
  'lte',
  'lt',
  'abortSignal',
] as const

export type FakeBuilder = Record<(typeof CHAIN_METHODS)[number], ReturnType<typeof vi.fn>> & {
  then: Promise<unknown>['then']
}

/** 可以一路串接、最後 await 拿到結果的假查詢。result 給函式時，每次 await 才計算（可丟例外、可延遲）。 */
export function fakeBuilder(result: Result): FakeBuilder {
  const b = {} as FakeBuilder
  for (const m of CHAIN_METHODS) b[m] = vi.fn(() => b)
  b.then = ((onFulfilled, onRejected) =>
    Promise.resolve()
      .then(() => (typeof result === 'function' ? (result as () => unknown)() : result))
      .then(onFulfilled, onRejected)) as Promise<unknown>['then']
  return b
}

/**
 * 假的最高權限連線。tables／rpcs 的值是「每次呼叫回一個假查詢」的函式，
 * 回傳的 from、rpc 是 vi.fn，可檢查被呼叫幾次、帶什麼參數。
 */
export function fakeAdmin(
  tables: Record<string, () => FakeBuilder>,
  rpcs: Record<string, () => FakeBuilder> = {},
) {
  return {
    from: vi.fn((table: string) => {
      const make = tables[table]
      if (!make) throw new Error(`測試沒有準備資料表 ${table}`)
      return make()
    }),
    rpc: vi.fn((name: string, _args?: unknown) => {
      const make = rpcs[name]
      if (!make) throw new Error(`測試沒有準備函式 ${name}`)
      return make()
    }),
  }
}
