import type { NextConfig } from 'next'

/**
 * 內容安全政策（CSP）：先用「只回報」模式（Content-Security-Policy-Report-Only），
 * 瀏覽器只在主控台記下違反的地方，不會擋任何東西。觀察一段時間沒有誤擋再改成正式擋。
 * 允許的來源：
 * - 自己的網站（頁面、/sw.js 推播 service worker、/_next 圖片與字型）
 * - Supabase（*.supabase.co：資料庫 API、登入、儲存空間圖片）
 * - Unsplash（示範資料的大頭照）
 * - YouTube、Vimeo（教練介紹頁嵌入影片）
 * Next.js 會在頁面裡放內嵌的 script 與 style，所以先允許 'unsafe-inline'。
 */
const REPORT_ONLY_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.supabase.co https://images.unsplash.com",
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
  'frame-src https://www.youtube.com https://player.vimeo.com',
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

/**
 * 每個回應都加的安全標頭（系統檢視資安報告第 9 條）。
 * - 不讓別的網站用 iframe 嵌入本站（X-Frame-Options＋CSP frame-ancestors，正式擋；
 *   本站沒有任何頁面需要被別站嵌入。本站嵌 YouTube／Vimeo 是反方向，不受影響）
 * - 不讓瀏覽器猜檔案類型（nosniff）
 * - 連到別的網站時只帶網域、不帶完整網址（Referrer-Policy）
 * - 其他 CSP 規則只回報（見上）
 */
const SECURITY_HEADERS: ReadonlyArray<{ key: string; value: string }> = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Content-Security-Policy-Report-Only', value: REPORT_ONLY_CSP },
]

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*.supabase.co',
        pathname: '/storage/v1/object/public/**',
      },
      {
        // Demo seed avatars use Unsplash; without this next/image throws and
        // crashes the public coach page render.
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
    ],
  },
  async headers() {
    return [{ source: '/:path*', headers: [...SECURITY_HEADERS] }]
  },
}

export default nextConfig
