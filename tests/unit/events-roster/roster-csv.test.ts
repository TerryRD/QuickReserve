import { describe, expect, it } from 'vitest'
import {
  CSV_BOM,
  CSV_FIXED_HEADERS,
  buildRosterCsv,
  csvField,
  neutralizeFormula,
  phoneCell,
  rosterContentDisposition,
  rosterFileName,
  type CsvQuestion,
} from '@/app/(tenant)/events/[eventId]/_components/roster-csv'
import { NOW, rosterSignup } from './fixtures'

/** 簡單的 CSV 解析（支援雙引號、跳脫的雙引號、欄位裡的換行），只給測試用 */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\r' && text[i + 1] === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      i++
    } else field += c
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

function parse(csv: string): string[][] {
  expect(csv.startsWith(CSV_BOM)).toBe(true)
  return parseCsv(csv.slice(CSV_BOM.length))
}

const QUESTIONS: CsvQuestion[] = [
  { id: 'q-food', label: '葷食或素食？', kind: 'single' },
  { id: 'q-skill', label: '想加強哪些？', kind: 'multi' },
  // 停用的題目也要匯出
  { id: 'q-old', label: '舊的題目（已停用）', kind: 'short_text' },
]

describe('buildRosterCsv：開頭與欄位', () => {
  it('開頭有 BOM，第一列是固定欄位＋每一題一欄，順序照規格 §5.11', () => {
    const rows = parse(buildRosterCsv([], QUESTIONS))
    expect(rows[0]).toEqual([
      '編號',
      '姓名',
      '電話',
      '人數',
      '狀態',
      '候補順位',
      '應付金額',
      '付款方式',
      '末 5 碼',
      '收款時間',
      '退款紀錄',
      '取消原因',
      '報名時間',
      '葷食或素食？',
      '想加強哪些？',
      '舊的題目（已停用）',
    ])
    expect(CSV_FIXED_HEADERS).toHaveLength(13)
  })

  it('空名單：只有標題列', () => {
    const rows = parse(buildRosterCsv([], QUESTIONS))
    expect(rows).toHaveLength(1)
  })

  it('每一列欄數都與標題相同，列與列用 CRLF 分隔', () => {
    const csv = buildRosterCsv([rosterSignup(), rosterSignup({ id: 'x2', code: 'B02' })], QUESTIONS)
    expect(csv.endsWith('\r\n')).toBe(true)
    const rows = parse(csv)
    expect(rows).toHaveLength(3)
    for (const r of rows) expect(r).toHaveLength(16)
  })
})

