/**
 * 產生使用說明 PDF：docs/usage-guide.md → docs/usage-guide.pdf。
 *
 * 執行：npm run docs:usage-pdf（第一次要先 npm run test:e2e:install 裝 Chromium）
 * 改了 docs/usage-guide.md 就重跑本腳本，並把 PDF 一起 commit。
 *
 * 做法：把 Markdown 轉成 HTML，用 Playwright 的 Chromium 列印成 A4 PDF。
 * 字型用專案已有的 @fontsource-variable/noto-sans-tc（跟網站同一套），不依賴電腦裝了什麼字型。
 *
 * 只支援這份文件用到的 Markdown：# 標題、段落、--- 分隔線、> 引言、有序／無序清單（可巢狀）、
 * **粗體**、`程式碼`；單行 HTML 註解會略過。文件用到別的語法（表格、連結、圖片）要先擴充 markdownToHtml。
 *
 * 列印後另外修正 PDF 的文字層：Chromium 遇到字型裡「部首」和「正字」共用同一個字形時，
 * 會把文字層對到部首（例如「用」複製出來變成「⽤」U+2F64），搜尋與複製都會錯。
 * fixToUnicode 把字型對應表裡的部首碼改回正字，外觀不變。
 */
import './playwright-browsers-path.cjs'
import { chromium } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { deflateSync, inflateSync } from 'node:zlib'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = join(root, 'docs', 'usage-guide.md')
const OUTPUT = join(root, 'docs', 'usage-guide.pdf')
const FONT_CSS = join(root, 'node_modules', '@fontsource-variable', 'noto-sans-tc', 'wght.css')

// ─── Markdown → HTML ───

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function inline(text) {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
}

