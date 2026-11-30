/**
 * 產生中文字型樣式檔 src/app/fonts-cjk.css。
 *
 * 執行：npm run fonts:generate
 *
 * 來源是 @fontsource-variable/noto-sans-tc 的 wght.css（可變字重檔，依 unicode-range 切塊）。
 * 每個切塊輸出四條 @font-face（字重 400、500、700、900），四條共用同一個可變字重檔；
 * 只宣告這四個離散字重，是為了沿用改版前 next/font/google 的行為
 * （例如 font-semibold 600 的中文會以 700 顯示）。
 * 檔尾另外輸出備用字型規則與 body 上的 --font-cjk 變數。
 *
 * 升級 @fontsource-variable/noto-sans-tc 後要重跑本腳本，並把產生檔一起 commit。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkgDir = join(root, 'node_modules', '@fontsource-variable', 'noto-sans-tc')
const sourceCss = join(pkgDir, 'wght.css')
const outFile = join(root, 'src', 'app', 'fonts-cjk.css')

const WEIGHTS = [400, 500, 700, 900]

// 備用字型數值照搬改版前 next/font/google 產生的 'Noto Sans TC Fallback'，讓字型載入前版面不跳動
const FALLBACK_RULE = `@font-face {
  font-family: 'Noto Sans TC Fallback';
  src: local('Arial');
  ascent-override: 110.73%;
  descent-override: 27.49%;
  line-gap-override: 0.00%;
  size-adjust: 104.76%;
}`

const pkgVersion = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).version
const css = readFileSync(sourceCss, 'utf8')

const blocks = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1])
if (blocks.length === 0) {
  console.error(`錯誤：在 ${sourceCss} 找不到任何 @font-face，套件格式可能已變更，請檢查後再執行。`)
  process.exit(1)
}

// 樣式檔與字型檔的相對位置，讓 webpack 把字型打包進 _next/static/media
const relFromOut = relative(dirname(outFile), pkgDir).split('\\').join('/')

const faces = blocks.map((body, index) => {
  const src = body.match(
    /src:\s*url\(\s*['"]?([^'")]+)['"]?\s*\)\s*format\(\s*['"]?([^'")]+)['"]?\s*\)/,
  )
  const range = body.match(/unicode-range:\s*([^;]+);/)
  if (!src || !range) {
    console.error(`錯誤：第 ${index + 1} 個 @font-face 缺少 src 或 unicode-range，請檢查套件內容。`)
    process.exit(1)
  }
  const url = `${relFromOut}/${src[1].replace(/^\.\//, '')}`
  const format = src[2]
  const unicodeRange = range[1].trim()
  return WEIGHTS.map(
    (weight) => `@font-face {
  font-family: 'Noto Sans TC';
  font-style: normal;
  font-weight: ${weight};
  font-display: swap;
  src: url('${url}') format('${format}');
  unicode-range: ${unicodeRange};
}`,
  ).join('\n')
})

const output = `/*
 * 此檔由 scripts/generate-cjk-font-css.mjs 產生，請勿手動修改。
 * 來源：@fontsource-variable/noto-sans-tc ${pkgVersion}（OFL-1.1），共 ${blocks.length} 個 unicode-range 切塊。
 * 重新產生：npm run fonts:generate
 */
${faces.join('\n')}
${FALLBACK_RULE}
body {
  --font-cjk: 'Noto Sans TC', 'Noto Sans TC Fallback';
}
`

writeFileSync(outFile, output)
console.log(`已產生 ${relative(root, outFile)}：${blocks.length} 個切塊 × ${WEIGHTS.length} 個字重`)
