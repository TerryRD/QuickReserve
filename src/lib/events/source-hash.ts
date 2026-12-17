// src/lib/events/source-hash.ts
// 報名來源的不可還原雜湊（規格 §11）：只用來數同一個來源送出幾次，不顯示給任何人、不回傳給瀏覽器。
// 只能在伺服器端使用（會讀伺服器的密鑰）。
import 'server-only'
import { createHmac } from 'node:crypto'

/**
 * 連線位址＋活動 → HMAC-SHA256（十六進位字串）。
 * 密鑰：用哪一個待 terry 決定（實作計畫「要 terry 決定的」P3），目前先沿用排程密鑰 CRON_SECRET。
 * 密鑰沒設定（沒有或空字串）時丟錯，呼叫端要擋住送出——不可用空字串頂替，否則雜湊可以被任何人算出來。
 */
export function signupSourceHash(ip: string, eventId: string): string {
  const secret = process.env.CRON_SECRET
  if (secret === undefined || secret.trim() === '') {
    throw new Error('報名來源雜湊的密鑰沒有設定')
  }
  return createHmac('sha256', secret).update(`${eventId}\n${ip}`).digest('hex')
}

/** 取連線位址：x-forwarded-for 的第一段，沒有再看 x-real-ip，都沒有回 null */
export function clientIpFromHeaders(headers: Headers): string | null {
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  if (forwarded) return forwarded
  const real = headers.get('x-real-ip')?.trim()
  if (real) return real
  return null
}
