/**
 * 安全標頭（系統檢視資安報告第 9 條）：next.config.ts 的 headers() 對所有路徑都加上
 * 防嵌入、nosniff、Referrer-Policy，CSP 只回報；並確認只回報的 CSP 允許本站實際用到的外部來源。
 */
import { describe, expect, it } from 'vitest'
import nextConfig from '../../next.config'

async function rules() {
  expect(nextConfig.headers).toBeTypeOf('function')
  return nextConfig.headers!()
}

async function headerMap(): Promise<Record<string, string>> {
  const all = await rules()
  const catchAll = all.find((r) => r.source === '/:path*')
  expect(catchAll).toBeDefined()
  return Object.fromEntries(catchAll!.headers.map((h) => [h.key, h.value]))
}

/** CSP 字串 → { 指令: 來源清單 } */
function parseCsp(csp: string): Record<string, string[]> {
  return Object.fromEntries(
    csp
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .filter((p) => p[0])
      .map(([name, ...values]) => [name!, values]),
  )
}

describe('next.config.ts 安全標頭', () => {
  it('只有一條規則，套用到所有路徑', async () => {
    const all = await rules()
    expect(all.map((r) => r.source)).toEqual(['/:path*'])
  })

  it('不讓別的網站嵌入：X-Frame-Options DENY，正式 CSP 只有 frame-ancestors none', async () => {
    const h = await headerMap()
    expect(h['X-Frame-Options']).toBe('DENY')
    expect(h['Content-Security-Policy']).toBe("frame-ancestors 'none'")
  })

  it('nosniff 與 Referrer-Policy', async () => {
    const h = await headerMap()
    expect(h['X-Content-Type-Options']).toBe('nosniff')
    expect(h['Referrer-Policy']).toBe('strict-origin-when-cross-origin')
  })

  it('其他 CSP 規則只回報（Report-Only），不會擋任何東西', async () => {
    const h = await headerMap()
    const csp = parseCsp(h['Content-Security-Policy-Report-Only']!)
    expect(csp['default-src']).toEqual(["'self'"])
    expect(csp['frame-ancestors']).toEqual(["'none'"])
    expect(csp['object-src']).toEqual(["'none'"])
  })

  it('只回報的 CSP 允許本站實際用到的來源：推播 service worker、Supabase、圖片、影片', async () => {
    const csp = parseCsp((await headerMap())['Content-Security-Policy-Report-Only']!)
    // 推播：/sw.js 是自己網站的 service worker
    expect(csp['worker-src']).toContain("'self'")
    // Supabase：資料庫 API、登入（https）與即時連線（wss）
    expect(csp['connect-src']).toEqual(
      expect.arrayContaining(["'self'", 'https://*.supabase.co', 'wss://*.supabase.co']),
    )
    // 圖片：images.remotePatterns 裡的每個網域都要允許
    for (const p of nextConfig.images?.remotePatterns ?? []) {
      if (p instanceof URL) continue
      expect(csp['img-src']).toContain(`https://${p.hostname}`)
    }
    // 教練介紹頁嵌入的影片（src/components/public-page/video-embed.tsx）
    expect(csp['frame-src']).toEqual(
      expect.arrayContaining(['https://www.youtube.com', 'https://player.vimeo.com']),
    )
  })

  it('既有的圖片設定不變', () => {
    expect(nextConfig.images?.remotePatterns).toEqual([
      {
        protocol: 'https',
        hostname: '*.supabase.co',
        pathname: '/storage/v1/object/public/**',
      },
      { protocol: 'https', hostname: 'images.unsplash.com' },
    ])
  })
})
