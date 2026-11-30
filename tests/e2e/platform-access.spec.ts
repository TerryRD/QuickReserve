import { test, expect, type APIResponse } from '@playwright/test'
import { ACCOUNTS, login } from './helpers'

/**
 * 平台管理頁的權限：一般學員登入後，四個 /platform/* 頁都拿不到資料。
 *
 * 只讀、不寫任何資料，可以在正式站跑（已列入 .github/workflows/e2e.yml 的白名單）。
 * 整個檔只登入一次（Supabase 有登入頻率上限）。
 *
 * 每一頁用兩種方式各要一次：
 *   1. 直接開網址（整頁請求）
 *   2. 站內換頁時瀏覽器發的資料請求——這種請求只會執行頁面本身、不會重跑外層版面，
 *      所以頁面自己沒驗身分的話，資料會從這裡出去
 *
 * 判斷「拿不到資料」不靠畫面文字，而是看回應的結構：
 *   - 整頁請求：一定是轉址，而且目的地是學員自己的首頁
 *   - 資料請求：回應裡是「錯誤」，而且不是「找不到」
 *     （是「找不到」代表頁面已經拿著最高權限去查過資料了，順序錯了）
 *   - 兩種回應裡都不能出現店家代稱（平台的店家清單、預約清單、店家明細都會帶店家代稱）
 */

// 不存在的店家編號。頁面若先驗身分，回的是「無權限」；若先查資料，回的會是「找不到」。
const UNKNOWN_TENANT_ID = '11111111-1111-4111-8111-111111111111'

/** 站內換頁的資料請求要帶的「目前畫面結構」：宣稱外層版面已經有了，只要頁面那一段。 */
function routerStateTree(path: string, segments: unknown[]): string {
  const leaf = ['__PAGE__', {}, path, 'refetch']
  const inner = segments.reduceRight<unknown>((child, seg) => [seg, { children: child }], leaf)
  return encodeURIComponent(
    JSON.stringify([
      '',
      { children: ['(platform)', { children: ['platform', { children: inner }] }] },
      null,
      null,
      true,
    ]),
  )
}

const PAGES: Array<{ name: string; path: string; segments: unknown[] }> = [
  { name: '平台儀表板', path: '/platform/dashboard', segments: ['dashboard'] },
  { name: '租戶管理', path: '/platform/tenants', segments: ['tenants'] },
  {
    name: '租戶明細',
    path: `/platform/tenants/${UNKNOWN_TENANT_ID}`,
    segments: ['tenants', ['tenantId', UNKNOWN_TENANT_ID, 'd']],
  },
  { name: '全平台預約', path: '/platform/bookings', segments: ['bookings'] },
]

// 種子資料裡的店家代稱；平台頁的資料只要漏出來就一定會帶到
const TENANT_SLUGS = [ACCOUNTS.coachWang.slug, ACCOUNTS.coachLin.slug]

function expectNoTenantList(body: string, what: string) {
  for (const slug of TENANT_SLUGS) {
    expect(body, `${what}：回應裡不該出現店家代稱 ${slug}`).not.toContain(slug)
  }
}

/** 資料請求的回應是一行一筆；「錯誤」那一筆長這樣：<編號>:E{"digest":"..."}，取出所有錯誤的 digest。 */
function errorDigests(body: string): string[] {
  return [...body.matchAll(/^[0-9a-z]+:E\{[^\n]*?"digest":"([^"]*)"/gm)].map((m) => m[1] ?? '')
}

function locationPath(res: APIResponse): string {
  const location = res.headers()['location'] ?? ''
  return location ? new URL(location, 'http://placeholder.invalid').pathname : ''
}

test.describe('平台管理頁：一般學員拿不到資料', () => {
  test('四個平台頁，直接開網址與站內換頁的資料請求都不給資料', async ({ page }) => {
    await login(page, ACCOUNTS.studentMing.email)
    // 沿用同一個登入狀態發請求，不再登入
    const api = page.request

    for (const p of PAGES) {
      await test.step(`${p.name}：直接開網址`, async () => {
        const res = await api.get(p.path, { maxRedirects: 0 })
        expect(res.status(), '應該被轉址').toBe(307)
        expect(locationPath(res), '應該轉回學員自己的首頁').toBe('/my-bookings')
        expectNoTenantList(await res.text(), `${p.name}（整頁請求）`)
      })

      await test.step(`${p.name}：站內換頁的資料請求`, async () => {
        const res = await api.get(`${p.path}?_rsc=e2e`, {
          maxRedirects: 0,
          headers: {
            RSC: '1',
            'Next-Router-State-Tree': routerStateTree(p.path, p.segments),
            'Next-Url': '/platform/account',
          },
        })
        const body = await res.text()
        expectNoTenantList(body, `${p.name}（資料請求）`)

        if (res.status() === 307) {
          // 伺服器選擇整段轉址也算擋住，但目的地必須是學員首頁
          expect(locationPath(res), '應該轉回學員自己的首頁').toBe('/my-bookings')
          return
        }
        expect(res.status()).toBe(200)
        const digests = errorDigests(body)
        expect(digests.length, '回應裡應該是「錯誤」而不是頁面內容').toBeGreaterThan(0)
        for (const digest of digests) {
          expect(digest, '不該是「找不到」：那代表頁面先查了資料才驗身分').not.toMatch(
            /NOT_FOUND|HTTP_ERROR_FALLBACK;404/,
          )
        }
      })
    }
  })
})
