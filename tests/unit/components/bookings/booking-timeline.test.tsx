import { render, screen } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import { BookingTimeline } from '@/components/bookings/booking-timeline'
import type { TimelineEntry } from '@/lib/activity-log'

const entries: TimelineEntry[] = [
  {
    id: 'a1',
    event: 'booking.created',
    actorRole: 'customer',
    actorName: '陳小明',
    reason: null,
    detail: { purchase_id: 'p1' },
    createdAt: '2026-11-28T02:02:00Z',
  },
  {
    id: 'a2',
    event: 'booking.confirmed',
    actorRole: 'system',
    actorName: null,
    reason: null,
    detail: { auto: true, trigger: 'min_attendance' },
    createdAt: '2026-11-28T02:02:00Z',
  },
  {
    id: 'a3',
    event: 'booking.cancelled',
    actorRole: 'staff',
    actorName: '林助教',
    reason: '場地臨時整修，這堂先取消',
    detail: { category: 'coach_cancelled', disposition: 'refunded', class_returned: true },
    createdAt: '2026-12-01T13:14:00Z',
  },
]

function rowTexts() {
  return screen.getAllByRole('listitem').map((li) => li.textContent ?? '')
}

describe('BookingTimeline', () => {
  it('依時間顯示每一筆，新的在上', () => {
    render(<BookingTimeline entries={entries} viewer="tenant" />)
    const rows = rowTexts()
    expect(rows).toHaveLength(3)
    expect(rows[0]).toContain('取消預約，已退回 1 堂')
    expect(rows[1]).toContain('預約已確認')
    expect(rows[2]).toContain('建立預約，使用 1 堂')
  })

  it('教練端顯示操作人名稱與身分', () => {
    render(<BookingTimeline entries={entries} viewer="tenant" />)
    const rows = rowTexts()
    expect(rows[0]).toContain('林助教（助教）')
    expect(rows[1]).toContain('系統')
    expect(rows[2]).toContain('陳小明（學員）')
  })

  it('學員端不出現 Owner、助教與操作人名稱，只寫「您／教練／系統」', () => {
    const withOwner: TimelineEntry[] = [
      entries[0]!,
      entries[1]!,
      {
        id: 'a4',
        event: 'booking.confirmed',
        actorRole: 'owner',
        actorName: '王教練',
        reason: null,
        detail: {},
        createdAt: '2026-11-29T02:00:00Z',
      },
      entries[2]!,
    ]
    const { container } = render(<BookingTimeline entries={withOwner} viewer="customer" />)
    const text = container.textContent ?? ''
    expect(text).not.toContain('Owner')
    expect(text).not.toContain('助教')
    expect(text).not.toContain('王教練')
    expect(text).not.toContain('陳小明')
    const rows = rowTexts()
    expect(rows[0]).toContain('教練 · 原因：')
    expect(rows[1]).toContain('教練')
    expect(rows[2]).toContain('系統')
    expect(rows[3]).toContain('您')
  })

  it('有原因的列顯示「原因：」', () => {
    render(<BookingTimeline entries={entries} viewer="tenant" />)
    const rows = rowTexts()
    expect(rows[0]).toContain('原因：場地臨時整修，這堂先取消')
    expect(rows[1]).not.toContain('原因：')
  })

  it('空陣列顯示 emptyHint，未指定時顯示「尚無紀錄」', () => {
    const { rerender } = render(<BookingTimeline entries={[]} viewer="tenant" />)
    expect(screen.getByText('尚無紀錄')).toBeInTheDocument()
    rerender(
      <BookingTimeline
        entries={[]}
        viewer="tenant"
        emptyHint="只有這個時段的教練或 Owner 可以查看歷程"
      />,
    )
    expect(screen.getByText('只有這個時段的教練或 Owner 可以查看歷程')).toBeInTheDocument()
  })

  it('未知事件顯示「其他紀錄」而不是事件代碼', () => {
    const { container } = render(
      <BookingTimeline
        entries={[
          {
            id: 'x1',
            event: 'booking.something_new',
            actorRole: 'system',
            actorName: null,
            reason: null,
            detail: {},
            createdAt: '2026-11-28T02:02:00Z',
          },
        ]}
        viewer="tenant"
      />,
    )
    expect(screen.getByText('其他紀錄')).toBeInTheDocument()
    expect(container.textContent).not.toContain('something_new')
  })

  it('取消類別與堂數處理反映在第一行', () => {
    render(
      <BookingTimeline
        entries={[
          {
            id: 'r1',
            event: 'booking.cancelled',
            actorRole: 'owner',
            actorName: null,
            reason: '時段臨時有事',
            detail: { category: 'coach_rejected', disposition: 'refunded', class_returned: true },
            createdAt: '2026-11-28T02:02:00Z',
          },
          {
            id: 'r2',
            event: 'booking.cancelled',
            actorRole: 'customer',
            actorName: null,
            reason: '工作',
            detail: { category: 'customer', disposition: 'forfeited', class_returned: false },
            createdAt: '2026-11-29T02:02:00Z',
          },
        ]}
        viewer="tenant"
      />,
    )
    const rows = rowTexts()
    expect(rows[0]).toContain('取消預約，不退回')
    expect(rows[1]).toContain('拒絕預約，已退回 1 堂')
    expect(rows[1]).toContain('Owner · 原因：時段臨時有事')
  })

  it('時間以台灣時間顯示為 MM/dd HH:mm（不受執行環境時區影響）', () => {
    render(<BookingTimeline entries={entries.slice(0, 1)} viewer="tenant" />)
    const time = screen.getByRole('listitem').querySelector('time')
    expect(time?.textContent).toBe('11/28 10:02')
    expect(time?.getAttribute('dateTime')).toBe('2026-11-28T02:02:00Z')
  })
})

