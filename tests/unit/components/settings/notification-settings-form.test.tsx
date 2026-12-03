import { render, screen, fireEvent } from '@testing-library/react'
import { beforeEach, describe, it, expect, vi } from 'vitest'
import type { NotificationSettingsInitial } from '@/lib/notification-settings'

const execute = vi.hoisted(() => vi.fn())
vi.mock('next-safe-action/hooks', () => ({
  useAction: () => ({ execute, isPending: false }),
}))
vi.mock('@/components/settings/actions', () => ({
  saveNotificationSettingsAction: {},
}))

import { NotificationSettingsForm } from '@/components/settings/notification-settings-form'

const TENANT_ALL_ON: NotificationSettingsInitial = {
  webPush: {
    booking_created: true,
    booking_confirmed: true,
    booking_cancelled: true,
    booking_rescheduled: true,
    leave_request: true,
    package_request: true,
    weekly_summary: true,
  },
  quietStart: null,
  quietEnd: null,
}

const CUSTOMER_ALL_ON: NotificationSettingsInitial = {
  webPush: {
    booking_confirmed: true,
    booking_cancelled: true,
    booking_rescheduled: true,
    leave_request: true,
    package_approved: true,
    weekly_summary: true,
  },
  quietStart: null,
  quietEnd: null,
}

function switchOf(name: string) {
  return screen.getByRole('switch', { name })
}

function save() {
  fireEvent.click(screen.getByRole('button', { name: /儲存設定/ }))
}

beforeEach(() => execute.mockReset())

describe('NotificationSettingsForm', () => {
  // 請假功能隨第 2 階段上線，兩端都多「請假申請」這一列（包 6，司令決定 D-9）
  it('教練端：列出教練會收到的事件（含「請假申請」），沒有「購買申請結果」', () => {
    render(<NotificationSettingsForm audience="tenant" initial={TENANT_ALL_ON} />)
    for (const name of [
      '新預約',
      '預約已確認／已成班',
      '預約取消',
      '預約改期',
      '請假申請',
      '購買申請',
      '每週摘要',
    ]) {
      expect(switchOf(name)).toBeInTheDocument()
    }
    expect(screen.queryByRole('switch', { name: '購買申請結果' })).not.toBeInTheDocument()
    // 事件 7 個＋勿擾時段 1 個
    expect(screen.getAllByRole('switch')).toHaveLength(8)
  })

  it('學員端：沒有「新預約」「購買申請」，有「購買申請結果」「請假申請」', () => {
    render(<NotificationSettingsForm audience="customer" initial={CUSTOMER_ALL_ON} />)
    expect(switchOf('購買申請結果')).toBeInTheDocument()
    expect(switchOf('請假申請')).toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: '新預約' })).not.toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: '購買申請' })).not.toBeInTheDocument()
    // 事件 6 個＋勿擾時段 1 個
    expect(screen.getAllByRole('switch')).toHaveLength(7)
  })

  it('文字照示意圖：區塊標題與說明，沒有「站內」那一欄的字樣', () => {
    const { container } = render(
      <NotificationSettingsForm audience="tenant" initial={TENANT_ALL_ON} />,
    )
    expect(screen.getByText('推播的事件')).toBeInTheDocument()
    expect(
      screen.getByText('打開的事件會推播到裝置；關掉的只會出現在站內的通知清單。'),
    ).toBeInTheDocument()
    expect(screen.getByText('勿擾時段內不推播，通知仍會出現在站內的通知清單。')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/事件 × 通道|IN-APP|web_push|in_app/)
  })

  it('初始值正確反映在開關與時間上', () => {
    const { container } = render(
      <NotificationSettingsForm
        audience="customer"
        initial={{
          ...CUSTOMER_ALL_ON,
          webPush: { ...CUSTOMER_ALL_ON.webPush, booking_cancelled: false, weekly_summary: false },
          quietStart: '23:00:00',
          quietEnd: '06:30:00',
        }}
      />,
    )
    expect(switchOf('預約取消')).not.toBeChecked()
    expect(switchOf('每週摘要')).not.toBeChecked()
    expect(switchOf('預約改期')).toBeChecked()
    expect(switchOf('勿擾時段')).toBeChecked()
    const times = container.querySelectorAll<HTMLInputElement>('input[type="time"]')
    expect(times[0]!.value).toMatch(/^23:00/)
    expect(times[1]!.value).toMatch(/^06:30/)
  })

  it('初始值缺少某個事件 → 當作開', () => {
    render(
      <NotificationSettingsForm
        audience="tenant"
        initial={{ webPush: {}, quietStart: null, quietEnd: null }}
      />,
    )
    expect(switchOf('新預約')).toBeChecked()
  })

  it('切換開關後按儲存 → 送出的資料正確（時間統一成 HH:MM）', () => {
    render(
      <NotificationSettingsForm
        audience="tenant"
        initial={{ ...TENANT_ALL_ON, quietStart: '22:00:00', quietEnd: '07:00:00' }}
      />,
    )
    fireEvent.click(switchOf('預約取消'))
    fireEvent.click(switchOf('每週摘要'))
    expect(switchOf('預約取消')).not.toBeChecked()
    save()
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute).toHaveBeenCalledWith({
      webPush: { ...TENANT_ALL_ON.webPush, booking_cancelled: false, weekly_summary: false },
      quietStart: '22:00',
      quietEnd: '07:00',
    })
  })

  it('勿擾時段開關打開 → 帶預設時間送出', () => {
    render(<NotificationSettingsForm audience="customer" initial={CUSTOMER_ALL_ON} />)
    fireEvent.click(switchOf('勿擾時段'))
    expect(screen.getByDisplayValue('22:00')).toBeInTheDocument()
    save()
    expect(execute).toHaveBeenCalledWith({
      webPush: CUSTOMER_ALL_ON.webPush,
      quietStart: '22:00',
      quietEnd: '07:00',
    })
  })

  it('勿擾時段開關關掉 → 送出空值', () => {
    render(
      <NotificationSettingsForm
        audience="customer"
        initial={{ ...CUSTOMER_ALL_ON, quietStart: '22:00:00', quietEnd: '07:00:00' }}
      />,
    )
    fireEvent.click(switchOf('勿擾時段'))
    save()
    expect(execute).toHaveBeenCalledWith({
      webPush: CUSTOMER_ALL_ON.webPush,
      quietStart: null,
      quietEnd: null,
    })
  })

  it('children 畫在勿擾時段之後、儲存列之前', () => {
    render(
      <NotificationSettingsForm audience="tenant" initial={TENANT_ALL_ON}>
        <section>課前簽到提醒區塊</section>
      </NotificationSettingsForm>,
    )
    const child = screen.getByText('課前簽到提醒區塊')
    const quiet = switchOf('勿擾時段')
    const saveBtn = screen.getByRole('button', { name: /儲存設定/ })
    expect(quiet.compareDocumentPosition(child) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(child.compareDocumentPosition(saveBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
