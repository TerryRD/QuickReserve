import { defineConfig } from 'vitest/config'
import path from 'node:path'

/**
 * 資料庫測試（tests/db）專用設定：npm run test:db。
 * 用本機模擬資料庫（PGlite）跑 supabase/migrations，不連任何真實資料庫。
 * - 不載入 tests/setup.ts（它會讀 .env.local）
 * - envDir 指到 tests/db（裡面沒有 .env 檔），確保不讀任何環境變數檔、不需要任何金鑰
 */
export default defineConfig({
  envDir: path.resolve(__dirname, 'tests/db'),
  test: {
    environment: 'node',
    include: ['tests/db/**/*.test.ts'],
    setupFiles: [],
    passWithNoTests: false,
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
})
