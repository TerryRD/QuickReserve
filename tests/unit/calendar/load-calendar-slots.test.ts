// @vitest-environment node
// 教練端行事曆的時段與預約讀取（load-calendar-slots.ts）：
//   - 資料庫一次最多回 1000 筆：剛好 1000 筆要再讀一頁、1001 筆要讀到第二頁、跨好幾頁要讀到底
//   - 預約那一查把時段 id 分批（每批 200 個），每一批各自分頁讀到底
//   - 任何一頁失敗都丟錯，不回部分或空的結果
// 不連任何資料庫：連線換成假的。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase/types'
import { fakeAdmin, fakeBuilder, type FakeBuilder } from '../helpers/fake-supabase'

vi.mock('server-only', () => ({}))

import {
  CALENDAR_PAGE_SIZE,
  SLOT_ID_CHUNK,
  loadCalendarSlots,
  loadSlotBookingRows,
} from '@/app/(tenant)/calendar/load-calendar-slots'

type AnyClient = SupabaseClient<Database>
type Builder = FakeBuilder & Record<'order' | 'range', ReturnType<typeof vi.fn>>

const DB_ERROR = { message: 'boom', code: 'XX000' }
const FROM = new Date('2026-11-29T16:00:00.000Z')
const TO = new Date('2027-01-10T16:00:00.000Z')

function slotRow(i: number) {
  return {
    id: `slot-${i}`,
    start_at: '2026-12-02T04:00:00.000Z',
    end_at: '2026-12-02T05:00:00.000Z',
    status: 'available',
    member_id: 'm1',
    service_id: 'svc-1',
    formed_at: null,
    services: { name: '團班', max_capacity: 8, min_attendance: 2, cancel_deadline_hours: 24 },
  }
}

function bookingRow(i: number, slotId = 'slot-0') {
  return {
    id: `b-${i}`,
    slot_id: slotId,
    status: 'confirmed',
    cancel_category: null,
    cancel_deadline_at: null,
    customers: { display_name: `學員${i}` },
  }
}

const rowsOf = <T>(make: (i: number) => T, from: number, n: number) =>
  Array.from({ length: n }, (_, i) => make(from + i))

/**
 * 每次 from(table) 依序回 results 的下一個結果；results 也可以是「依這次的 builder 決定結果」的函式
 * （預約那一查依帶進來的時段 id 與 range 回資料）。記下每一次的 builder。
 */
