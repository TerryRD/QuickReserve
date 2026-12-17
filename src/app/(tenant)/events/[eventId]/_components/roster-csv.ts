// 名單匯出（規格 §5.11、示意圖 E8b 的匯出檔）。全部是純函式。
// - 開頭加 BOM：Excel 打開中文不亂碼。
// - 欄位：編號、姓名、電話、人數、狀態、候補順位、應付金額、付款方式、末 5 碼、收款時間、退款紀錄、
//   取消原因、報名時間，後面每一題一欄（停用的題目也匯出）。
// - 電話寫成 ="0912345678"：Excel 與 Google 試算表都會當成文字，開頭的 0 不會被吃掉，顯示也不會多出符號。
//   只有資料庫保證的 10 碼數字才這樣寫（不會被拿來塞別的公式）；其他值照一般文字處理。
// - 其他每一格：開頭是 = + - @ 的前面加一個單引號，避免被試算表當成公式執行。
// - 逗號、雙引號、換行用雙引號包起來，裡面的雙引號寫兩次；列與列之間用 CRLF。
// - 只吃 RosterSignup（已挑過欄位），報名連結的隨機字串與來源雜湊不在裡面。
import {
  PAYMENT_METHOD_LABEL,
  REFUND_STATE_LABEL_TENANT,
  signupStatusLabelTenant,
} from '@/lib/events/event-terms'
import { formatAnswer, type AnswerQuestion } from '@/lib/events/questions'
import { formatTaipeiDate, formatTaipeiTime, taipeiDateKey } from '@/lib/taipei-time'
import type { RosterSignup } from './roster-model'

export const CSV_BOM = '﻿'
const CRLF = '\r\n'

export const CSV_FIXED_HEADERS = [
  '編號',
  '姓名',
  '電話',
  '人數',
  '狀態',
  '候補順位',
  '應付金額',
  '付款方式',
  '末 5 碼',
  '收款時間',
  '退款紀錄',
  '取消原因',
  '報名時間',
] as const

export type CsvQuestion = Pick<AnswerQuestion, 'id' | 'kind'> & { label: string }

/** 公式開頭（= + - @）的值前面加單引號 */
export function neutralizeFormula(value: string): string {
  return /^[=+\-@]/.test(value) ? `'${value}` : value
}

/** CSV 的一格：有逗號、雙引號、換行時用雙引號包起來 */
export function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/** 一般文字格：先擋公式、再跳脫 */
function textCell(value: string): string {
  return csvField(neutralizeFormula(value))
}

/** 電話格：10 碼數字寫成 ="0912345678"，讓試算表當成文字保留開頭的 0 */
export function phoneCell(phone: string): string {
  return /^[0-9]{10}$/.test(phone) ? csvField(`="${phone}"`) : textCell(phone)
}

/** 匯出檔的日期時間，例：2026/11/28 20:10（台灣時間） */
function csvDateTime(value: string | null): string {
  return value ? `${formatTaipeiDate(value)} ${formatTaipeiTime(value)}` : ''
}

function signupRow(s: RosterSignup, questions: readonly CsvQuestion[]): string {
  const cells = [
    textCell(s.code),
    textCell(s.name),
    phoneCell(s.phone),
    textCell(String(s.headcount)),
    textCell(signupStatusLabelTenant(s.effectiveStatus, s.paymentMethod)),
    textCell(s.waitlistPosition !== null ? String(s.waitlistPosition) : ''),
    // 候補的人還不用付款（示意圖 E8b：候補那一列沒有應付金額）
    textCell(s.status === 'waitlisted' ? '' : String(s.amount)),
    textCell(PAYMENT_METHOD_LABEL[s.paymentMethod]),
    textCell(s.transferLast5 ?? ''),
    textCell(csvDateTime(s.paidAt)),
    textCell(s.refundState ? REFUND_STATE_LABEL_TENANT[s.refundState] : ''),
    textCell(s.cancelReason ?? ''),
    textCell(csvDateTime(s.createdAt)),
    ...questions.map((q) => textCell(formatAnswer(q, s.answers[q.id]))),
  ]
  return cells.join(',')
}

/**
 * 產生匯出檔的內容（含 BOM）。signups 是已經篩選、排好順序的名單；
 * questions 是全部題目（含停用的），照題目順序。沒有報名時只有標題列。
 */
export function buildRosterCsv(
  signups: readonly RosterSignup[],
  questions: readonly CsvQuestion[],
): string {
  const header = [...CSV_FIXED_HEADERS, ...questions.map((q) => q.label)].map(textCell).join(',')
  const lines = [header, ...signups.map((s) => signupRow(s, questions))]
  return CSV_BOM + lines.join(CRLF) + CRLF
}

/** 檔名不能用的字（Windows 與 macOS）與控制字元換成底線 */
function safeFileName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').trim()
  return cleaned === '' ? '活動' : cleaned
}

/** 檔名：〈活動名稱〉-報名名單-〈匯出日期〉.csv（日期用台灣時間） */
export function rosterFileName(eventTitle: string, now: Date): string {
  return `${safeFileName(eventTitle)}-報名名單-${taipeiDateKey(now)}.csv`
}

/** RFC 5987：encodeURIComponent 沒有編碼的 ' ( ) * ! 也要編碼 */
function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*!]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  )
}

/**
 * 下載的標頭：舊瀏覽器看 filename（只有英數字的後備檔名），新瀏覽器看 filename*（UTF-8 的中文檔名）。
 */
export function rosterContentDisposition(fileName: string, now: Date): string {
  const fallback = `event-roster-${taipeiDateKey(now)}.csv`
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeRfc5987(fileName)}`
}
