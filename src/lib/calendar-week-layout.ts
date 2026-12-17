// 行事曆週檢視的排法（照 Google 日曆）：不含畫面的純函式。
// 輸入是通用項目（時段、活動都只是一種項目），輸出每個方塊的位置、並排欄位、收起來的「+N」與最上面一列。
// 日期與時間一律換成台灣時間計算，不受執行環境時區影響（規格 §13.2）。

import { taipeiDayStart } from '@/lib/taipei-time'

export type WeekLayoutItem = {
  id: string
  startAt: string | Date
  endAt: string | Date
  /** 順位，數字小的優先留在畫面上 */
  rank: number
}

export const WEEK_LAYOUT_DEFAULTS = {
  /** 同一個時間最多並排幾個（規格 §13.2：2 個，要調只改這裡） */
  maxColumns: 2,
  /** 短於這個長度的至少畫這麼高（分鐘），才放得下兩行字 */
  minBlockMinutes: 30,
  /** 預設顯示的整點範圍 */
  startHour: 8,
  endHour: 22,
}

/** 挑選順序：活動 → 自己的時段（有預約的在前）→ 其他教練 */
export const WEEK_RANK = { event: 0, ownBooked: 1, own: 2, other: 3 } as const

export type WeekLayoutOptions = {
  /** 台灣 dateKey，連續的日期 */
  days: string[]
  maxColumns?: number
  minBlockMinutes?: number
  startHour?: number
  endHour?: number
}

/** 放在最上面那一列的項目（長度 ≥ 24 小時） */
export type WeekAllDayBlock = {
  id: string
  /** 夾在 days 範圍內的欄位索引（含） */
  startIndex: number
  endIndex: number
  /** 第幾列，日期重疊的分到不同列 */
  lane: number
}

/** 時間格裡的方塊 */
export type WeekTimeBlock = {
  id: string
  /** 當天 00:00 起算的分鐘 */
  startMin: number
  /** 畫出來的結束（已套最小高度，最多 1440） */
  endMin: number
  column: number
  /** 這一群並排幾欄 */
  columns: number
  /** 這一群右邊要留位置給「+N」 */
  hasMore: boolean
}

/** 「+N」小方塊 */
export type WeekMoreBlock = {
  startMin: number
  endMin: number
  /** 被收起來的項目 */
  hiddenIds: string[]
  /** 那段時間重疊的全部項目（含已顯示的），依（順位、開始、輸入順序）排序 */
  itemIds: string[]
}

export type WeekLayoutDay = {
  dateKey: string
  blocks: WeekTimeBlock[]
  more: WeekMoreBlock[]
}

export type WeekLayout = {
  startHour: number
  endHour: number
  allDay: WeekAllDayBlock[]
  days: WeekLayoutDay[]
}

const DAY_MS = 86400000
const MINUTE_MS = 60000
const DAY_MINUTES = 1440

/** 某一天時間格裡的一段（跨過午夜的項目會切成兩段，id 相同） */
type Segment = {
  id: string
  rank: number
  /** 輸入順序，最後的比較鍵 */
  order: number
  startMin: number
  endMin: number
}

const toMs = (v: string | Date) => (typeof v === 'string' ? new Date(v) : v).getTime()

/** 依（順位、開始、輸入順序）排序 */
function byPriority(a: Segment, b: Segment): number {
  return a.rank - b.rank || a.startMin - b.startMin || a.order - b.order
}

const overlaps = (
  a: { startMin: number; endMin: number },
  b: { startMin: number; endMin: number },
) => a.startMin < b.endMin && b.startMin < a.endMin

