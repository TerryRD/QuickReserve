import type { Metadata } from 'next'
import localFont from 'next/font/local'
import { Toaster } from '@/components/ui/sonner'
import { ThemeProvider } from '@/components/theme-provider'
// 中文字型（Noto Sans TC）由產生檔提供，--font-cjk 變數也定義在其中；放在 globals.css 之前，維持改版前字型樣式先於全域樣式的順序
import './fonts-cjk.css'
// 英數字型的備用字型規則（數值與改版前相同），由下方各字型的 fallback 選項引用
import './fonts-fallback.css'
import './globals.css'

// 英數字型由 npm 字型套件（fontsource）提供，建置時不連外；只帶 latin 字元集。
// adjustFontFallback 關閉：不用 next/font/local 自算的備用字型數值，改用 fonts-fallback.css 的固定值
const display = localFont({
  variable: '--font-display',
  src: '../../node_modules/@fontsource/anton/files/anton-latin-400-normal.woff2',
  weight: '400',
  display: 'swap',
  fallback: ['Anton Fallback'],
  adjustFontFallback: false,
})

const sans = localFont({
  variable: '--font-sans',
  src: '../../node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2',
  weight: '300 700',
  display: 'swap',
  fallback: ['Space Grotesk Fallback'],
  adjustFontFallback: false,
})

const mono = localFont({
  variable: '--font-mono',
  src: [
    {
      path: '../../node_modules/@fontsource/space-mono/files/space-mono-latin-400-normal.woff2',
      weight: '400',
    },
    {
      path: '../../node_modules/@fontsource/space-mono/files/space-mono-latin-700-normal.woff2',
      weight: '700',
    },
  ],
  display: 'swap',
  fallback: ['Space Mono Fallback'],
  adjustFontFallback: false,
})

export const metadata: Metadata = {
  title: 'QuickReserve — 預約管理 SaaS',
  description: '專業教練的預約系統。設定時段、開放連結、收單一條龍。',
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-Hant" suppressHydrationWarning>
      <body className={`${display.variable} ${sans.variable} ${mono.variable} antialiased`}>
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem>
          {children}
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  )
}
