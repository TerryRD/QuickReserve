import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SlotRosterEntry } from '@/app/(tenant)/calendar/slot-roster'

/** 行事曆時段視窗（示意圖 M11、計畫 Task 28 Step 2、3）。伺服器動作換成假的。 */
const closeSlotAction = vi.fn(async (_input: unknown) => ({ data: { ok: true } }))
const deleteSlotAction = vi.fn(async (_input: unknown) => ({ data: { ok: true } }))

vi.mock('@/app/(tenant)/calendar/actions', () => ({
  closeSlotAction: (input: unknown) => closeSlotAction(input),
  deleteSlotAction: (input: unknown) => deleteSlotAction(input),
}))
vi.mock('next-safe-action/hooks', () => ({
  useAction: (action: (input: unknown) => Promise<unknown>) => ({
    execute: (input: unknown) => {
      void action(input)
    },
    executeAsync: (input: unknown) => action(input),
    isPending: false,
  }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import SlotPopover from '@/app/(tenant)/calendar/slot-popover'

const DAY = 24 * 3600_000
const FUTURE_START = new Date(Date.now() + 3 * DAY).toISOString()
const PAST_START = new Date(Date.now() - 3600_000).toISOString()

function entry(over: Partial<SlotRosterEntry> & { bookingId: string }): SlotRosterEntry {
  return {
    customerName: '張小安',
    status: 'confirmed',
    lateCancelled: false,
    hasPendingLeave: false,
    cancelDeadlineAt: new Date(Date.now() + 2 * DAY).toISOString(),
    ...over,
  }
}

type SlotProp = Parameters<typeof SlotPopover>[0]['slot']

function baseSlot(over: Partial<SlotProp> = {}): SlotProp {
  return {
    id: 'slot-1',
    status: 'booked',
    serviceName: '一對一重訓',
    customerName: '張小安',
    bookingId: 'b1',
    memberLabel: '我',
    isOwn: true,
    conflictReason: null,
    bookingCount: 1,
    maxCapacity: 1,
    startAt: FUTURE_START,
    viewerRole: 'tenant_staff',
    roster: [entry({ bookingId: 'b1' })],
    activeCount: 1,
    minAttendance: 1,
    formedAt: null,
    hasBookingHistory: true,
    cancelDeadlineHours: 24,
    ...over,
  }
}

const GROUP_ROSTER = [
  entry({ bookingId: 'g1', customerName: '阿傑' }),
  entry({ bookingId: 'g2', customerName: '小美', hasPendingLeave: true }),
  entry({ bookingId: 'g3', customerName: '小安', status: 'cancelled', lateCancelled: true }),
]

function groupSlot(over: Partial<SlotProp> = {}): SlotProp {
  return baseSlot({
    serviceName: '核心團課',
    customerName: '小美',
    bookingCount: 3,
    maxCapacity: 4,
    minAttendance: 2,
    activeCount: 2,
    formedAt: '2026-12-01T00:00:00Z',
    roster: GROUP_ROSTER,
    ...over,
  })
}

function openPopover(slot: SlotProp) {
  render(
    <SlotPopover slot={slot} timeLabel="19:00-20:00">
      <button type="button">開啟時段</button>
    </SlotPopover>,
  )
  fireEvent.click(screen.getByRole('button', { name: '開啟時段' }))
  return screen.getByRole('dialog')
}

function rows() {
  return screen.getAllByTestId('roster-row')
}

beforeEach(() => {
  closeSlotAction.mockClear()
  deleteSlotAction.mockClear()
})

describe('名單', () => {
  it('一對一、一位學員：名字、已確認、明細與代改期連到那筆預約', () => {
    const dialog = openPopover(baseSlot())
    expect(within(dialog).getByText('學員')).toBeInTheDocument()
    const [row] = rows()
    expect(within(row!).getByText('張小安')).toBeInTheDocument()
    expect(within(row!).getByText('已確認')).toBeInTheDocument()
    expect(within(row!).getByRole('link', { name: '明細' })).toHaveAttribute('href', '/bookings/b1')
    expect(within(row!).getByRole('link', { name: '代改期' })).toHaveAttribute(
      'href',
      '/bookings/b1/reschedule',
    )
    // 一對一沒有人數與成班那兩列
    expect(within(dialog).queryByText('已預約人數')).not.toBeInTheDocument()
    expect(within(dialog).queryByText('成班')).not.toBeInTheDocument()
  })

  it('團班：學員名單每位一列，學員臨時取消顯示「仍佔 1 個名額」、只有明細；請假申請有標記', () => {
    const dialog = openPopover(groupSlot())
    expect(within(dialog).getByText('學員名單')).toBeInTheDocument()
    expect(rows()).toHaveLength(3)

    const [jie, mei, an] = rows()
    expect(within(jie!).getByRole('link', { name: '代改期' })).toBeInTheDocument()
    expect(within(jie!).queryByText('請假申請')).not.toBeInTheDocument()

    expect(within(mei!).getByText('請假申請')).toBeInTheDocument()
    expect(within(mei!).getByRole('link', { name: '代改期' })).toBeInTheDocument()

    expect(within(an!).getByText('學員臨時取消')).toBeInTheDocument()
    expect(within(an!).getByText('仍佔 1 個名額')).toBeInTheDocument()
    expect(within(an!).getByRole('link', { name: '明細' })).toHaveAttribute('href', '/bookings/g3')
    expect(within(an!).queryByRole('link', { name: '代改期' })).not.toBeInTheDocument()
  })

  it('團班：已預約人數用已佔名額（含學員臨時取消），成班列顯示「已成班」', () => {
    const dialog = openPopover(groupSlot())
    const countRow = within(dialog).getByText('已預約人數').parentElement!
    expect(countRow).toHaveTextContent('3 / 4')
    const formationRow = within(dialog).getByText('成班').parentElement!
    expect(formationRow).toHaveTextContent('已成班')
  })

  it('團班尚未成班：「尚未成班（有效人數/開班人數）」', () => {
    const dialog = openPopover(
      groupSlot({
        formedAt: null,
        activeCount: 1,
        bookingCount: 2,
        roster: [GROUP_ROSTER[0]!, GROUP_ROSTER[2]!],
      }),
    )
    expect(within(dialog).getByText('成班').parentElement!).toHaveTextContent('尚未成班（1/2）')
  })

  it('助教看別人的時段：看得到名字與標記，但沒有明細、代改期、關閉時段', () => {
    const dialog = openPopover(groupSlot({ isOwn: false, memberLabel: '王教練' }))
    expect(rows()).toHaveLength(3)
    expect(within(dialog).getByText('阿傑')).toBeInTheDocument()
    expect(within(dialog).getByText('請假申請')).toBeInTheDocument()
    expect(within(dialog).queryByRole('link', { name: '明細' })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('link', { name: '代改期' })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: '關閉時段' })).not.toBeInTheDocument()
    expect(within(dialog).getByText('這是其他成員的時段，您只能檢視。')).toBeInTheDocument()
  })

  it('Owner 看別人的時段：可以看明細、代改期、關閉時段', () => {
    const dialog = openPopover(groupSlot({ isOwn: false, viewerRole: 'tenant_owner' }))
    expect(within(dialog).getAllByRole('link', { name: '明細' })).toHaveLength(3)
    expect(within(dialog).getAllByRole('link', { name: '代改期' })).toHaveLength(2)
    expect(within(dialog).getByRole('button', { name: '關閉時段' })).toBeInTheDocument()
  })

  it('已開課：沒有關閉時段、沒有代改期，明細還在', () => {
    const dialog = openPopover(groupSlot({ startAt: PAST_START }))
    expect(within(dialog).queryByRole('button', { name: '關閉時段' })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('link', { name: '代改期' })).not.toBeInTheDocument()
    expect(within(dialog).getAllByRole('link', { name: '明細' })).toHaveLength(3)
  })

  it('拿掉舊的「請至預約管理」說明與「前往預約管理」按鈕；時段狀態標籤不變', () => {
    const dialog = openPopover(groupSlot())
    expect(dialog).not.toHaveTextContent('此時段已有預約，請至『預約管理』操作確認 / 取消。')
    expect(within(dialog).queryByText('前往預約管理')).not.toBeInTheDocument()
    expect(within(dialog).getByText('已預約')).toBeInTheDocument()
  })
})

describe('關閉時段', () => {
  it('有預約：要填原因的對話框，寫出會取消幾筆；沒填不能送出，填了才送', async () => {
    const dialog = openPopover(groupSlot())
    fireEvent.click(within(dialog).getByRole('button', { name: '關閉時段' }))
    const confirm = await screen.findByRole('alertdialog')
    expect(within(confirm).getByText('確定要關閉這個時段嗎？')).toBeInTheDocument()
    // 學員臨時取消那筆不會被 close_slot 取消，所以是 2 筆
    expect(confirm).toHaveTextContent(
      '這個時段有 2 筆預約。關閉後會全部取消、各退回 1 堂，並通知每位學員，學員會看到您填的原因。',
    )
    expect(within(confirm).getByText('原因＊')).toBeInTheDocument()
    expect(within(confirm).getByRole('button', { name: '返回' })).toBeInTheDocument()

    const submit = within(confirm).getByRole('button', { name: '關閉時段' })
    expect(submit).toBeDisabled()
    fireEvent.change(within(confirm).getByRole('textbox'), { target: { value: '   ' } })
    expect(submit).toBeDisabled()
    fireEvent.click(submit)
    expect(closeSlotAction).not.toHaveBeenCalled()

    fireEvent.change(within(confirm).getByRole('textbox'), { target: { value: '場地臨時整修' } })
    expect(submit).toBeEnabled()
    fireEvent.click(submit)
    await waitFor(() =>
      expect(closeSlotAction).toHaveBeenCalledWith({ slotId: 'slot-1', reason: '場地臨時整修' }),
    )
  })

  it('沒有預約（曾有過、都已取消）：直接確認，不用填原因', async () => {
    const dialog = openPopover(
      baseSlot({
        status: 'available',
        customerName: null,
        bookingId: null,
        bookingCount: 0,
        activeCount: 0,
        roster: [],
        hasBookingHistory: true,
      }),
    )
    expect(within(dialog).queryByRole('button', { name: /刪除時段/ })).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: '關閉時段' }))
    const confirm = await screen.findByRole('alertdialog')
    expect(within(confirm).getByText('確定要關閉這個時段嗎？')).toBeInTheDocument()
    expect(within(confirm).getByText('關閉後學員就不能再預約這個時段。')).toBeInTheDocument()
    expect(within(confirm).queryByRole('textbox')).not.toBeInTheDocument()
    expect(within(confirm).getByRole('button', { name: '返回' })).toBeInTheDocument()
    fireEvent.click(within(confirm).getByRole('button', { name: '關閉時段' }))
    await waitFor(() =>
      expect(closeSlotAction).toHaveBeenCalledWith({ slotId: 'slot-1', reason: undefined }),
    )
  })
})

