import { render, screen, fireEvent } from '@testing-library/react'
import { beforeEach, describe, it, expect, vi } from 'vitest'
import type { NotificationSettingsInitial } from '@/lib/notification-settings'

const executes = vi.hoisted(() => ({
  checkin: vi.fn(),
  other: vi.fn(),
}))
vi.mock('next-safe-action/hooks', () => ({
  useAction: (action: { name?: string }) => ({
    execute: action?.name === 'checkin' ? executes.checkin : executes.other,
    isPending: false,
  }),
}))
vi.mock('@/app/(tenant)/settings/notifications/actions', () => ({
  updateCheckinReminderAction: { name: 'checkin' },
  removePushDeviceAction: { name: 'remove' },
}))
vi.mock('@/components/settings/actions', () => ({
  saveNotificationSettingsAction: { name: 'save' },
}))

import NotificationPrefsForm from '@/app/(tenant)/settings/notifications/notification-prefs-form'

const SETTINGS: NotificationSettingsInitial = {
  webPush: {
    booking_created: true,
    booking_confirmed: true,
    booking_cancelled: true,
    booking_rescheduled: true,
    package_request: true,
    weekly_summary: true,
  },
  quietStart: null,
  quietEnd: null,
}

function renderForm(props: { minutes: number | null; isOwner: boolean }) {
  return render(
    <NotificationPrefsForm
      devices={[]}
      settings={SETTINGS}
      checkinReminderMinutes={props.minutes}
      isOwner={props.isOwner}
    />,
  )
}

beforeEach(() => {
  executes.checkin.mockReset()
  executes.other.mockReset()
})

describe('教練端通知偏好頁：課前簽到提醒', () => {
  it('是滑動開關、不是勾選框；整頁沒有任何勾選框', () => {
    renderForm({ minutes: 15, isOwner: true })
    const sw = screen.getByRole('switch', { name: '課前提醒學員簽到' })
    expect(sw).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('關掉 → 立刻存成不提醒，分鐘欄位消失', () => {
    renderForm({ minutes: 15, isOwner: true })
    fireEvent.click(screen.getByRole('switch', { name: '課前提醒學員簽到' }))
    expect(executes.checkin).toHaveBeenCalledWith({ minutes: null })
    expect(screen.queryByRole('spinbutton')).toBeNull()
  })

  it('原本關著，打開 → 立刻存成預設 15 分鐘，分鐘欄位出現', () => {
    renderForm({ minutes: null, isOwner: true })
    const sw = screen.getByRole('switch', { name: '課前提醒學員簽到' })
    expect(sw).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(sw)
    expect(executes.checkin).toHaveBeenCalledWith({ minutes: 15 })
    expect(screen.getByRole('spinbutton')).toHaveValue(15)
  })

  it('不是 Owner 看不到這一區', () => {
    renderForm({ minutes: 15, isOwner: false })
    expect(screen.queryByRole('switch', { name: '課前提醒學員簽到' })).toBeNull()
  })
})
