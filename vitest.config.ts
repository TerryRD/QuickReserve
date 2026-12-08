import { defineConfig } from 'vitest/config'
import path from 'node:path'

export default defineConfig({
  test: {
    environment: 'happy-dom',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.{test,spec}.{ts,tsx}'],
    // tests/db 是資料庫測試，另用 vitest.db.config.ts 跑（npm run test:db）
    exclude: ['node_modules', '.next', 'dist', 'tests/e2e/**', 'tests/tutorials/**', 'tests/db/**'],
    passWithNoTests: true,
    coverage: { reporter: ['text', 'html'] },
  },
  esbuild: {
    jsx: 'automatic',
  },
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
})
