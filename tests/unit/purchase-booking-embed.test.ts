import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// bookings 與 customer_purchases 之間有兩條外鍵（bookings.purchase_id、customer_purchases.source_booking_id），
// 巢狀查詢沒指定走哪一條時 PostgREST 會直接回錯（PGRST201），整頁載入失敗；型別檢查抓不到。
const files = readdirSync('src', { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => join('src', f))

describe('預約與購買的巢狀查詢', () => {
  it('一律指定外鍵', () => {
    const bad = files.flatMap((file) => {
      const code = readFileSync(file, 'utf8')
      const chunks = code.split(/\.from\(\s*'/).slice(1)
      return chunks
        .filter((c) => {
          const select = c.match(/\.select\(\s*(['"`])([\s\S]*?)\1/)?.[2] ?? ''
          return (
            (c.startsWith("bookings'") && /\bcustomer_purchases\s*\(/.test(select)) ||
            (c.startsWith("customer_purchases'") && /\bbookings\s*\(/.test(select))
          )
        })
        .map(() => file)
    })
    expect(bad).toEqual([])
  })
})
