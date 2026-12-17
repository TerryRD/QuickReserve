import { render, screen, fireEvent } from '@testing-library/react'
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { FORBIDDEN_TERMS } from '@/lib/booking-terms'
import type { RescheduleDay } from '@/app/(tenant)/bookings/[bookingId]/reschedule/reschedule-options'

const execute = vi.hoisted(() => vi.fn())
const push = vi.hoisted(() => vi.fn())

vi.mock('next-safe-action/hooks', () => ({
  useAction: () => ({ execute, executeAsync: vi.fn(), isPending: false }),
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }))
vi.mock('@/app/(tenant)/bookings/actions', () => ({
  confirmBookingAction: { name: 'confirm' },
  cancelBookingByTenantAction: { name: 'cancel' },
  lateCancelBookingAction: { name: 'late_cancel' },
  rescheduleBookingByTenantAction: { name: 'reschedule' },
}))

import { TenantBookingActionButtons } from '@/app/(tenant)/bookings/booking-actions'
import RescheduleForm from '@/app/(tenant)/bookings/[bookingId]/reschedule/reschedule-form'

const BOOKING_ID = '11111111-1111-4111-8111-111111111111'

/** 畫面上連結與按鈕的文字，依出現順序 */
function controlNames() {
  return Array.from(document.body.querySelectorAll('a, button')).map((el) => el.textContent)
}

beforeEach(() => {
  execute.mockReset()
  push.mockReset()
})

describe('教練端預約的操作按鈕 TenantBookingActionButtons', () => {
  it('依傳入的順序顯示；處理請假連到明細頁、代改期連到代改期畫面', () => {
    render(
      <TenantBookingActionButtons
        bookingId={BOOKING_ID}
        actions={['handle_leave', 'cancel', 'reschedule']}
      />,
    )
    expect(screen.getByRole('link', { name: '處理請假' })).toHaveAttribute(
      'href',
      `/bookings/${BOOKING_ID}`,
    )
    expect(screen.getByRole('button', { name: '取消' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '代改期' })).toHaveAttribute(
      'href',
      `/bookings/${BOOKING_ID}/reschedule`,
    )
    expect(screen.queryByRole('button', { name: '學員臨時取消' })).not.toBeInTheDocument()
    const names = controlNames()
    expect(names).toEqual(['處理請假', '取消', '代改期'])
  })

  it('明細頁的組合：取消、代改期、學員臨時取消', () => {
    render(
      <TenantBookingActionButtons
        bookingId={BOOKING_ID}
        actions={['cancel', 'reschedule', 'late_cancel']}
      />,
    )
    const names = controlNames()
    expect(names).toEqual(['取消', '代改期', '學員臨時取消'])
  })

  it('待確認：確認、拒絕', () => {
    render(<TenantBookingActionButtons bookingId={BOOKING_ID} actions={['confirm', 'reject']} />)
    const names = screen.getAllByRole('button').map((el) => el.textContent)
    expect(names).toEqual(['確認', '拒絕'])
  })

  it('沒有任何動作 → 什麼都不顯示', () => {
    const { container } = render(<TenantBookingActionButtons bookingId={BOOKING_ID} actions={[]} />)
    expect(container).toBeEmptyDOMElement()
  })
})

const DAYS: RescheduleDay[] = [
  {
    key: '2026-12-05',
    label: '12/05（六）',
    slots: [
      { id: 'slot-a', timeLabel: '10:00–11:00', memberName: '阿明助教', seatsLabel: '2/4 人' },
      { id: 'slot-b', timeLabel: '14:00–15:00', memberName: '王教練', seatsLabel: null },
    ],
  },
]

describe('代改期表單 RescheduleForm（示意圖 M10）', () => {
  function renderForm() {
    render(<RescheduleForm bookingId={BOOKING_ID} days={DAYS} />)
  }
  const submit = () => screen.getByRole('button', { name: '確認改期' })

  it('依日期列出時段，標出負責成員與團班人數；返回連到明細頁', () => {
    renderForm()
    expect(screen.getByText('12/05（六）')).toBeInTheDocument()
    expect(
      screen.getByRole('radio', { name: /10:00–11:00.*阿明助教.*2\/4 人/ }),
    ).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /14:00–15:00.*王教練/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '返回' })).toHaveAttribute(
      'href',
      `/bookings/${BOOKING_ID}`,
    )
  })

  it('沒選時段或沒填原因不能送出；兩者都有才送出（原因去頭尾空白）', () => {
    renderForm()
    expect(submit()).toBeDisabled()
    fireEvent.change(screen.getByLabelText('原因＊'), { target: { value: '  教練臨時有事 ' } })
    expect(submit()).toBeDisabled()
    fireEvent.click(screen.getByRole('radio', { name: /14:00–15:00/ }))
    expect(screen.getByRole('radio', { name: /14:00–15:00/ })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    fireEvent.change(screen.getByLabelText('原因＊'), { target: { value: '   ' } })
    expect(submit()).toBeDisabled()
    fireEvent.change(screen.getByLabelText('原因＊'), { target: { value: '  教練臨時有事 ' } })
    expect(submit()).toBeEnabled()
    fireEvent.click(submit())
    expect(execute).toHaveBeenCalledWith({
      bookingId: BOOKING_ID,
      newSlotId: 'slot-b',
      reason: '教練臨時有事',
    })
  })

  it('原因欄上限 500 字並顯示字數', () => {
    renderForm()
    expect(screen.getByLabelText('原因＊')).toHaveAttribute('maxLength', '500')
    expect(screen.getByText('0 / 500')).toBeInTheDocument()
  })

  it('畫面文字不含禁用詞', () => {
    const { container } = render(<RescheduleForm bookingId={BOOKING_ID} days={DAYS} />)
    const text = container.textContent ?? ''
    for (const term of FORBIDDEN_TERMS) expect(text).not.toContain(term)
  })
})
