import { describe, expect, it } from 'vitest'
import { fixCMap, markdownToHtml } from '../../scripts/generate-usage-guide-pdf.mjs'

describe('markdownToHtml（使用說明 PDF 用的簡易轉換）', () => {
  it('標題、段落、粗體、程式碼、分隔線、引言', () => {
    const { title, body } = markdownToHtml(
      '# 預約系統使用說明\n\n第一段 **重點** 與 `code`\n第一段續行\n\n---\n\n> 註：<預設>',
    )
    expect(title).toBe('預約系統使用說明')
    expect(body).toContain('<h1>預約系統使用說明</h1>')
    expect(body).toContain('<p>第一段 <strong>重點</strong> 與 <code>code</code> 第一段續行</p>')
    expect(body).toContain('<hr>')
    expect(body).toContain('<blockquote><p>註：&lt;預設&gt;</p></blockquote>')
  })

  it('單行 HTML 註解不輸出', () => {
    const { body } = markdownToHtml('前\n\n<!-- 給維護者看的 -->\n\n後')
    expect(body).toBe('<p>前</p>\n<p>後</p>')
  })

  it('有序清單、巢狀無序清單都正確關閉', () => {
    const { body } = markdownToHtml('1. 一\n2. 二\n\n- 甲\n  - 甲之一\n- 乙\n\n結尾')
    expect(body.replace(/\n/g, '')).toBe(
      '<ol><li>一</li><li>二</li></ol>' +
        '<ul><li>甲<ul><li>甲之一</li></ul></li><li>乙</li></ul>' +
        '<p>結尾</p>',
    )
  })
})

describe('fixCMap（PDF 文字層的部首字改回正字）', () => {
  it('康熙部首與部首補充區改成正字，其他不動', () => {
    const cmap = ['<01> <2F64>', '<02> <2ED1>', '<03> <7528>', '<04> <0041>', 'begincmap'].join(
      '\n',
    )
    const { text, changed } = fixCMap(cmap)
    expect(changed).toBe(2)
    expect(text.split('\n')).toEqual([
      '<01> <7528>', // ⽤ → 用
      '<02> <9577>', // ⻑ → 長
      '<03> <7528>',
      '<04> <0041>',
      'begincmap',
    ])
  })
})