export function layoutWeek(items: WeekLayoutItem[], opts: WeekLayoutOptions): WeekLayout {
  const maxColumns = Math.max(1, opts.maxColumns ?? WEEK_LAYOUT_DEFAULTS.maxColumns)
  const minBlock = opts.minBlockMinutes ?? WEEK_LAYOUT_DEFAULTS.minBlockMinutes
  let startHour = opts.startHour ?? WEEK_LAYOUT_DEFAULTS.startHour
  let endHour = opts.endHour ?? WEEK_LAYOUT_DEFAULTS.endHour
  const dayCount = opts.days.length

  const result: WeekLayout = {
    startHour,
    endHour,
    allDay: [],
    days: opts.days.map((dateKey) => ({ dateKey, blocks: [], more: [] })),
  }
  if (dayCount === 0) return result

  // days 是連續的台灣日期；台灣沒有日光節約，一天固定 24 小時
  const rangeStart = taipeiDayStart(opts.days[0]!).getTime()
  const rangeEnd = rangeStart + dayCount * DAY_MS

  const segmentsByDay: Segment[][] = opts.days.map(() => [])
  const allDayItems: {
    id: string
    rank: number
    order: number
    startMs: number
    startIndex: number
    endIndex: number
  }[] = []

  items.forEach((item, order) => {
    const startMs = toMs(item.startAt)
    const endMs = Math.max(startMs, toMs(item.endAt))
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) return

    if (endMs - startMs >= DAY_MS) {
      // 長度 ≥ 24 小時 → 最上面一列；超出範圍的部分夾掉
      if (endMs <= rangeStart || startMs >= rangeEnd) return
      const startIndex = Math.floor((Math.max(startMs, rangeStart) - rangeStart) / DAY_MS)
      // 結束剛好在某天 00:00 時算前一天，所以用「結束前 1 毫秒」所在的那一天
      const endIndex = Math.floor((Math.min(endMs, rangeEnd) - 1 - rangeStart) / DAY_MS)
      allDayItems.push({ id: item.id, rank: item.rank, order, startMs, startIndex, endIndex })
      return
    }

    // 短於 24 小時：最多跨過一次午夜，切成兩段分別畫在兩天
    const dayIndex = Math.floor((startMs - rangeStart) / DAY_MS)
    const dayStart = rangeStart + dayIndex * DAY_MS
    const startMin = (startMs - dayStart) / MINUTE_MS
    const endMinRaw = (endMs - dayStart) / MINUTE_MS
    const pushSegment = (index: number, s: number, e: number) => {
      if (index < 0 || index >= dayCount) return // 超出 days 範圍的部分丟掉
      segmentsByDay[index]!.push({
        id: item.id,
        rank: item.rank,
        order,
        startMin: s,
        // 至少畫 minBlock 高，但不超出當天
        endMin: Math.min(DAY_MINUTES, Math.max(e, s + minBlock)),
      })
    }
    if (endMinRaw <= DAY_MINUTES) {
      // 結束剛好在隔天 00:00 算當天（endMin = 1440），不算跨天
      pushSegment(dayIndex, startMin, endMinRaw)
    } else {
      pushSegment(dayIndex, startMin, DAY_MINUTES)
      pushSegment(dayIndex + 1, 0, endMinRaw - DAY_MINUTES)
    }
  })

  // 顯示的整點範圍：有更早開始或（畫出來）更晚結束的就往外擴到那個整點
  for (const segs of segmentsByDay) {
    for (const s of segs) {
      startHour = Math.min(startHour, Math.floor(s.startMin / 60))
      endHour = Math.max(endHour, Math.ceil(s.endMin / 60))
    }
  }
  result.startHour = Math.max(0, startHour)
  result.endHour = Math.min(24, endHour)

  segmentsByDay.forEach((segs, dayIndex) => {
    const day = result.days[dayIndex]!
    // 依畫出來的開始排序，切出「互相（直接或間接）重疊」的群
    const sorted = segs.slice().sort((a, b) => a.startMin - b.startMin || byPriority(a, b))
    const groups: Segment[][] = []
    let groupEnd = -1
    for (const s of sorted) {
      const last = groups[groups.length - 1]
      if (last && s.startMin < groupEnd) {
        last.push(s)
        groupEnd = Math.max(groupEnd, s.endMin)
      } else {
        groups.push([s])
        groupEnd = s.endMin
      }
    }

    for (const group of groups) {
      const ordered = group.slice().sort(byPriority)
      const columnsUsed: Segment[][] = []
      const placed: { seg: Segment; column: number }[] = []
      const hidden: Segment[] = []
      for (const seg of ordered) {
        let column = -1
        for (let c = 0; c < maxColumns; c++) {
          const col = columnsUsed[c] ?? []
          if (!col.some((p) => overlaps(p, seg))) {
            column = c
            break
          }
        }
        if (column < 0) {
          hidden.push(seg)
          continue
        }
        columnsUsed[column] = [...(columnsUsed[column] ?? []), seg]
        placed.push({ seg, column })
      }

      const hasMore = hidden.length > 0
      const columns = hasMore ? maxColumns : columnsUsed.length
      for (const { seg, column } of placed) {
        day.blocks.push({
          id: seg.id,
          startMin: seg.startMin,
          endMin: seg.endMin,
          column,
          columns,
          hasMore,
        })
      }

      // 被收起來的項目，彼此重疊的合成一個「+N」
      const hiddenSorted = hidden
        .slice()
        .sort((a, b) => a.startMin - b.startMin || byPriority(a, b))
      const clusters: Segment[][] = []
      let clusterEnd = -1
      for (const h of hiddenSorted) {
        const last = clusters[clusters.length - 1]
        if (last && h.startMin < clusterEnd) {
          last.push(h)
          clusterEnd = Math.max(clusterEnd, h.endMin)
        } else {
          clusters.push([h])
          clusterEnd = h.endMin
        }
      }
      for (const cluster of clusters) {
        const range = {
          startMin: Math.min(...cluster.map((c) => c.startMin)),
          endMin: Math.max(...cluster.map((c) => c.endMin)),
        }
        day.more.push({
          ...range,
          hiddenIds: cluster
            .slice()
            .sort(byPriority)
            .map((c) => c.id),
          itemIds: ordered.filter((s) => overlaps(s, range)).map((s) => s.id),
        })
      }
    }
  })

  // 最上面一列：依開始的欄位排，逐一放進第一個不重疊的列
  const laneEnds: number[] = []
  allDayItems
    .slice()
    .sort(
      (a, b) =>
        a.startIndex - b.startIndex ||
        a.rank - b.rank ||
        a.startMs - b.startMs ||
        a.order - b.order,
    )
    .forEach((it) => {
      let lane = laneEnds.findIndex((end) => end < it.startIndex)
      if (lane < 0) lane = laneEnds.length
      laneEnds[lane] = it.endIndex
      result.allDay.push({ id: it.id, startIndex: it.startIndex, endIndex: it.endIndex, lane })
    })

  return result
}