export function markdownToHtml(md) {
  const out = []
  const lists = [] // 開著的清單標籤，一層一個
  const para = []
  let title = ''

  const flushPara = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`)
    para.length = 0
  }
  const closeLists = (level) => {
    while (lists.length > level) out.push(`</li></${lists.pop()}>`)
  }

  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trimEnd()
    if (!line.trim()) {
      flushPara()
      continue
    }
    // 單行 HTML 註解（給維護者看的說明）不印進 PDF
    if (/^\s*<!--.*-->\s*$/.test(line)) continue
    const item = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(line)
    if (item) {
      flushPara()
      const level = Math.floor(item[1].length / 2) + 1
      const tag = /^\d/.test(item[2]) ? 'ol' : 'ul'
      // 同一層換了清單種類（有序 ↔ 無序）就另開一個清單
      if (lists.length >= level && lists[level - 1] !== tag) closeLists(level - 1)
      if (lists.length < level) {
        out.push(`<${tag}><li>`)
        lists.push(tag)
      } else {
        closeLists(level)
        out.push('</li><li>')
      }
      out.push(inline(item[3]))
      continue
    }
    closeLists(0)
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (line.trim() === '---') {
      flushPara()
      out.push('<hr>')
    } else if (heading) {
      flushPara()
      const n = heading[1].length
      if (n === 1 && !title) title = heading[2]
      out.push(`<h${n}>${inline(heading[2])}</h${n}>`)
    } else if (line.startsWith('>')) {
      flushPara()
      out.push(`<blockquote><p>${inline(line.replace(/^>\s*/, ''))}</p></blockquote>`)
    } else {
      para.push(line.trim())
    }
  }
  flushPara()
  closeLists(0)
  return { title, body: out.join('\n') }
}

const CSS = `
body { font-family: 'Noto Sans TC Variable', sans-serif; font-size: 11pt; line-height: 1.7; color: #1f2937; }
h1 { font-size: 20pt; margin: 0 0 8pt; }
h2 { font-size: 15pt; margin: 18pt 0 6pt; border-bottom: 1px solid #e5e7eb; padding-bottom: 3pt; }
h3 { font-size: 12.5pt; margin: 12pt 0 4pt; }
h2, h3 { break-after: avoid; }
li { break-inside: avoid; margin: 2pt 0; }
hr { border: none; border-top: 1px solid #d1d5db; margin: 14pt 0; }
blockquote { margin: 10pt 0; padding: 4pt 10pt; border-left: 3px solid #9ca3af; color: #4b5563; }
code { font-family: Consolas, monospace; background: #f3f4f6; padding: 0 3px; border-radius: 3px; }
`

// ─── PDF 文字層修正 ───

// 部首補充區（U+2E80–U+2EFF）沒有 NFKC 分解，常見的繁體正字手動對：⻑長 ⻝食 ⻄西 ⻤鬼 ⻘青
const RADICAL_SUPPLEMENT = {
  0x2ed1: 0x9577,
  0x2edd: 0x98df,
  0x2ec4: 0x897f,
  0x2ee4: 0x9b3c,
  0x2ed8: 0x9752,
}

function radicalToIdeograph(cp) {
  if (RADICAL_SUPPLEMENT[cp]) return RADICAL_SUPPLEMENT[cp]
  if (cp < 0x2e80 || cp > 0x2fdf) return null
  const normalized = String.fromCodePoint(cp).normalize('NFKC')
  return [...normalized].length === 1 && normalized.codePointAt(0) !== cp
    ? normalized.codePointAt(0)
    : null
}

/** 改 CMap 每一行最後一個 <XXXX>（bfchar／bfrange 的目的碼）；回傳改了幾筆 */
export function fixCMap(text) {
  let changed = 0
  const lines = text.split('\n').map((line) => {
    const matches = [...line.matchAll(/<([0-9A-Fa-f]+)>/g)]
    if (matches.length < 2) return line
    const last = matches[matches.length - 1]
    if (last[1].length !== 4) return line
    const fixed = radicalToIdeograph(parseInt(last[1], 16))
    if (fixed === null) return line
    changed++
    const hex = fixed.toString(16).toUpperCase().padStart(4, '0')
    return line.slice(0, last.index) + `<${hex}>` + line.slice(last.index + last[0].length)
  })
  return { text: lines.join('\n'), changed }
}

/**
 * 重寫 PDF 裡被 /ToUnicode 引用的物件，並重建 xref。
 * 只處理 Chromium 產生的格式：傳統 xref 表、沒有物件串流、ToUnicode 是直接寫長度的 FlateDecode 串流。
 * 格式不符時丟錯，不默默輸出壞檔。
 */
export function fixToUnicode(pdf) {
  const latin = pdf.toString('latin1')
  const startxref = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(latin)?.[1])
  if (
    !Number.isFinite(startxref) ||
    !latin.startsWith('xref', startxref) ||
    latin.includes('/ObjStm')
  )
    throw new Error('PDF 格式不是預期的 Chromium 輸出，無法修正文字層')
  const trailerAt = latin.indexOf('trailer', startxref)
  const rows = latin
    .slice(startxref, trailerAt)
    .split('\n')
    .filter((l) => /^\d{10} \d{5} [nf]/.test(l))
  const objects = rows
    .map((row, num) => ({ num, offset: Number(row.slice(0, 10)), used: row[17] === 'n' }))
    .filter((o) => o.used)
    .sort((a, b) => a.offset - b.offset)
  const targets = new Set([...latin.matchAll(/\/ToUnicode (\d+) 0 R/g)].map((m) => Number(m[1])))

  const chunks = [pdf.subarray(0, objects[0].offset)]
  const newOffsets = new Map()
  let pos = chunks[0].length
  let changed = 0
  objects.forEach((o, i) => {
    const end = i + 1 < objects.length ? objects[i + 1].offset : startxref
    let chunk = pdf.subarray(o.offset, end)
    if (targets.has(o.num)) {
      const text = chunk.toString('latin1')
      const head = /^(\d+ 0 obj\s*<<[\s\S]*?>>)\s*stream\r?\n/.exec(text)
      const tail = text.lastIndexOf('endstream')
      if (!head || tail < 0 || !/\/FlateDecode/.test(head[1]))
        throw new Error(`字型對應表 ${o.num} 的格式不是預期的樣子，無法修正文字層`)
      const data = chunk.subarray(head[0].length, tail)
      const fixed = fixCMap(inflateSync(data).toString('latin1'))
      changed += fixed.changed
      const body = deflateSync(Buffer.from(fixed.text, 'latin1'))
      const dict = head[1].replace(/\/Length \d+/, `/Length ${body.length}`)
      chunk = Buffer.concat([
        Buffer.from(`${dict} stream\n`, 'latin1'),
        body,
        Buffer.from('\nendstream\nendobj\n', 'latin1'),
      ])
    }
    newOffsets.set(o.num, pos)
    chunks.push(chunk)
    pos += chunk.length
  })

  const xref = ['xref', `0 ${rows.length}`, '0000000000 65535 f ']
  for (let num = 1; num < rows.length; num++) {
    const offset = newOffsets.get(num)
    xref.push(
      offset === undefined ? '0000000000 65535 f ' : `${String(offset).padStart(10, '0')} 00000 n `,
    )
  }
  const trailer = latin.slice(trailerAt, latin.indexOf('startxref', trailerAt))
  chunks.push(Buffer.from(`${xref.join('\n')}\n${trailer}startxref\n${pos}\n%%EOF\n`, 'latin1'))
  return { pdf: Buffer.concat(chunks), changed }
}

// ─── 主程式 ───

async function main() {
  const { title, body } = markdownToHtml(readFileSync(SOURCE, 'utf8'))
  const html = `<!DOCTYPE html><html lang="zh-Hant-TW"><head><meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="${pathToFileURL(FONT_CSS).href}">
<style>${CSS}</style></head><body>${body}</body></html>`

  const workDir = mkdtempSync(join(tmpdir(), 'usage-guide-pdf-'))
  const htmlPath = join(workDir, 'usage-guide.html')
  writeFileSync(htmlPath, html, 'utf8')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' })
    await page.evaluate(() => document.fonts.ready)
    const raw = await page.pdf({
      format: 'A4',
      margin: { top: '18mm', bottom: '18mm', left: '16mm', right: '16mm' },
      printBackground: true,
    })
    const { pdf, changed } = fixToUnicode(Buffer.from(raw))
    writeFileSync(OUTPUT, pdf)
    console.log(
      `已產生 docs/usage-guide.pdf（${Math.round(pdf.length / 1024)} KB，文字層修正 ${changed} 筆）`,
    )
  } finally {
    await browser.close()
    rmSync(workDir, { recursive: true, force: true })
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error('產生使用說明 PDF 失敗：', err)
    process.exit(1)
  })
}
