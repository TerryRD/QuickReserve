// 教練公開頁的網址組裝，以及公開頁上回到自己的連結都要帶著改期參數。
// 改期模式靠網址上的 reschedule 維持：少帶它，學員就悄悄退出改期，送出後變成新預約、多扣一堂。
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { tenantPageHref } from '@/app/[tenantSlug]/tenant-page-href'

describe('tenantPageHref', () => {
  it('沒有參數 → 只有教練頁', () => {
    expect(tenantPageHref('demo')).toBe('/demo')
    expect(tenantPageHref('demo', { service: null, date: undefined, reschedule: '' })).toBe('/demo')
  })

  it('服務＋日期＋改期：三個都帶上', () => {
    expect(tenantPageHref('demo', { service: 's1', date: '2026-12-08', reschedule: 'b1' })).toBe(
      '/demo?service=s1&date=2026-12-08&reschedule=b1',
    )
  })

  it('改期但沒有日期：仍帶 reschedule', () => {
    expect(tenantPageHref('demo', { service: 's1', reschedule: 'b1' })).toBe(
      '/demo?service=s1&reschedule=b1',
    )
  })

  it('一般瀏覽：不會多出 reschedule', () => {
    expect(tenantPageHref('demo', { service: 's1', date: '2026-12-08' })).toBe(
      '/demo?service=s1&date=2026-12-08',
    )
  })

  it('特殊字元會被編碼，不會打斷網址', () => {
    expect(tenantPageHref('demo', { reschedule: 'a&b=c' })).toBe('/demo?reschedule=a%26b%3Dc')
  })
})

describe('教練公開頁：回到自己的連結都經過 tenantPageHref', () => {
  const src = readFileSync(path.resolve(__dirname, '../../src/app/[tenantSlug]/page.tsx'), 'utf-8')

  it('沒有手寫的 `/${tenantSlug}?…` 網址（會漏帶 reschedule）', () => {
    expect(src).not.toMatch(/`\/\$\{tenantSlug\}\?/)
  })

  it('服務卡的連結帶著 reschedule', () => {
    expect(src).toMatch(
      /href=\{tenantPageHref\(tenantSlug, \{\s*service: s\.id,\s*date: selectedDate,\s*reschedule: rescheduleFrom,\s*\}\)\}/,
    )
  })

  it('登入／註冊後的返回網址帶著 reschedule', () => {
    expect(src).toMatch(
      /const returnPath = tenantPageHref\(tenantSlug, \{\s*service: selectedServiceId,\s*date: selectedDate,\s*reschedule: rescheduleFrom,\s*\}\)/,
    )
  })
})
