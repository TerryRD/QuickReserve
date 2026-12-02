// 活動頁（示意圖 E5）與公開頁活動卡（E4）：「狀態 → 要顯示哪些區塊」的純函式（規格 §7 逐列）。
// 狀態一律先經 eventDisplayState 算好再傳進來；讀取失敗另外用 'read_failed'。
import { seatsLeft, type EventDisplayState } from '@/lib/events/event-status'
import { EVENT_NOT_FOUND_MESSAGE, PURGED_MESSAGE, READ_FAILED_MESSAGE, WAITLIST_INFO } from './copy'

export type EventPageState = EventDisplayState | 'read_failed'

export type EventPageNotice = {
  tone: 'info' | 'warn' | 'error'
  title: string
  body?: string
}

export type EventPageView = {
  /** 表單上方（或取代表單）的一段說明 */
  notice: EventPageNotice | null
  /** 活動資訊（名稱、時間、地點、費用、說明、取消與退費說明） */
  showEventInfo: boolean
  /** 報名表單 */
  showForm: boolean
  /** 送出鈕：送出報名（allow_waitlist=false）或排候補（true） */
  submitMode: 'signup' | 'waitlist'
  /** 「查詢我的報名」 */
  showLookup: boolean
  /** 名額那一行；null＝不顯示 */
  seatsText: string | null
}

export function eventPageView(input: {
  state: EventPageState
  /** 活動的取消原因（已取消時顯示） */
  cancelReason?: string | null
  /** 報名資料已刪除的時間（有值＝已滿 90 天刪除） */
  signupsPurgedAt?: string | null
  capacity?: number
  seatsTaken?: number
}): EventPageView {
  const { state } = input
  const base: EventPageView = {
    notice: null,
    showEventInfo: true,
    showForm: false,
    submitMode: 'signup',
    showLookup: true,
    seatsText: null,
  }

  if (state === 'read_failed') {
    return {
      ...base,
      notice: { tone: 'error', title: READ_FAILED_MESSAGE },
      showEventInfo: false,
      showLookup: false,
    }
  }
  if (state === 'not_found') {
    return {
      ...base,
      notice: { tone: 'error', title: EVENT_NOT_FOUND_MESSAGE },
      showEventInfo: false,
      showLookup: false,
    }
  }
  // 報名資料已刪除：查詢也查不到，所以不給查詢入口
  if (input.signupsPurgedAt) {
    return { ...base, notice: { tone: 'info', title: PURGED_MESSAGE }, showLookup: false }
  }

  switch (state) {
    case 'cancelled':
      return {
        ...base,
        notice: {
          tone: 'warn',
          title: '這場活動已取消',
          body: input.cancelReason ? `原因：${input.cancelReason}` : undefined,
        },
      }
    case 'ended':
    case 'closed':
    case 'signup_closed':
      return { ...base, notice: { tone: 'info', title: '報名已截止' } }
    case 'full':
      return {
        ...base,
        notice: { tone: 'info', title: '額滿', body: '這場活動已經額滿。' },
        seatsText: '額滿',
      }
    case 'full_waitlist':
      return {
        ...base,
        notice: { tone: 'info', title: '額滿，可排候補', body: WAITLIST_INFO },
        showForm: true,
        submitMode: 'waitlist',
        seatsText: '額滿，可排候補',
      }
    case 'open': {
      const capacity = input.capacity ?? 0
      const left = seatsLeft(capacity, input.seatsTaken ?? 0)
      return { ...base, showForm: true, seatsText: `剩 ${left} 個（共 ${capacity} 個）` }
    }
  }
}

/** 公開頁活動卡左下角那一行（示意圖 E4） */
export function eventCardStatusText(
  state: EventDisplayState,
  capacity: number,
  seatsTaken: number,
): string {
  switch (state) {
    case 'open':
      return `剩 ${seatsLeft(capacity, seatsTaken)} 個名額`
    case 'full_waitlist':
      return '額滿，可排候補'
    case 'full':
      return '額滿'
    case 'cancelled':
      return '已取消'
    case 'not_found':
      return ''
    case 'ended':
    case 'closed':
    case 'signup_closed':
      return '報名已截止'
  }
}

/**
 * 「剛剛額滿了」時要不要多一句「目前只剩 N 個名額」（規格 §7：人數超過剩餘名額）。
 * 只有還剩一些、但不夠這一筆的人數時才顯示。
 */
export function seatsLeftHint(
  capacity: number,
  seatsTaken: number | null,
  headcount: number,
): string | null {
  if (seatsTaken === null) return null
  const left = seatsLeft(capacity, seatsTaken)
  if (left <= 0 || left >= headcount) return null
  return `目前只剩 ${left} 個名額`
}
