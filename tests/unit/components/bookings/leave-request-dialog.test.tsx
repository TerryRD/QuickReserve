import { useState } from 'react'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import LeaveRequestDialog, {
  normalizeLeaveReason,
  type LeaveRequestDialogProps,
  type LeaveSlotOption,
} from '@/components/bookings/leave-request-dialog'

const BOOKING = {
  serviceName: '一對一重訓',
  startAt: '2026-12-03T11:00:00Z', // 台灣 12/03（四）19:00
  endAt: '2026-12-03T12:00:00Z',
}

const SLOTS: LeaveSlotOption[] = [
  { id: 'slot-a', startAt: '2026-12-04T10:00:00Z', endAt: '2026-12-04T11:00:00Z', remaining: null },
  { id: 'slot-b', startAt: '2026-12-04T12:00:00Z', endAt: '2026-12-04T13:00:00Z', remaining: null },
  { id: 'slot-c', startAt: '2026-12-06T06:00:00Z', endAt: '2026-12-06T07:00:00Z', remaining: 3 },
]

type SubmitFn = LeaveRequestDialogProps['onSubmit']

/** 模擬使用的頁面：自己管 open，用一顆按鈕打開 */
function Harness(props: Partial<LeaveRequestDialogProps>) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        開啟
      </button>
      <LeaveRequestDialog
        open={open}
        onOpenChange={setOpen}
        booking={BOOKING}
        leaveReason="past_deadline"
        slots={SLOTS}
        slotRangeDays={14}
        onSubmit={vi.fn<SubmitFn>().mockResolvedValue({ ok: true })}
        {...props}
      />
    </>
  )
}

async function renderOpen(props: Partial<LeaveRequestDialogProps> = {}) {
  const onSubmit = props.onSubmit ?? vi.fn<SubmitFn>().mockResolvedValue({ ok: true })
  const utils = render(<Harness {...props} onSubmit={onSubmit} />)
  fireEvent.click(screen.getByRole('button', { name: '開啟' }))
  await screen.findByText('請假申請')
  return { ...utils, onSubmit }
}

const submitButton = () => screen.getByRole('button', { name: '送出請假申請' })
const reasonInput = () => screen.getByLabelText('請假原因＊')
const typeReason = (value: string) => fireEvent.change(reasonInput(), { target: { value } })

describe('LeaveRequestDialog 原因', () => {
  it('沒填、只有空白、只有全形空白都不能送出', async () => {
    const { onSubmit } = await renderOpen()
    expect(submitButton()).toBeDisabled()
    typeReason('   ')
    expect(submitButton()).toBeDisabled()
    typeReason('　　')
    expect(submitButton()).toBeDisabled()
    typeReason(' 　\n ')
    expect(submitButton()).toBeDisabled()
    fireEvent.click(submitButton())
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('上限 500 字並顯示字數；超過 500 字不能送出，剛好 500 可以', async () => {
    await renderOpen()
    expect(reasonInput()).toHaveAttribute('maxLength', '500')
    expect(screen.getByText('0 / 500')).toBeInTheDocument()
    typeReason('x'.repeat(501))
    expect(submitButton()).toBeDisabled()
    typeReason('x'.repeat(500))
    expect(submitButton()).toBeEnabled()
    expect(screen.getByText('500 / 500')).toBeInTheDocument()
  })

  it('送出時去掉頭尾空白（含全形空白）', async () => {
    const { onSubmit } = await renderOpen()
    typeReason('　 臨時要加班，趕不過去 　')
    fireEvent.click(submitButton())
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        reason: '臨時要加班，趕不過去',
        requestedSlotId: null,
      }),
    )
  })

  it('normalizeLeaveReason 的邊界', () => {
    expect(normalizeLeaveReason('')).toBeNull()
    expect(normalizeLeaveReason(' 　 ')).toBeNull()
    expect(normalizeLeaveReason('x'.repeat(500))).toBe('x'.repeat(500))
    expect(normalizeLeaveReason('x'.repeat(501))).toBeNull()
    expect(normalizeLeaveReason(` ${'x'.repeat(500)} `)).toBe('x'.repeat(500))
  })
})