function pagedClient(table: string, results: unknown[] | ((b: Builder) => unknown)) {
  const builders: Builder[] = []
  let n = 0
  const client = fakeAdmin({
    [table]: () => {
      const result =
        typeof results === 'function'
          ? () => (results as (b: Builder) => unknown)(b)
          : (results[n++] ?? { data: [], error: null })
      const b = fakeBuilder(result) as Builder
      b.order = vi.fn(() => b)
      b.range = vi.fn(() => b)
      builders.push(b)
      return b
    },
  })
  return { client, builders }
}

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('loadCalendarSlots：時段分頁讀到底', () => {
  it('不足 1000 個：只讀一頁；條件、排序、範圍都帶對', async () => {
    const { client, builders } = pagedClient('availability_slots', [
      { data: rowsOf(slotRow, 0, 3), error: null },
    ])
    const slots = await loadCalendarSlots({
      supabase: client as unknown as AnyClient,
      memberIds: ['m1', 'm2'],
      from: FROM,
      to: TO,
    })
    expect(slots).toHaveLength(3)
    expect(builders).toHaveLength(1)
    const b = builders[0]!
    expect(b.in).toHaveBeenCalledWith('member_id', ['m1', 'm2'])
    expect(b.gte).toHaveBeenCalledWith('start_at', FROM.toISOString())
    expect(b.lt).toHaveBeenCalledWith('start_at', TO.toISOString())
    // 排序要穩定（最後用 id），分頁之間才不會重複或漏掉
    expect(b.order.mock.calls).toEqual([['start_at'], ['id']])
    expect(b.range).toHaveBeenCalledWith(0, CALENDAR_PAGE_SIZE - 1)
  })

  it('剛好 1000 個：再讀一頁（0 筆）才停，1000 個都在', async () => {
    const { client, builders } = pagedClient('availability_slots', [
      { data: rowsOf(slotRow, 0, 1000), error: null },
      { data: [], error: null },
    ])
    const slots = await loadCalendarSlots({
      supabase: client as unknown as AnyClient,
      memberIds: ['m1'],
      from: FROM,
      to: TO,
    })
    expect(slots).toHaveLength(1000)
    expect(builders).toHaveLength(2)
    expect(builders[1]!.range).toHaveBeenCalledWith(1000, 1999)
  })

  it('1001 個：第 1001 個在第二頁，沒有被截掉', async () => {
    const { client, builders } = pagedClient('availability_slots', [
      { data: rowsOf(slotRow, 0, 1000), error: null },
      { data: rowsOf(slotRow, 1000, 1), error: null },
    ])
    const slots = await loadCalendarSlots({
      supabase: client as unknown as AnyClient,
      memberIds: ['m1'],
      from: FROM,
      to: TO,
    })
    expect(slots).toHaveLength(1001)
    expect(slots.at(-1)!.id).toBe('slot-1000')
    expect(builders).toHaveLength(2)
  })

  it('跨好幾頁（2500 個）：讀三頁，順序不變', async () => {
    const { client, builders } = pagedClient('availability_slots', [
      { data: rowsOf(slotRow, 0, 1000), error: null },
      { data: rowsOf(slotRow, 1000, 1000), error: null },
      { data: rowsOf(slotRow, 2000, 500), error: null },
    ])
    const slots = await loadCalendarSlots({
      supabase: client as unknown as AnyClient,
      memberIds: ['m1'],
      from: FROM,
      to: TO,
    })
    expect(slots.map((s) => s.id)).toEqual(rowsOf((i) => `slot-${i}`, 0, 2500))
    expect(builders.map((b) => b.range.mock.calls[0])).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ])
  })

  it('沒有成員：不查資料庫，回空陣列', async () => {
    const { client } = pagedClient('availability_slots', [])
    await expect(
      loadCalendarSlots({
        supabase: client as unknown as AnyClient,
        memberIds: [],
        from: FROM,
        to: TO,
      }),
    ).resolves.toEqual([])
    expect(client.from).not.toHaveBeenCalled()
  })

  it('第一頁或後面的頁失敗：都丟「讀取時段失敗」，不回前幾頁', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const first = pagedClient('availability_slots', [{ data: null, error: DB_ERROR }])
    await expect(
      loadCalendarSlots({
        supabase: first.client as unknown as AnyClient,
        memberIds: ['m1'],
        from: FROM,
        to: TO,
      }),
    ).rejects.toThrow('讀取時段失敗')

    const second = pagedClient('availability_slots', [
      { data: rowsOf(slotRow, 0, 1000), error: null },
      { data: null, error: DB_ERROR },
    ])
    await expect(
      loadCalendarSlots({
        supabase: second.client as unknown as AnyClient,
        memberIds: ['m1'],
        from: FROM,
        to: TO,
      }),
    ).rejects.toThrow('讀取時段失敗')
  })
})

