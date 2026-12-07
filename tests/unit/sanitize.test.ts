import { describe, it, expect } from 'vitest'
import { sanitizeBioHtml } from '@/lib/sanitize'

describe('sanitizeBioHtml', () => {
  it('keeps allowed tags', () => {
    const input = '<p>hello <strong>world</strong></p><ul><li>one</li></ul>'
    expect(sanitizeBioHtml(input)).toBe(input)
  })

  it('strips <script>', () => {
    const input = '<p>safe</p><script>alert(1)</script>'
    expect(sanitizeBioHtml(input)).toBe('<p>safe</p>')
  })

  it('strips inline event handlers', () => {
    const input = '<p onclick="alert(1)">x</p>'
    expect(sanitizeBioHtml(input)).toBe('<p>x</p>')
  })

  it('strips style attribute', () => {
    const input = '<p style="color:red">x</p>'
    expect(sanitizeBioHtml(input)).toBe('<p>x</p>')
  })

  it('rewrites links with rel + target', () => {
    const input = '<a href="https://example.com">link</a>'
    const out = sanitizeBioHtml(input)
    expect(out).toContain('rel="noopener noreferrer"')
    expect(out).toContain('target="_blank"')
    expect(out).toContain('href="https://example.com"')
  })

  it('strips javascript: URLs', () => {
    const input = '<a href="javascript:alert(1)">x</a>'
    const out = sanitizeBioHtml(input)
    expect(out).not.toContain('javascript:')
  })

  it('allows mailto: links', () => {
    const out = sanitizeBioHtml('<a href="mailto:a@b.com">mail</a>')
    expect(out).toContain('href="mailto:a@b.com"')
  })

  it('strips <iframe>', () => {
    expect(sanitizeBioHtml('<iframe src="x"></iframe><p>ok</p>')).toBe('<p>ok</p>')
  })

  it('returns empty string for empty input', () => {
    expect(sanitizeBioHtml('')).toBe('')
  })

  // 公開教練頁直接輸出這個函式的結果（儲存型 XSS 防線），下面幾種常見寫法都要被拿掉
  it('strips onerror on <img>（img 本身也不在允許清單）', () => {
    const out = sanitizeBioHtml('<p>hi</p><img src="x" onerror="alert(document.cookie)">')
    expect(out).toBe('<p>hi</p>')
  })

  it('strips onerror / onload even on allowed tags', () => {
    const out = sanitizeBioHtml('<p onerror="alert(1)" onload="alert(2)">x</p>')
    expect(out).toBe('<p>x</p>')
  })

  it('strips <svg onload> and <style>', () => {
    const out = sanitizeBioHtml(
      '<svg onload="alert(1)"><circle /></svg><style>p{}</style><p>ok</p>',
    )
    expect(out).not.toMatch(/svg|onload|style|alert/i)
    expect(out).toContain('<p>ok</p>')
  })

  it('strips data: and JavaScript: (大小寫混合) URLs', () => {
    const out = sanitizeBioHtml(
      '<a href="data:text/html,<script>alert(1)</script>">a</a><a href="JaVaScRiPt:alert(1)">b</a>',
    )
    expect(out).not.toMatch(/data:|javascript:/i)
  })

  it('keeps normal formatting unchanged', () => {
    const input =
      '<h2>教學經歷</h2><p><em>十年</em>經驗，<u>國手</u>出身<br /></p><ol><li>一</li></ol><blockquote>引言</blockquote><p><code>code</code> <s>刪除</s></p>'
    expect(sanitizeBioHtml(input)).toBe(input)
  })
})