describe('刪除時段', () => {
  it('從來沒有預約紀錄的自己的時段：只有刪除時段', () => {
    const dialog = openPopover(
      baseSlot({
        status: 'available',
        customerName: null,
        bookingId: null,
        bookingCount: 0,
        activeCount: 0,
        roster: [],
        hasBookingHistory: false,
      }),
    )
    expect(within(dialog).getByRole('button', { name: /刪除時段/ })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: '關閉時段' })).not.toBeInTheDocument()
    expect(screen.queryAllByTestId('roster-row')).toHaveLength(0)
  })

  it('有過預約紀錄：沒有刪除時段', () => {
    const dialog = openPopover(baseSlot())
    expect(within(dialog).queryByRole('button', { name: /刪除時段/ })).not.toBeInTheDocument()
  })
})

describe('沒有傳新欄位（舊的呼叫端）', () => {
  it('不會壞：顯示改版前的「學員」一列，沒有名單按鈕與關閉時段', () => {
    const dialog = openPopover({
      id: 'slot-1',
      status: 'booked',
      serviceName: '一對一重訓',
      customerName: '王小明',
      bookingId: 'b1',
      memberLabel: '我',
      isOwn: true,
      conflictReason: null,
      bookingCount: 1,
      maxCapacity: 1,
    })
    expect(within(dialog).getByText('王小明')).toBeInTheDocument()
    expect(screen.queryAllByTestId('roster-row')).toHaveLength(0)
    expect(within(dialog).queryByRole('button', { name: '關閉時段' })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('link', { name: '代改期' })).not.toBeInTheDocument()
  })

  it('別人的時段：仍顯示「這是其他成員的時段，您只能檢視。」', () => {
    const dialog = openPopover({
      id: 'slot-2',
      status: 'available',
      serviceName: null,
      customerName: null,
      bookingId: null,
      memberLabel: '陳教練',
      isOwn: false,
      conflictReason: null,
      bookingCount: 0,
      maxCapacity: 1,
    })
    expect(within(dialog).getByText('這是其他成員的時段，您只能檢視。')).toBeInTheDocument()
  })
})

