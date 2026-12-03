import { render, screen, within } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import { LeaveRequestPanel, type LeaveRequestView } from '@/components/bookings/leave-request-panel'

const SLOT = { id: 'slot-2', startAt: '2026-12-06T06:00:00Z', endAt: '2026-12-06T07:00:00Z' }

function req(overrides: Partial<LeaveRequestView> = {}): LeaveRequestView {
  return {
    id: 'lr-1',
    status: 'pending',
    reason: '臨時要加班，趕不過去',
    requestedSlot: null,
    handledAt: null,
    handleNote: null,
    handledBySystem: false,
    createdAt: '2026-12-02T13:40:00Z',
    ...overrides,
  }
}

const HANDLED = '2026-12-02T14:05:00Z'

describe('LeaveRequestPanel', () => {
  it('沒有申請時不顯示任何東西', () => {
    const { container } = render(<LeaveRequestPanel viewer="customer" requests={[]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('審核中：狀態、原因、送出時間、固定提示', () => {
    render(<LeaveRequestPanel viewer="customer" requests={[req()]} />)
    expect(screen.getByText('審核中')).toBeInTheDocument()
    expect(screen.getByText('臨時要加班，趕不過去')).toBeInTheDocument()
    expect(screen.getByText('12/2 21:40')).toBeInTheDocument()
    expect(screen.getByText('教練在開課前沒處理，就視為不同意。')).toBeInTheDocument()
    expect(screen.queryByText('結果')).toBeNull()
    expect(screen.queryByText('處理時間')).toBeNull()
  })

  it('同意改期：結果寫改到哪一堂', () => {
    render(
      <LeaveRequestPanel
        viewer="customer"
        requests={[req({ status: 'approved_reschedule', requestedSlot: SLOT, handledAt: HANDLED })]}
      />,
    )
    expect(screen.getByText('同意改期')).toBeInTheDocument()
    expect(
      screen.getByText('已改期到 2026/12/06（日）14:00，這堂的堂數轉到新的預約'),
    ).toBeInTheDocument()
    expect(screen.getByText('12/2 22:05')).toBeInTheDocument()
  })

  it('同意退回：結果寫退回 1 堂', () => {
    render(
      <LeaveRequestPanel
        viewer="customer"
        requests={[req({ status: 'approved_refund', handledAt: HANDLED })]}
      />,
    )
    expect(screen.getByText('同意退回')).toBeInTheDocument()
    expect(screen.getByText('這堂課已取消，退回 1 堂')).toBeInTheDocument()
  })

  it('不同意（教練親自處理）：照常上課，學員端提示不能再送', () => {
    render(
      <LeaveRequestPanel
        viewer="customer"
        requests={[req({ status: 'rejected', handledAt: HANDLED, handleNote: '這週已經排滿' })]}
      />,
    )
    expect(screen.getByText('不同意')).toBeInTheDocument()
    expect(screen.getByText('這堂課照常上課')).toBeInTheDocument()
    expect(screen.getByText('這筆預約不能再送請假申請。有問題請直接聯絡教練。')).toBeInTheDocument()
    expect(screen.getByText('12/2 22:05')).toBeInTheDocument()
  })

  it('已撤回：結果寫撤回時間，學員端寫「您」、教練端寫「學員」', () => {
    const r = req({ status: 'withdrawn', handledAt: '2026-12-02T13:55:00Z' })
    const { unmount } = render(<LeaveRequestPanel viewer="customer" requests={[r]} />)
    expect(screen.getByText('已撤回')).toBeInTheDocument()
    expect(screen.getByText('您在 12/2 21:55 撤回了這次申請')).toBeInTheDocument()
    expect(screen.queryByText('處理時間')).toBeNull()
    unmount()

    render(<LeaveRequestPanel viewer="tenant" requests={[r]} />)
    expect(screen.getByText('學員在 12/2 21:55 撤回了這次申請')).toBeInTheDocument()
  })

  it('已失效：用共用判斷的說法，處理時間標系統', () => {
    render(
      <LeaveRequestPanel
        viewer="customer"
        requests={[req({ status: 'void', handledAt: HANDLED, handledBySystem: true })]}
      />,
    )
    expect(screen.getByText('已失效')).toBeInTheDocument()
    expect(screen.getByText('預約已取消、改期或已簽到，這筆申請自動失效')).toBeInTheDocument()
    expect(screen.getByText('12/2 22:05（系統）')).toBeInTheDocument()
  })

  it('系統自動不同意：學員端與教練端各自的說法', () => {
    const r = req({
      status: 'rejected',
      handledAt: '2026-12-03T11:00:00Z',
      handledBySystem: true,
    })
    const { unmount } = render(<LeaveRequestPanel viewer="customer" requests={[r]} />)
    expect(screen.getByText('不同意')).toBeInTheDocument()
    expect(
      screen.getByText('教練在開課前沒有處理，系統自動視為不同意。這堂課照常上課'),
    ).toBeInTheDocument()
    expect(screen.getByText('12/3 19:00（系統）')).toBeInTheDocument()
    unmount()

    // 教練端：說法放在狀態標籤旁（M8），文字取自 leaveStatusForViewer 的 detail；結果只寫照常上課
    render(<LeaveRequestPanel viewer="tenant" requests={[r]} />)
    expect(screen.getByText('（開課前沒有處理，系統自動視為不同意）')).toBeInTheDocument()
    expect(screen.getByText('這堂課照常上課')).toBeInTheDocument()
  })

  it('教練親自不同意時，教練端標籤旁不帶系統說法', () => {
    render(
      <LeaveRequestPanel
        viewer="tenant"
        requests={[req({ status: 'rejected', handledAt: HANDLED, handleNote: '排滿了' })]}
      />,
    )
    expect(screen.queryByText(/系統自動視為不同意/)).toBeNull()
    expect(screen.queryByText(/不能再送請假申請/)).toBeNull()
  })

  it('voidCause：認得的原因照示意圖句型顯示，不認得或沒有時用共用說法', () => {
    const base = { status: 'void' as const, handledAt: HANDLED, handledBySystem: true }
    const cases = [
      ['booking_cancelled', '這堂課後來有別的變動（這筆預約已取消），這次申請不用處理了'],
      ['booking_rescheduled', '這堂課後來有別的變動（這筆預約已改期），這次申請不用處理了'],
      ['checked_in', '這堂課後來有別的變動（這堂課已簽到），這次申請不用處理了'],
    ] as const
    for (const [cause, text] of cases) {
      const { unmount } = render(
        <LeaveRequestPanel viewer="customer" requests={[req({ ...base, voidCause: cause })]} />,
      )
      expect(screen.getByText(text)).toBeInTheDocument()
      unmount()
    }

    const fallback = '預約已取消、改期或已簽到，這筆申請自動失效'
    const unknown = req({
      ...base,
      voidCause: 'slot_closed' as unknown as LeaveRequestView['voidCause'],
    })
    const { unmount } = render(<LeaveRequestPanel viewer="tenant" requests={[unknown]} />)
    expect(screen.getByText(fallback)).toBeInTheDocument()
    expect(screen.queryByText(/slot_closed/)).toBeNull()
    unmount()

    render(<LeaveRequestPanel viewer="customer" requests={[req({ ...base, voidCause: null })]} />)
    expect(screen.getByText(fallback)).toBeInTheDocument()
  })

  it('newBookingHref：有值時「已改期到…」連到新預約，沒有值時是純文字', () => {
    const base = { status: 'approved_reschedule' as const, requestedSlot: SLOT, handledAt: HANDLED }
    const { unmount } = render(
      <LeaveRequestPanel
        viewer="customer"
        requests={[req({ ...base, newBookingHref: '/my-bookings/new-1' })]}
      />,
    )
    const link = screen.getByRole('link', { name: '已改期到 2026/12/06（日）14:00' })
    expect(link).toHaveAttribute('href', '/my-bookings/new-1')
    expect(link.parentElement).toHaveTextContent(
      '已改期到 2026/12/06（日）14:00，這堂的堂數轉到新的預約',
    )
    unmount()

    render(
      <LeaveRequestPanel viewer="customer" requests={[req({ ...base, newBookingHref: null })]} />,
    )
    expect(screen.queryByRole('link')).toBeNull()
    expect(
      screen.getByText('已改期到 2026/12/06（日）14:00，這堂的堂數轉到新的預約'),
    ).toBeInTheDocument()
  })

  it('handledByLabel：教練端有值時顯示「處理人：名稱 · 時間」，沒有值時只顯示處理時間', () => {
    const base = { status: 'approved_refund' as const, handledAt: HANDLED }
    const { unmount } = render(
      <LeaveRequestPanel viewer="tenant" requests={[req({ ...base, handledByLabel: 'Owner' })]} />,
    )
    expect(screen.getByText('處理人')).toBeInTheDocument()
    expect(screen.getByText('Owner · 12/2 22:05')).toBeInTheDocument()
    expect(screen.queryByText('處理時間')).toBeNull()
    unmount()

    render(
      <LeaveRequestPanel viewer="tenant" requests={[req({ ...base, handledByLabel: null })]} />,
    )
    expect(screen.queryByText('處理人')).toBeNull()
    expect(screen.getByText('處理時間')).toBeInTheDocument()
    expect(screen.getByText('12/2 22:05')).toBeInTheDocument()
  })

  it('handledByLabel：學員端即使傳了也不顯示處理人', () => {
    const { container } = render(
      <LeaveRequestPanel
        viewer="customer"
        requests={[
          req({ status: 'approved_refund', handledAt: HANDLED, handledByLabel: '林助教' }),
        ]}
      />,
    )
    expect(screen.queryByText('處理人')).toBeNull()
    expect(container.textContent).not.toContain('林助教')
    expect(screen.getByText('12/2 22:05')).toBeInTheDocument()
  })

  it('requestedSlot.note：有值時用「 · 」接在時間後面', () => {
    render(
      <LeaveRequestPanel
        viewer="tenant"
        requests={[req({ requestedSlot: { ...SLOT, note: '王教練的時段（還有名額）' } })]}
      />,
    )
    expect(
      screen.getByText('2026/12/06（日）14:00–15:00 · 王教練的時段（還有名額）'),
    ).toBeInTheDocument()
  })

  it('審核中的固定提示只在學員端顯示', () => {
    const tip = '教練在開課前沒處理，就視為不同意。'
    const { unmount } = render(<LeaveRequestPanel viewer="customer" requests={[req()]} />)
    expect(screen.getByText(tip)).toBeInTheDocument()
    unmount()

    render(<LeaveRequestPanel viewer="tenant" requests={[req()]} />)
    expect(screen.getByText('審核中')).toBeInTheDocument()
    expect(screen.queryByText(tip)).toBeNull()
  })

  it('有附時段顯示時段，沒附時照示意圖的說法', () => {
    const { unmount } = render(
      <LeaveRequestPanel viewer="customer" requests={[req({ requestedSlot: SLOT })]} />,
    )
    expect(screen.getByText('2026/12/06（日）14:00–15:00')).toBeInTheDocument()
    unmount()

    const { unmount: unmount2 } = render(<LeaveRequestPanel viewer="customer" requests={[req()]} />)
    expect(screen.getByText('沒有指定')).toBeInTheDocument()
    unmount2()

    render(<LeaveRequestPanel viewer="tenant" requests={[req()]} />)
    expect(screen.getByText('學員沒有指定')).toBeInTheDocument()
  })

  it('有處理說明才顯示：學員端標「教練的說明」、教練端標「處理說明」', () => {
    const withNote = req({ status: 'approved_refund', handledAt: HANDLED, handleNote: '早日康復' })
    const { unmount } = render(<LeaveRequestPanel viewer="customer" requests={[withNote]} />)
    expect(screen.getByText('教練的說明')).toBeInTheDocument()
    expect(screen.getByText('早日康復')).toBeInTheDocument()
    unmount()

    const { unmount: unmount2 } = render(
      <LeaveRequestPanel viewer="tenant" requests={[withNote]} />,
    )
    expect(screen.getByText('處理說明')).toBeInTheDocument()
    unmount2()

    render(
      <LeaveRequestPanel
        viewer="customer"
        requests={[req({ status: 'approved_refund', handledAt: HANDLED, handleNote: '  ' })]}
      />,
    )
    expect(screen.queryByText('教練的說明')).toBeNull()
  })

  it('actions 只跟審核中的那一筆一起顯示', () => {
    render(
      <LeaveRequestPanel
        viewer="customer"
        requests={[
          req({ id: 'new', status: 'pending', reason: '第二次' }),
          req({ id: 'old', status: 'withdrawn', reason: '第一次', handledAt: HANDLED }),
        ]}
        actions={<button type="button">撤回</button>}
      />,
    )
    const items = screen.getAllByRole('listitem')
    expect(within(items[0]!).getByRole('button', { name: '撤回' })).toBeInTheDocument()
    expect(within(items[1]!).queryByRole('button')).toBeNull()
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('沒有審核中的申請時不顯示 actions', () => {
    render(
      <LeaveRequestPanel
        viewer="tenant"
        requests={[req({ status: 'approved_refund', handledAt: HANDLED })]}
        actions={<button type="button">送出處理</button>}
      />,
    )
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('多筆時照傳入的順序顯示', () => {
    render(
      <LeaveRequestPanel
        viewer="customer"
        requests={[
          req({ id: 'a', status: 'pending', reason: '第三次' }),
          req({ id: 'b', status: 'withdrawn', reason: '第二次', handledAt: HANDLED }),
          req({
            id: 'c',
            status: 'void',
            reason: '第一次',
            handledAt: HANDLED,
            handledBySystem: true,
          }),
        ]}
      />,
    )
    const items = screen.getAllByRole('listitem')
    expect(items.map((li) => within(li).getByText(/^第.次$/).textContent)).toEqual([
      '第三次',
      '第二次',
      '第一次',
    ])
  })

  it('學員端整段文字不出現 Owner、助教', () => {
    const all: LeaveRequestView[] = [
      req({ id: '1', status: 'pending', requestedSlot: SLOT }),
      req({
        id: '2',
        status: 'approved_reschedule',
        requestedSlot: SLOT,
        handledAt: HANDLED,
        handleNote: '週六見',
      }),
      req({ id: '3', status: 'approved_refund', handledAt: HANDLED }),
      req({ id: '4', status: 'rejected', handledAt: HANDLED, handleNote: '排滿了' }),
      req({ id: '5', status: 'rejected', handledAt: HANDLED, handledBySystem: true }),
      req({ id: '6', status: 'withdrawn', handledAt: HANDLED }),
      req({ id: '7', status: 'void', handledAt: HANDLED, handledBySystem: true }),
    ]
    const { container } = render(<LeaveRequestPanel viewer="customer" requests={all} />)
    expect(container.textContent).not.toContain('Owner')
    expect(container.textContent).not.toContain('助教')
    expect(container.textContent).not.toMatch(/pending|approved|rejected|withdrawn|void/)
  })
})