// 第 2 階段：請假申請、補堂發放、新的取消類別。用語取自 booking-terms 的 describeActivity，元件不另寫一份
describe('BookingTimeline：第 2 階段的事件', () => {
  const entry = (
    id: string,
    event: string,
    actorRole: TimelineEntry['actorRole'],
    detail: Record<string, unknown> = {},
    reason: string | null = null,
    actorName: string | null = null,
  ): TimelineEntry => ({
    id,
    event,
    actorRole,
    actorName,
    reason,
    detail,
    createdAt: `2026-12-0${id.length}T02:00:00Z`,
  })

  const leaveFlow: TimelineEntry[] = [
    entry('l1', 'leave_request.submitted', 'customer', {}, '家裡臨時有事', '陳小明'),
    entry('l2', 'leave_request.reminded', 'system'),
    entry('l3', 'leave_request.rejected', 'staff', {}, '名額已經排滿', '林助教'),
    entry('l4', 'leave_request.auto_rejected', 'system'),
    entry('l5', 'leave_request.approved_reschedule', 'owner', {}, null, '王教練'),
    entry('l6', 'leave_request.approved_refund', 'owner', {}, '好的', '王教練'),
    entry('l7', 'leave_request.withdrawn', 'customer'),
    entry('l8', 'leave_request.voided', 'system', { cause: 'checked_in' }),
    entry('l9', 'purchase.makeup_issued', 'system', { expires_at: '2027-01-01T00:00:00Z' }),
  ]

  it('教練端：每個新事件都有白話說明，不顯示「其他紀錄」或事件代碼', () => {
    const { container } = render(<BookingTimeline entries={leaveFlow} viewer="tenant" />)
    const text = container.textContent ?? ''
    expect(text).not.toContain('其他紀錄')
    expect(text).not.toMatch(/leave_request|makeup_issued|auto_rejected/)
    for (const phrase of [
      '學員送出請假申請',
      '系統再次提醒教練處理請假申請',
      '助教不同意請假申請',
      '開課前沒有處理，系統自動視為不同意請假申請',
      'Owner同意請假申請（改期）',
      'Owner同意請假申請（退回）',
      '學員撤回請假申請',
      '學員已簽到，請假申請失效',
      '系統發放補堂 1 堂',
    ]) {
      expect(text).toContain(phrase)
    }
  })

  it('教練處理請假時填的文字顯示為「處理說明」；學員的請假原因仍是「原因」', () => {
    render(<BookingTimeline entries={leaveFlow} viewer="tenant" />)
    const rows = rowTexts()
    const submitted = rows.find((r) => r.includes('送出請假申請'))
    const rejected = rows.find((r) => r.includes('不同意請假申請') && !r.includes('系統自動'))
    const refund = rows.find((r) => r.includes('同意請假申請（退回）'))
    expect(submitted).toContain('陳小明（學員） · 原因：家裡臨時有事')
    expect(rejected).toContain('林助教（助教） · 處理說明：名額已經排滿')
    expect(refund).toContain('處理說明：好的')
    expect(rejected).not.toContain('原因：')
  })

  it('學員端：不出現 Owner、助教與操作人名稱', () => {
    const { container } = render(<BookingTimeline entries={leaveFlow} viewer="customer" />)
    const text = container.textContent ?? ''
    for (const word of ['Owner', '助教', '王教練', '林助教', '陳小明']) {
      expect(text).not.toContain(word)
    }
    expect(text).toContain('教練不同意請假申請')
    expect(text).toContain('教練同意請假申請（改期）')
    expect(text).toContain('處理說明：名額已經排滿')
    const rows = rowTexts()
    expect(rows.find((r) => r.includes('送出請假申請'))).toContain('您 · 原因：家裡臨時有事')
  })

  it('學員端看自己做的事：句首不寫「學員」，第二行是「您」（示意圖 M2）', () => {
    const own: TimelineEntry[] = [
      entry('s1', 'leave_request.submitted', 'customer', {
        requested_slot_id: 'slot-9',
        requested_start_at: '2026-12-06T06:00:00Z',
      }),
      entry('s22', 'leave_request.withdrawn', 'customer'),
      entry('s333', 'booking.cancelled', 'customer', {
        category: 'customer',
        disposition: 'refunded',
        refund_result: 'makeup',
      }),
    ]
    const { container, unmount } = render(<BookingTimeline entries={own} viewer="customer" />)
    expect(container.textContent).not.toContain('學員')
    const lines = [...container.querySelectorAll('li')].map((li) => [
      li.querySelector('div > div')?.textContent,
      li.querySelector('div > div:last-child')?.textContent,
    ])
    expect(lines).toEqual([
      ['取消預約・改發補堂 1 堂', '您'],
      ['撤回請假申請', '您'],
      ['送出請假申請（想改到 12/6 14:00）', '您'],
    ])
    unmount()
    // 教練端照舊寫「學員」
    render(<BookingTimeline entries={own} viewer="tenant" />)
    const tenantRows = rowTexts()
    expect(tenantRows[2]).toContain('學員送出請假申請（想改到 12/6 14:00）')
    expect(tenantRows[1]).toContain('學員撤回請假申請')
    expect(tenantRows[0]).toContain('學員取消・改發補堂 1 堂')
  })

  it('第 2 階段的取消：臨時取消、請假、關閉時段、改發補堂、沒有可退回的堂數', () => {
    const cancels: TimelineEntry[] = [
      entry('c1', 'booking.cancelled', 'owner', {
        category: 'late_cancel',
        disposition: 'forfeited',
        class_returned: false,
      }),
      entry('c22', 'booking.cancelled', 'staff', {
        category: 'leave',
        disposition: 'refunded',
        refund_result: 'returned',
      }),
      entry('c333', 'booking.cancelled', 'staff', {
        category: 'coach_cancelled',
        disposition: 'refunded',
        refund_result: 'returned',
        via: 'slot_closed',
      }),
      entry('c4444', 'booking.cancelled', 'owner', {
        category: 'coach_cancelled',
        disposition: 'refunded',
        refund_result: 'makeup',
        class_returned: false,
      }),
      entry('c55555', 'booking.cancelled', 'owner', {
        category: 'coach_cancelled',
        disposition: 'refunded',
        refund_result: 'none',
        class_returned: false,
      }),
    ]
    render(<BookingTimeline entries={cancels} viewer="customer" />)
    const rows = rowTexts().reverse() // 畫面新的在上，轉回舊到新
    expect(rows[0]).toContain('學員臨時取消（教練代登）・不退回')
    expect(rows[1]).toContain('請假・退回')
    expect(rows[2]).toContain('教練取消（關閉時段）・退回')
    expect(rows[3]).toContain('教練取消・改發補堂 1 堂')
    expect(rows[4]).toContain('教練取消・沒有可退回的堂數')
  })

  describe('堂數退回失敗（堂數資料對不上，系統沒有退回）', () => {
    const failed = (
      id: string,
      actorRole: TimelineEntry['actorRole'],
      cancelDetail: Record<string, unknown>,
    ): TimelineEntry[] => [
      entry(id, 'booking.cancelled', actorRole, {
        ...cancelDetail,
        disposition: 'forfeited',
        refund_result: 'none',
        class_returned: false,
      }),
      entry(`${id}f`, 'booking.refund_failed', actorRole, {
        reason: 'ledger_mismatch',
        purchase_id: 'p1',
        context: 'cancel_booking',
      }),
    ]
    const TENANT_TEXT = '堂數退回失敗：堂數資料對不上，系統沒有退回堂數，請聯絡平台客服協助處理。'
    const CUSTOMER_TEXT = '這堂課的堂數沒有退回，請聯絡教練。'

    it('教練端：寫明要人工處理；學員端：請學員聯絡教練', () => {
      const list = failed('e1', 'owner', { category: 'coach_cancelled' })
      const { unmount } = render(<BookingTimeline entries={list} viewer="tenant" />)
      expect(rowTexts()[0]).toContain(TENANT_TEXT)
      unmount()
      render(<BookingTimeline entries={list} viewer="customer" />)
      const rows = rowTexts()
      expect(rows[0]).toContain(CUSTOMER_TEXT)
      expect(rows[0]).not.toContain('平台')
    })

    it('不顯示事件代碼、欄位名，也不出現禁用詞', () => {
      for (const viewer of ['tenant', 'customer'] as const) {
        const { container, unmount } = render(
          <BookingTimeline
            entries={failed('e2', 'system', { category: 'under_min' })}
            viewer={viewer}
          />,
        )
        const text = container.textContent ?? ''
        expect(text).not.toMatch(/refund_failed|ledger_mismatch|purchase_id|forfeited|其他紀錄/)
        for (const word of ['套裝', '課卡', '套票', '已完成', '未到場', '退還']) {
          expect(text).not.toContain(word)
        }
        unmount()
      }
    })

    it('取消那一行：說「堂數沒有退回」，不說成「不退回」（那是臨時取消、逾期取消的說法）', () => {
      const cases: Array<[TimelineEntry['actorRole'], Record<string, unknown>, string]> = [
        ['owner', { category: 'coach_cancelled' }, '教練取消・堂數沒有退回'],
        ['customer', { category: 'customer' }, '學員取消・堂數沒有退回'],
        [
          'staff',
          { category: 'coach_cancelled', via: 'slot_closed' },
          '教練取消（關閉時段）・堂數沒有退回',
        ],
        ['owner', { category: 'leave', leave_source: 'request' }, '請假・堂數沒有退回'],
        ['system', { category: 'under_min' }, '人數不足・堂數沒有退回'],
      ]
      for (const viewer of ['tenant', 'customer'] as const) {
        for (const [role, detail, tenantWant] of cases) {
          // 2026-12-02：學員看自己取消的那筆，句首不寫「學員」（describeActivity）；教練端不變
          const want =
            viewer === 'customer' && role === 'customer' ? '取消預約・堂數沒有退回' : tenantWant
          const { unmount } = render(
            <BookingTimeline entries={failed('e3', role, detail).slice(0, 1)} viewer={viewer} />,
          )
          const row = rowTexts()[0]!
          expect(row).toContain(want)
          expect(row).not.toContain('不退回')
          expect(row).not.toContain('臨時取消')
          unmount()
        }
      }
    })

    it('學員臨時取消（教練代登）的「不退回」維持原說法', () => {
      render(
        <BookingTimeline
          entries={[
            entry('t1', 'booking.cancelled', 'owner', {
              category: 'late_cancel',
              disposition: 'forfeited',
              class_returned: false,
            }),
          ]}
          viewer="tenant"
        />,
      )
      expect(rowTexts()[0]).toContain('學員臨時取消（教練代登）・不退回')
    })
  })

  it('第 2 階段一般的教練取消（已退回原購買）維持原本的說法', () => {
    render(
      <BookingTimeline
        entries={[
          entry('k1', 'booking.cancelled', 'owner', {
            category: 'coach_cancelled',
            disposition: 'refunded',
            class_returned: true,
            refund_result: 'returned',
          }),
        ]}
        viewer="tenant"
      />,
    )
    expect(rowTexts()[0]).toContain('取消預約，已退回 1 堂')
  })
})