/** 被活動擋住的時段（擋時段畫面示意圖第 2 項） */
describe('活動期間的時段', () => {
  const EMPTY = {
    id: 'slot-3',
    status: 'available',
    serviceName: '小團體課',
    customerName: null,
    bookingId: null,
    memberLabel: '我',
    isOwn: true,
    conflictReason: null,
    bookingCount: 0,
    maxCapacity: 4,
    blockedByEventTitle: '新春桌球體驗營',
  }

  it('沒人預約：狀態寫「不開放預約」（灰色），加灰色說明；按鈕照舊', () => {
    const dialog = openPopover(
      baseSlot({ ...EMPTY, roster: [], activeCount: 0, hasBookingHistory: false, formedAt: null }),
    )
    const pill = within(dialog).getByText('不開放預約')
    expect(pill.className).toContain('bg-slate-200')
    expect(within(dialog).queryByText('可預約')).not.toBeInTheDocument()
    const note = within(dialog).getByTestId('slot-event-blocked')
    expect(note.textContent).toBe(
      '活動「新春桌球體驗營」期間，這個時段不開放預約。活動取消或結束後會自動恢復。',
    )
    expect(note.className).toContain('bg-muted/40')
    expect(within(dialog).getByRole('button', { name: /刪除時段/ })).toBeInTheDocument()
  })

  it('活動前就有的預約：狀態照舊，加黃色說明；名單與代改期照舊', () => {
    const dialog = openPopover(baseSlot({ blockedByEventTitle: '新春桌球體驗營' }))
    expect(within(dialog).getByText('已預約')).toBeInTheDocument()
    expect(within(dialog).queryByText('不開放預約')).not.toBeInTheDocument()
    const note = within(dialog).getByTestId('slot-event-blocked')
    expect(note.textContent).toBe(
      '⚠ 這個時間有活動「新春桌球體驗營」。已有的預約照常有效，系統不會取消；要不要調整請自己決定。',
    )
    expect(note.className).toContain('bg-amber-50')
    expect(within(rows()[0]!).getByRole('link', { name: '代改期' })).toBeInTheDocument()
  })

  it('沒被擋：沒有說明', () => {
    const dialog = openPopover(baseSlot({ blockedByEventTitle: null }))
    expect(within(dialog).queryByTestId('slot-event-blocked')).not.toBeInTheDocument()
  })
})

