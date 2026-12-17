// 名單頁上方的「重新開放」：開放前先查撞到的既有預約（示意圖 E9 下半；規格 §13.1）。
// 只提醒、不擋；查的是資料庫裡這場活動現在存的時間與帶活動的教練。「停止報名」不查。
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const actions = vi.hoisted(() => ({
  status: vi.fn(),
  check: vi.fn(),
  cancel: vi.fn(),
  push: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: actions.push, refresh: vi.fn() }),
}))
vi.mock('@/app/(tenant)/events/actions', () => ({
  changeEventStatusAction: actions.status,
  checkBookingConflictsAction: actions.check,
}))
vi.mock('@/app/(tenant)/events/[eventId]/roster-actions', () => ({
  cancelEventAction: actions.cancel,
}))

import { EventActions } from '@/app/(tenant)/events/[eventId]/_components/event-actions'

const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const SCHEDULE = {
  startAt: '2026-12-20T02:00:00.000Z',
  endAt: '2026-12-20T04:00:00.000Z',
  hostMemberIds: ['m1', 'm2'],
}
const ONE_CONFLICT = {
  data: {
    conflicts: [
      {
        bookingId: 'b1',
        startAt: '2026-12-20T02:00:00Z',
        endAt: '2026-12-20T03:00:00Z',
        serviceName: '一對一',
        customerName: '林小芳',
        hostMemberId: 'm1',
      },
    ],
  },
}

function renderActions(actionsShown: { close: boolean; reopen: boolean }) {
  return render(
    <EventActions
      eventId={EVENT_ID}
      title="新春桌球體驗營"
      publicPath="/coach/events/abc"
      actions={{ ...actionsShown, cancel: true }}
      activePhones=""
      waitlistPhones=""
      counts={{ active: 0, waitlist: 0, paid: 0, toVerify: 0 }}
      schedule={SCHEDULE}
    />,
  )
}

beforeEach(() => {
  for (const f of Object.values(actions)) f.mockReset()
})

describe('名單頁「重新開放」先查撞期', () => {
  it('撞到時列出來、不改狀態；按「知道了，照樣開放報名」才改', async () => {
    actions.check.mockResolvedValue(ONE_CONFLICT)
    actions.status.mockResolvedValue({ data: { ok: true } })
    renderActions({ close: false, reopen: true })
    fireEvent.click(screen.getByRole('button', { name: '重新開放' }))
    const notice = await screen.findByTestId('booking-conflicts')
    expect(actions.check).toHaveBeenCalledTimes(1)
    expect(actions.check.mock.calls[0]![0]).toEqual({
      hostMemberIds: ['m1', 'm2'],
      startAt: SCHEDULE.startAt,
      endAt: SCHEDULE.endAt,
    })
    expect(notice).toHaveTextContent('這段時間已經有 1 筆預約')
    expect(notice).toHaveTextContent('林小芳')
    expect(notice).toHaveTextContent('這些預約照常有效，系統不會自動取消')
    expect(actions.status).not.toHaveBeenCalled()
    fireEvent.click(within(notice).getByRole('button', { name: '知道了，照樣開放報名' }))
    await waitFor(() => expect(actions.status).toHaveBeenCalledTimes(1))
    expect(actions.status.mock.calls[0]![0]).toEqual({ eventId: EVENT_ID, to: 'open' })
    // 照樣開放時不會再查一次
    expect(actions.check).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByTestId('booking-conflicts')).toBeNull())
  })

  it('沒撞到：直接改狀態，不多一步', async () => {
    actions.check.mockResolvedValue({ data: { conflicts: [] } })
    actions.status.mockResolvedValue({ data: { ok: true } })
    renderActions({ close: false, reopen: true })
    fireEvent.click(screen.getByRole('button', { name: '重新開放' }))
    await waitFor(() => expect(actions.status).toHaveBeenCalledTimes(1))
    expect(actions.check).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('booking-conflicts')).toBeNull()
  })

  it('查詢失敗：顯示無法確認、不自動改狀態；教練仍可照樣開放', async () => {
    actions.check.mockResolvedValue({ serverError: { message: '目前無法確認有沒有撞到既有預約' } })
    actions.status.mockResolvedValue({ data: { ok: true } })
    renderActions({ close: false, reopen: true })
    fireEvent.click(screen.getByRole('button', { name: '重新開放' }))
    const notice = await screen.findByTestId('booking-conflicts')
    expect(notice).toHaveTextContent('目前無法確認有沒有撞到既有預約')
    expect(actions.status).not.toHaveBeenCalled()
    fireEvent.click(within(notice).getByRole('button', { name: '知道了，照樣開放報名' }))
    await waitFor(() => expect(actions.status).toHaveBeenCalledTimes(1))
  })

  it('提醒上的「改活動時間」帶到編輯頁', async () => {
    actions.check.mockResolvedValue(ONE_CONFLICT)
    renderActions({ close: false, reopen: true })
    fireEvent.click(screen.getByRole('button', { name: '重新開放' }))
    const notice = await screen.findByTestId('booking-conflicts')
    fireEvent.click(within(notice).getByRole('button', { name: '改活動時間' }))
    expect(actions.push).toHaveBeenCalledWith(`/events/${EVENT_ID}/edit`)
    expect(actions.status).not.toHaveBeenCalled()
  })

  it('停止報名：不查、直接改狀態', async () => {
    actions.status.mockResolvedValue({ data: { ok: true } })
    renderActions({ close: true, reopen: false })
    fireEvent.click(screen.getByRole('button', { name: '停止報名' }))
    await waitFor(() => expect(actions.status).toHaveBeenCalledTimes(1))
    expect(actions.status.mock.calls[0]![0]).toEqual({ eventId: EVENT_ID, to: 'closed' })
    expect(actions.check).not.toHaveBeenCalled()
  })
})
