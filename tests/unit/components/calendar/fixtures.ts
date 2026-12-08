// 行事曆元件測試共用的時段資料。
// 資料庫存 UTC：04:00Z = 台灣 12/02 12:00；11:00Z = 台灣 12/02 19:00（舊寫法會被分到 12/03）
const base = {
  status: 'available' as const,
  serviceName: '一對一課程',
  memberLabel: '我',
  memberId: 'member-1',
  isOwn: true,
  customerName: null,
  bookingId: null,
  conflictReason: null,
  bookingCount: 0,
  maxCapacity: 1,
}

export const SLOTS = [
  {
    ...base,
    id: 'slot-noon',
    startAt: '2026-12-02T04:00:00.000Z',
    endAt: '2026-12-02T05:00:00.000Z',
  },
  {
    ...base,
    id: 'slot-night',
    startAt: '2026-12-02T11:00:00.000Z',
    endAt: '2026-12-02T12:00:00.000Z',
  },
]

// 每種執行環境時區的實際位移（分鐘，getTimezoneOffset 的正負號與 UTC 位移相反）
export const ZONES = [
  { tz: 'Asia/Taipei', offset: -480 },
  { tz: 'UTC', offset: 0 },
] as const

// 週檢視（照時間排的格子）用的額外資料。時間都寫成台灣時間（+08:00）。
/** 台灣 12/02 23:30～12/03 00:30：短於 24 小時但跨過午夜 */
export const MIDNIGHT_SLOT = {
  ...base,
  id: 'slot-midnight',
  startAt: '2026-12-02T23:30:00+08:00',
  endAt: '2026-12-03T00:30:00+08:00',
}

/** 台灣 12/02 10:00～11:00 同時間的三個時段：自己（有預約）、自己、別人 */
export const CROWDED_SLOTS = [
  {
    ...base,
    id: 'slot-other',
    memberLabel: '陳教練',
    memberId: 'member-2',
    isOwn: false,
    startAt: '2026-12-02T10:00:00+08:00',
    endAt: '2026-12-02T11:00:00+08:00',
  },
  {
    ...base,
    id: 'slot-own',
    startAt: '2026-12-02T10:00:00+08:00',
    endAt: '2026-12-02T11:00:00+08:00',
  },
  {
    ...base,
    id: 'slot-booked',
    status: 'booked' as const,
    customerName: '王小明',
    bookingId: 'booking-1',
    bookingCount: 1,
    startAt: '2026-12-02T10:00:00+08:00',
    endAt: '2026-12-02T11:00:00+08:00',
  },
]

/** 台灣 12/02 10:00～12/03 18:00 的兩日活動（≥ 24 小時，放最上面一列） */
export const LONG_EVENT = {
  id: 'event-camp',
  title: '冬季兩日集訓',
  startAt: '2026-12-02T10:00:00+08:00',
  endAt: '2026-12-03T18:00:00+08:00',
}

// ---------- 活動（E2：活動接進行事曆） ----------
const eventBase = {
  status: 'open' as const,
  statusLabel: '開放報名',
  hostLabels: ['我'],
  hostMemberIds: ['member-1'],
  isOwnHost: true,
  seatsTaken: 10,
  capacity: 12,
  waitlistCount: 2,
  toVerifyCount: 1,
}

/** 台灣 12/02 10:00～12:00 的活動（兩小時） */
export const EVENT_SHORT = {
  ...eventBase,
  id: 'event-short',
  title: '新春桌球體驗營',
  startAt: '2026-12-02T02:00:00.000Z',
  endAt: '2026-12-02T04:00:00.000Z',
}

/** 台灣 12/02 23:00～12/03 01:00：不到 24 小時但跨過午夜 */
export const EVENT_MIDNIGHT = {
  ...eventBase,
  id: 'event-midnight',
  title: '跨年夜練球',
  hostLabels: ['陳教練'],
  hostMemberIds: ['member-2'],
  isOwnHost: false,
  startAt: '2026-12-02T15:00:00.000Z',
  endAt: '2026-12-02T17:00:00.000Z',
}

/** 台灣 12/02 10:00～12/03 18:00 的兩日活動（≥ 24 小時） */
export const EVENT_LONG = {
  ...eventBase,
  id: 'event-camp',
  title: '冬季兩日集訓',
  hostLabels: ['陳教練'],
  hostMemberIds: ['member-2'],
  isOwnHost: false,
  status: 'closed' as const,
  statusLabel: '停止報名',
  startAt: '2026-12-02T10:00:00+08:00',
  endAt: '2026-12-03T18:00:00+08:00',
}