describe('loadSlotBookingRows：預約依時段 id 分批、每批分頁讀到底', () => {
  it('不足 1000 筆：只讀一頁；欄位整理成名單要用的樣子，排序穩定', async () => {
    const { client, builders } = pagedClient('bookings', [
      { data: rowsOf(bookingRow, 0, 2), error: null },
    ])
    const rows = await loadSlotBookingRows({
      supabase: client as unknown as AnyClient,
      slotIds: ['slot-0'],
    })
    expect(rows).toEqual([
      {
        id: 'b-0',
        slot_id: 'slot-0',
        status: 'confirmed',
        cancel_category: null,
        cancel_deadline_at: null,
        customerName: '學員0',
      },
      {
        id: 'b-1',
        slot_id: 'slot-0',
        status: 'confirmed',
        cancel_category: null,
        cancel_deadline_at: null,
        customerName: '學員1',
      },
    ])
    const b = builders[0]!
    expect(b.in).toHaveBeenCalledWith('slot_id', ['slot-0'])
    expect(b.order.mock.calls).toEqual([['created_at'], ['id']])
    // 所有狀態都要（含已取消的），不可以加狀態條件
    expect(b.eq).not.toHaveBeenCalled()
    expect(b.neq).not.toHaveBeenCalled()
    expect(b.not).not.toHaveBeenCalled()
  })

  it('剛好 1000 筆：再讀一頁才停，1000 筆都在', async () => {
    const { client, builders } = pagedClient('bookings', [
      { data: rowsOf(bookingRow, 0, 1000), error: null },
      { data: [], error: null },
    ])
    const rows = await loadSlotBookingRows({
      supabase: client as unknown as AnyClient,
      slotIds: ['slot-0'],
    })
    expect(rows).toHaveLength(1000)
    expect(builders).toHaveLength(2)
  })

  it('1001 筆：最新建立的第 1001 筆沒有被截掉', async () => {
    const { client } = pagedClient('bookings', [
      { data: rowsOf(bookingRow, 0, 1000), error: null },
      { data: rowsOf(bookingRow, 1000, 1), error: null },
    ])
    const rows = await loadSlotBookingRows({
      supabase: client as unknown as AnyClient,
      slotIds: ['slot-0'],
    })
    expect(rows).toHaveLength(1001)
    expect(rows.at(-1)!.id).toBe('b-1000')
  })

  it('時段上千個：時段 id 每批最多 200 個，每批各自讀到底，全部合起來', async () => {
    const slotIds = rowsOf((i) => `slot-${i}`, 0, 450) // 3 批：200、200、50
    // 假資料庫：每個時段 5 筆預約，依這次帶的時段 id 與 range 回資料（第一批 1000 筆 → 要讀第二頁）
    const { client, builders } = pagedClient('bookings', (b) => {
      const ids = b.in.mock.calls[0]![1] as string[]
      const [from, to] = b.range.mock.calls[0]! as [number, number]
      const all = ids.flatMap((id) => rowsOf((i) => bookingRow(i, id), 0, 5))
      return { data: all.slice(from, to + 1), error: null }
    })
    const rows = await loadSlotBookingRows({ supabase: client as unknown as AnyClient, slotIds })

    expect(rows).toHaveLength(450 * 5)
    const chunks = builders.map((b) => b.in.mock.calls[0]![1] as string[])
    expect(Math.max(...chunks.map((c) => c.length))).toBe(SLOT_ID_CHUNK)
    expect(new Set(chunks.flat())).toEqual(new Set(slotIds))
    // 第一批 200 個時段 × 5 筆＝1000 筆，剛好一頁 → 要再讀一頁；第二批同；第三批 250 筆一頁
    expect(builders).toHaveLength(5)
    // 每個時段的 5 筆都在，而且同一個時段的順序不變（名單順序）
    for (const id of ['slot-0', 'slot-199', 'slot-200', 'slot-449']) {
      expect(rows.filter((r) => r.slot_id === id).map((r) => r.id)).toEqual([
        'b-0',
        'b-1',
        'b-2',
        'b-3',
        'b-4',
      ])
    }
  })

  it('沒有時段：不查資料庫，回空陣列', async () => {
    const { client } = pagedClient('bookings', [])
    await expect(
      loadSlotBookingRows({ supabase: client as unknown as AnyClient, slotIds: [] }),
    ).resolves.toEqual([])
    expect(client.from).not.toHaveBeenCalled()
  })

  it('任何一頁、任何一批失敗：丟「讀取預約失敗」，不回前面讀到的', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const secondPage = pagedClient('bookings', [
      { data: rowsOf(bookingRow, 0, 1000), error: null },
      { data: null, error: DB_ERROR },
    ])
    await expect(
      loadSlotBookingRows({
        supabase: secondPage.client as unknown as AnyClient,
        slotIds: ['slot-0'],
      }),
    ).rejects.toThrow('讀取預約失敗')

    // 第一批成功、第二批失敗
    const secondChunk = pagedClient('bookings', [
      { data: rowsOf(bookingRow, 0, 3), error: null },
      { data: null, error: DB_ERROR },
    ])
    await expect(
      loadSlotBookingRows({
        supabase: secondChunk.client as unknown as AnyClient,
        slotIds: rowsOf((i) => `slot-${i}`, 0, 201),
      }),
    ).rejects.toThrow('讀取預約失敗')
  })
})
