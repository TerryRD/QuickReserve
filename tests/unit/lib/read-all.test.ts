// @vitest-environment node
// 共用的「分頁讀到底」與「id 分批」（src/lib/supabase/read-all.ts）：
//   - 1000 筆再讀一頁才停、1001 筆讀到第二頁、跨好幾頁讀到底
//   - id 每批最多 200 個，每批各自讀到底
//   - 任何一頁、任何一批失敗都丟錯，不回部分結果
import { describe, expect, it, vi } from 'vitest'
import {
  DB_PAGE_SIZE,
  IN_ID_CHUNK,
  chunkIds,
  readAllPages,
  readAllPagesByIdChunks,
} from '@/lib/supabase/read-all'

const range = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i)
const fail = (error: unknown) =>
  new Error(`讀取失敗：${String((error as { message?: string })?.message)}`)

/** 假資料庫：總共 total 筆，依 from/to 回對應的那一頁 */
function pagedSource(total: number) {
  const all = range(0, total)
  return vi.fn(async (from: number, to: number) => ({ data: all.slice(from, to + 1), error: null }))
}

describe('readAllPages', () => {
  it('不足 1000 筆：只讀一頁', async () => {
    const fetchPage = pagedSource(3)
    await expect(readAllPages(fetchPage, fail)).resolves.toEqual([0, 1, 2])
    expect(fetchPage.mock.calls).toEqual([[0, DB_PAGE_SIZE - 1]])
  })

  it('剛好 1000 筆：再讀一頁（0 筆）才停', async () => {
    const fetchPage = pagedSource(1000)
    const rows = await readAllPages(fetchPage, fail)
    expect(rows).toHaveLength(1000)
    expect(fetchPage.mock.calls).toEqual([
      [0, 999],
      [1000, 1999],
    ])
  })

  it('1001 筆：第 1001 筆在第二頁，沒有被截掉', async () => {
    const rows = await readAllPages(pagedSource(1001), fail)
    expect(rows).toHaveLength(1001)
    expect(rows.at(-1)).toBe(1000)
  })

  it('跨好幾頁（2500 筆）：讀三頁，順序不變', async () => {
    const fetchPage = pagedSource(2500)
    await expect(readAllPages(fetchPage, fail)).resolves.toEqual(range(0, 2500))
    expect(fetchPage).toHaveBeenCalledTimes(3)
  })

  it('第一頁或後面的頁失敗、或沒有資料：丟 onError 的錯誤，不回前幾頁', async () => {
    const boom = { message: 'boom' }
    await expect(readAllPages(async () => ({ data: null, error: boom }), fail)).rejects.toThrow(
      '讀取失敗：boom',
    )
    const second = vi
      .fn()
      .mockResolvedValueOnce({ data: range(0, 1000), error: null })
      .mockResolvedValueOnce({ data: null, error: boom })
    await expect(readAllPages(second, fail)).rejects.toThrow('讀取失敗：boom')
    // data 是 null 但沒有 error，也不可當成「沒有資料」
    await expect(readAllPages(async () => ({ data: null, error: null }), fail)).rejects.toThrow()
  })
})

describe('chunkIds', () => {
  it('每批最多 200 個，全部都在、順序不變', () => {
    const ids = range(0, 450)
    const chunks = chunkIds(ids)
    expect(chunks.map((c) => c.length)).toEqual([IN_ID_CHUNK, IN_ID_CHUNK, 50])
    expect(chunks.flat()).toEqual(ids)
  })

  it('200 個一批剛好、201 個兩批、空的回空陣列', () => {
    expect(chunkIds(range(0, 200))).toHaveLength(1)
    expect(chunkIds(range(0, 201)).map((c) => c.length)).toEqual([200, 1])
    expect(chunkIds([])).toEqual([])
  })

  it('每批個數不是正整數：丟錯', () => {
    expect(() => chunkIds([1], 0)).toThrow()
    expect(() => chunkIds([1], 1.5)).toThrow()
  })
})

describe('readAllPagesByIdChunks', () => {
  it('id 分批、每批讀到底、依批次順序合起來', async () => {
    const ids = range(0, 450)
    // 每個 id 5 筆；第一批 200×5=1000 筆剛好一頁 → 要再讀一頁
    const fetchPage = vi.fn(async (chunk: number[], from: number, to: number) => ({
      data: chunk.flatMap((id) => range(0, 5).map((k) => `${id}-${k}`)).slice(from, to + 1),
      error: null,
    }))
    const rows = await readAllPagesByIdChunks(ids, fetchPage, fail)
    expect(rows).toHaveLength(450 * 5)
    expect(rows[0]).toBe('0-0')
    expect(rows.at(-1)).toBe('449-4')
    const chunks = fetchPage.mock.calls.map((c) => c[0])
    expect(Math.max(...chunks.map((c) => c.length))).toBe(IN_ID_CHUNK)
    // 200、200 兩批各讀兩頁；50 那批一頁
    expect(fetchPage).toHaveBeenCalledTimes(5)
  })

  it('沒有 id：不查資料庫，回空陣列', async () => {
    const fetchPage = vi.fn()
    await expect(readAllPagesByIdChunks([], fetchPage, fail)).resolves.toEqual([])
    expect(fetchPage).not.toHaveBeenCalled()
  })

  it('第一批成功、第二批失敗：丟錯，不回第一批', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ data: [1, 2], error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'boom' } })
    await expect(readAllPagesByIdChunks(range(0, 201), fetchPage, fail)).rejects.toThrow(
      '讀取失敗：boom',
    )
  })
})