describe('撞到不可用時段的 ⚠ 說明', () => {
  it('看自己的時段：帶原因，照舊提醒自行決定是否取消', () => {
    const dialog = openPopover(baseSlot({ conflictReason: '出國' }))
    const notice = within(dialog).getByTestId('slot-unavailable-conflict')
    expect(notice).toHaveTextContent('此時段與「不可用事件」衝突（出國）')
    expect(notice).toHaveTextContent('請自行決定是否取消')
  })

  it('Owner 看助教的時段：照舊帶原因', () => {
    const dialog = openPopover(
      baseSlot({ isOwn: false, viewerRole: 'tenant_owner', conflictReason: '看醫生' }),
    )
    expect(within(dialog).getByTestId('slot-unavailable-conflict')).toHaveTextContent(
      '此時段與「不可用事件」衝突（看醫生）',
    )
  })

  it('助教看別的教練的時段：只寫「此時段與不可用時間衝突。」，不帶原因、不叫助教取消', () => {
    const dialog = openPopover(
      baseSlot({ isOwn: false, viewerRole: 'tenant_staff', conflictReason: '不可用時間' }),
    )
    const notice = within(dialog).getByTestId('slot-unavailable-conflict')
    expect(notice).toHaveTextContent(/^⚠ 此時段與不可用時間衝突。$/)
    expect(notice).not.toHaveTextContent('請自行決定是否取消')
  })

  it('沒撞到：沒有說明', () => {
    const dialog = openPopover(baseSlot({ conflictReason: null }))
    expect(within(dialog).queryByTestId('slot-unavailable-conflict')).not.toBeInTheDocument()
  })
})