describe('LeaveRequestDialog 想改去的時段', () => {
  it('不附時段可以送出，帶 null', async () => {
    const { onSubmit } = await renderOpen()
    typeReason('生病')
    fireEvent.click(submitButton())
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({ reason: '生病', requestedSlotId: null }),
    )
  })

  it('依日期分組列出時段；選了帶出 id', async () => {
    const { onSubmit } = await renderOpen()
    const group = screen.getByRole('radiogroup', { name: /想改到哪個時段/ })
    expect(within(group).getByText('12/04（五）')).toBeInTheDocument()
    expect(within(group).getByText('12/06（日）')).toBeInTheDocument()
    expect(within(group).getAllByRole('radio')).toHaveLength(3)
    expect(within(group).getByText('剩 3 位')).toBeInTheDocument()

    const target = screen.getByRole('radio', { name: '12/06（日） 14:00–15:00，剩 3 位' })
    fireEvent.click(target)
    expect(target).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: '12/04（五） 18:00–19:00' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
    typeReason('生病')
    fireEvent.click(submitButton())
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({ reason: '生病', requestedSlotId: 'slot-c' }),
    )
  })

  it('換選另一個時段只會選一個', async () => {
    const { onSubmit } = await renderOpen()
    fireEvent.click(screen.getByRole('radio', { name: '12/04（五） 18:00–19:00' }))
    fireEvent.click(screen.getByRole('radio', { name: '12/04（五） 20:00–21:00' }))
    expect(screen.getAllByRole('radio', { checked: true })).toHaveLength(1)
    typeReason('生病')
    fireEvent.click(submitButton())
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({ reason: '生病', requestedSlotId: 'slot-b' }),
    )
  })

  it('選了再點一次取消選取，帶 null', async () => {
    const { onSubmit } = await renderOpen()
    const target = screen.getByRole('radio', { name: '12/04（五） 18:00–19:00' })
    fireEvent.click(target)
    fireEvent.click(target)
    expect(target).toHaveAttribute('aria-checked', 'false')
    typeReason('生病')
    fireEvent.click(submitButton())
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({ reason: '生病', requestedSlotId: null }),
    )
  })

  it('時段多時可以捲動，按鈕列在捲動區外', async () => {
    await renderOpen()
    const group = screen.getByRole('radiogroup')
    const scroller = group.closest('.overflow-y-auto')
    expect(scroller).not.toBeNull()
    expect(scroller).not.toContainElement(submitButton())
  })

  it('讀取中：顯示讀取中，仍可不附時段送出', async () => {
    const { onSubmit } = await renderOpen({ slots: 'loading' })
    expect(screen.getByRole('status')).toHaveTextContent('正在讀取可以改去的時段')
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    typeReason('生病')
    fireEvent.click(submitButton())
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({ reason: '生病', requestedSlotId: null }),
    )
  })

  it('讀取失敗：顯示無法取得（不說成沒有時段），仍可不附時段送出', async () => {
    const { onSubmit } = await renderOpen({ slots: 'error' })
    expect(screen.getByText('目前無法取得可以改去的時段，請稍後再試')).toBeInTheDocument()
    expect(screen.queryByText(/沒有可以改去的時段/)).not.toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    typeReason('生病')
    expect(submitButton()).toBeEnabled()
    fireEvent.click(submitButton())
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({ reason: '生病', requestedSlotId: null }),
    )
  })

  it('沒有可選的時段：說明接下來幾天沒有，仍可送出', async () => {
    const { onSubmit } = await renderOpen({ slots: [] })
    expect(screen.getByText('接下來 14 天沒有可以改去的時段。')).toBeInTheDocument()
    expect(screen.queryByText(/無法取得/)).not.toBeInTheDocument()
    typeReason('生病')
    fireEvent.click(submitButton())
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({ reason: '生病', requestedSlotId: null }),
    )
  })

  it('有時段時顯示清單範圍的說明', async () => {
    await renderOpen({ slotRangeDays: 7 })
    expect(
      screen.getByText(
        '只列出同一個課程、接下來 7 天還有名額的時段。不選的話，教練只能同意取消並退回，或不同意。',
      ),
    ).toBeInTheDocument()
  })
})