describe('buildRosterCsv：每一格的內容', () => {
  it('已收款的轉帳報名：編號、電話保留 0、金額、付款方式、末 5 碼、收款時間、報名時間', () => {
    const csv = buildRosterCsv(
      [
        rosterSignup({
          code: 'B01',
          phone: '0955888777',
          status: 'paid',
          transferLast5: '54321',
          paidAt: '2026-11-28T12:10:00.000Z',
          createdAt: '2026-11-28T01:12:00.000Z',
          answers: { 'q-food': '葷', 'q-skill': ['正手', '步法'] },
        }),
      ],
      QUESTIONS,
    )
    const [, row] = parse(csv)
    expect(row).toEqual([
      'B01',
      '陳美玲',
      '="0955888777"',
      '1',
      '已收款',
      '',
      '500',
      '報名後轉帳',
      '54321',
      '2026/11/28 20:10',
      '',
      '',
      '2026/11/28 09:12',
      '葷',
      '正手、步法',
      '',
    ])
  })

  it('電話寫成 ="09…"，原始檔裡是跳脫過的雙引號（試算表打開是文字，0 不會被吃掉）', () => {
    expect(phoneCell('0912345678')).toBe('"=""0912345678"""')
    const csv = buildRosterCsv([rosterSignup({ phone: '0912345678' })], [])
    expect(csv).toContain('"=""0912345678"""')
  })

  it('電話不是 10 碼數字時不包成公式，照一般文字處理（避免被拿來塞公式）', () => {
    expect(phoneCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`)
  })

  it('候補：狀態「候補」、候補順位、沒有應付金額', () => {
    const [, row] = parse(
      buildRosterCsv(
        [
          rosterSignup({
            status: 'waitlisted',
            effectiveStatus: 'waitlisted',
            headcount: 2,
            amount: 1000,
            waitlistPosition: 2,
          }),
        ],
        [],
      ),
    )
    expect(row![4]).toBe('候補')
    expect(row![5]).toBe('2')
    expect(row![6]).toBe('')
  })

  it('已取消：退款紀錄與取消原因', () => {
    const [, row] = parse(
      buildRosterCsv(
        [
          rosterSignup({
            status: 'cancelled',
            effectiveStatus: 'cancelled',
            refundState: 'pending',
            cancelReason: '12/18 來電說臨時要出差，不能參加。',
            amount: 1000,
          }),
        ],
        [],
      ),
    )
    expect(row![4]).toBe('已取消')
    expect(row![6]).toBe('1000')
    expect(row![10]).toBe('待處理退款')
    expect(row![11]).toBe('12/18 來電說臨時要出差，不能參加。')
  })

  it('退款紀錄的三種狀態都用教練端用語', () => {
    const states = ['pending', 'refunded', 'not_refunded'] as const
    const csv = buildRosterCsv(
      states.map((refundState, i) =>
        rosterSignup({
          id: `c${i}`,
          status: 'cancelled',
          effectiveStatus: 'cancelled',
          refundState,
        }),
      ),
      [],
    )
    const rows = parse(csv)
    expect(rows.slice(1).map((r) => r[10])).toEqual(['待處理退款', '已退款', '不退款'])
  })

  it('逾期釋出（資料庫還是待付款但期限已過）顯示「逾期釋出」', () => {
    const [, row] = parse(
      buildRosterCsv(
        [rosterSignup({ status: 'awaiting_transfer', effectiveStatus: 'expired' })],
        [],
      ),
    )
    expect(row![4]).toBe('逾期釋出')
  })

  it('現場付款・未收、已報名（免費）', () => {
    const rows = parse(
      buildRosterCsv(
        [
          rosterSignup({ status: 'registered', paymentMethod: 'onsite' }),
          rosterSignup({ status: 'registered', paymentMethod: 'free', amount: 0 }),
        ],
        [],
      ),
    )
    expect(rows[1]![4]).toBe('現場付款・未收')
    expect(rows[1]![7]).toBe('現場付款')
    expect(rows[2]![4]).toBe('已報名（免費）')
    expect(rows[2]![6]).toBe('0')
    expect(rows[2]![7]).toBe('免費')
  })

  it('停用的題目也匯出舊回答', () => {
    const [, row] = parse(
      buildRosterCsv([rosterSignup({ answers: { 'q-old': '舊回答' } })], QUESTIONS),
    )
    expect(row![15]).toBe('舊回答')
  })

  it('多選用「、」連接；「其他」照原樣', () => {
    const [, row] = parse(
      buildRosterCsv(
        [rosterSignup({ answers: { 'q-food': '其他：蛋奶素', 'q-skill': ['發球', '反手'] } })],
        QUESTIONS,
      ),
    )
    expect(row![13]).toBe('其他：蛋奶素')
    expect(row![14]).toBe('發球、反手')
  })
})

describe('公式開頭與跳脫', () => {
  it.each(['=1+1', '+886', '-5', '@SUM(A1)'])('開頭是 %s 的回答前面加單引號', (value) => {
    expect(neutralizeFormula(value)).toBe(`'${value}`)
    const [, row] = parse(buildRosterCsv([rosterSignup({ answers: { q: value } })], [Q('q')]))
    expect(row![13]).toBe(`'${value}`)
  })

  it('姓名、取消原因、題目標題也一樣擋公式', () => {
    const csv = buildRosterCsv(
      [rosterSignup({ name: '=cmd', cancelReason: '@x', status: 'cancelled' })],
      [{ id: 'q', label: '=題目', kind: 'short_text' }],
    )
    const rows = parse(csv)
    expect(rows[0]![13]).toBe("'=題目")
    expect(rows[1]![1]).toBe("'=cmd")
    expect(rows[1]![11]).toBe("'@x")
  })

  it('中間有 = + - @ 的不處理', () => {
    expect(neutralizeFormula('a=b')).toBe('a=b')
    expect(neutralizeFormula('0912-345')).toBe('0912-345')
  })

  it('逗號、雙引號、換行用雙引號包起來，雙引號寫兩次', () => {
    expect(csvField('a,b')).toBe('"a,b"')
    expect(csvField('他說"好"')).toBe('"他說""好"""')
    expect(csvField('第一行\n第二行')).toBe('"第一行\n第二行"')
    expect(csvField('a\r\nb')).toBe('"a\r\nb"')
    expect(csvField('沒事')).toBe('沒事')

    const [, row] = parse(
      buildRosterCsv([rosterSignup({ answers: { q: '跟妹妹,一起"來"\n謝謝' } })], [Q('q')]),
    )
    expect(row![13]).toBe('跟妹妹,一起"來"\n謝謝')
  })
})

describe('不匯出報名連結的隨機字串與來源雜湊', () => {
  it('就算傳進來的物件多帶了這兩個欄位，也不會出現在檔案裡', () => {
    const leaked = {
      ...rosterSignup(),
      access_token: 'deadbeefdeadbeefdeadbeefdeadbeef',
      accessToken: 'cafebabecafebabecafebabecafebabe',
      source_hash: 'hash-should-not-appear',
    }
    const csv = buildRosterCsv([leaked], QUESTIONS)
    expect(csv).not.toContain('deadbeef')
    expect(csv).not.toContain('cafebabe')
    expect(csv).not.toContain('hash-should-not-appear')
  })
})

describe('檔名與下載標頭', () => {
  it('檔名：〈活動名稱〉-報名名單-〈台灣日期〉.csv', () => {
    // 2026-12-20T16:30Z 是台灣 12/21 00:30
    expect(rosterFileName('新春桌球體驗營', new Date('2026-12-20T16:30:00.000Z'))).toBe(
      '新春桌球體驗營-報名名單-2026-12-21.csv',
    )
  })

  it('檔名不能用的字換成底線', () => {
    expect(rosterFileName('A/B:C*?"<>|', NOW)).toBe('A_B_C______-報名名單-2026-12-10.csv')
  })

  it('Content-Disposition 同時有英數字的後備檔名與 UTF-8 編碼的中文檔名', () => {
    const name = rosterFileName("桌球(初階)'s 營", NOW)
    const header = rosterContentDisposition(name, NOW)
    expect(header).toMatch(/^attachment; /)
    expect(header).toContain('filename="event-roster-2026-12-10.csv"')
    const encoded = header.match(/filename\*=UTF-8''(.+)$/)![1]!
    // RFC 5987：' ( ) 也要編碼
    expect(encoded).not.toMatch(/['()]/)
    expect(decodeURIComponent(encoded)).toBe(name)
    // 後備檔名只有 ASCII
    expect(header.split('filename*')[0]).toMatch(/^[\x20-\x7e]*$/)
  })
})

function Q(id: string): CsvQuestion {
  return { id, label: '題目', kind: 'short_text' }
}