describe('LeaveRequestDialog 文字', () => {
  it('固定提示、標題、按鈕文字', async () => {
    await renderOpen()
    expect(screen.getByText('教練在開課前沒處理，就視為不同意。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '返回' })).toBeInTheDocument()
    expect(submitButton()).toBeInTheDocument()
  })

  it('已過取消期限的說明，含原上課時間與服務名稱', async () => {
    await renderOpen({ leaveReason: 'past_deadline' })
    expect(
      screen.getByText(
        '12/03（四）19:00 一對一重訓。已過取消期限，要請教練同意。教練可以幫你改期，或取消並退回 1 堂。',
      ),
    ).toBeInTheDocument()
  })

  it('剛好達到開班人數的說明', async () => {
    await renderOpen({ leaveReason: 'group_min' })
    expect(
      screen.getByText(
        '12/03（四）19:00 一對一重訓。這堂課目前剛好達到開班人數，取消或改期需要教練同意。教練可以幫你改期，或取消並退回 1 堂。',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/已過取消期限/)).not.toBeInTheDocument()
  })

  it.each(['loading', 'error', [], SLOTS] as const)(
    '時段狀態 %s 時，畫面不含 Owner、助教',
    async (slots) => {
      await renderOpen({ slots: slots as LeaveRequestDialogProps['slots'] })
      const text = document.body.textContent ?? ''
      expect(text).not.toMatch(/Owner|owner|助教/)
      expect(text).toContain('教練')
    },
  )
})

describe('LeaveRequestDialog 送出', () => {
  it('送出失敗：留在對話框、內容保留、顯示訊息', async () => {
    const onSubmit = vi
      .fn<SubmitFn>()
      .mockResolvedValue({ ok: false, message: '這筆預約已經有一筆審核中的請假申請' })
    await renderOpen({ onSubmit })
    fireEvent.click(screen.getByRole('radio', { name: '12/04（五） 18:00–19:00' }))
    typeReason('生病')
    fireEvent.click(submitButton())
    expect(await screen.findByText('這筆預約已經有一筆審核中的請假申請')).toBeInTheDocument()
    expect(screen.getByText('請假申請')).toBeInTheDocument()
    expect(reasonInput()).toHaveValue('生病')
    expect(screen.getByRole('radio', { name: '12/04（五） 18:00–19:00' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(submitButton()).toBeEnabled()
  })

  it('onSubmit 丟出例外：顯示通用訊息，留在對話框', async () => {
    const onSubmit = vi.fn<SubmitFn>().mockRejectedValue(new Error('network'))
    await renderOpen({ onSubmit })
    typeReason('生病')
    fireEvent.click(submitButton())
    expect(await screen.findByText('操作失敗，請稍後再試')).toBeInTheDocument()
    expect(screen.queryByText(/network/)).not.toBeInTheDocument()
    expect(reasonInput()).toHaveValue('生病')
  })

  it('送出中按鈕停用，不能重複送出，也不能按返回關掉', async () => {
    let resolve!: (v: { ok: true }) => void
    const onSubmit = vi.fn<SubmitFn>().mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r
        }),
    )
    await renderOpen({ onSubmit })
    typeReason('生病')
    fireEvent.click(submitButton())
    await waitFor(() => expect(submitButton()).toBeDisabled())
    fireEvent.click(submitButton())
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: '返回' })).toBeDisabled()
    expect(reasonInput()).toBeDisabled()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByText('請假申請')).toBeInTheDocument()
    resolve({ ok: true })
    await waitFor(() => expect(screen.queryByText('請假申請')).not.toBeInTheDocument())
  })

  it('成功後關閉；重新打開是空的', async () => {
    const { onSubmit } = await renderOpen()
    fireEvent.click(screen.getByRole('radio', { name: '12/04（五） 18:00–19:00' }))
    typeReason('生病')
    fireEvent.click(submitButton())
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByText('請假申請')).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '開啟' }))
    await screen.findByText('請假申請')
    expect(reasonInput()).toHaveValue('')
    expect(screen.queryAllByRole('radio', { checked: true })).toHaveLength(0)
    expect(submitButton()).toBeDisabled()
  })

  it('按「返回」關閉後重新打開是空的（含錯誤訊息）', async () => {
    const onSubmit = vi.fn<SubmitFn>().mockResolvedValue({ ok: false, message: '送出失敗了' })
    await renderOpen({ onSubmit })
    fireEvent.click(screen.getByRole('radio', { name: '12/04（五） 18:00–19:00' }))
    typeReason('生病')
    fireEvent.click(submitButton())
    await screen.findByText('送出失敗了')
    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    await waitFor(() => expect(screen.queryByText('請假申請')).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '開啟' }))
    await screen.findByText('請假申請')
    expect(reasonInput()).toHaveValue('')
    expect(screen.queryAllByRole('radio', { checked: true })).toHaveLength(0)
    expect(screen.queryByText('送出失敗了')).not.toBeInTheDocument()
  })

  it('按 Esc 關閉', async () => {
    await renderOpen()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByText('請假申請')).not.toBeInTheDocument())
  })
})
