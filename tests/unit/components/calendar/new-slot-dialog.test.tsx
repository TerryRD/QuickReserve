import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 新增時段對話框（擋時段畫面示意圖第 5 項）：撞到活動時視窗不關，顯示提醒，按「知道了」才關；
 * 沒撞到照舊直接關、跳「已新增時段」。伺服器動作換成假的，回傳值由每個測試決定。
 */
const toastSuccess = vi.fn()
const actionResult = vi.hoisted(() => ({
  data: { ok: true, blockingEventTitle: null as string | null },
}))

vi.mock('@/app/(tenant)/calendar/actions', () => ({ createSlotAction: vi.fn() }))
vi.mock('next-safe-action/hooks', () => ({
  useAction: (
    _action: unknown,
    callbacks: { onSuccess?: (args: { data: unknown; input: unknown }) => void },
  ) => ({
    execute: (input: unknown) => callbacks.onSuccess?.({ data: actionResult.data, input }),
    isPending: false,
  }),
}))
vi.mock('sonner', () => ({
  toast: { success: (...args: unknown[]) => toastSuccess(...args), error: vi.fn() },
}))

import NewSlotDialog from '@/app/(tenant)/calendar/new-slot-dialog'

const SERVICES = [{ id: 'svc-1', name: '小團體課', duration_minutes: 60 }]

function openAndSubmit() {
  fireEvent.click(screen.getByRole('button', { name: '+ 新增時段' }))
  fireEvent.change(screen.getByLabelText('日期'), { target: { value: '2026-12-20' } })
  fireEvent.change(screen.getByLabelText('開始'), { target: { value: '11:00' } })
  fireEvent.change(screen.getByLabelText('結束'), { target: { value: '12:00' } })
  act(() => {
    fireEvent.click(screen.getByRole('button', { name: '新增' }))
  })
}

beforeEach(() => {
  toastSuccess.mockReset()
  actionResult.data = { ok: true, blockingEventTitle: null }
})
afterEach(() => cleanup())

describe('新增時段：撞到活動的提醒', () => {
  it('沒撞到活動 → 視窗關掉、跳「已新增時段」', async () => {
    render(<NewSlotDialog services={SERVICES} weekStart="2026-11-30" />)
    openAndSubmit()
    expect(toastSuccess).toHaveBeenCalledWith('已新增時段')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('撞到活動 → 視窗不關，顯示服務、日期時間與提醒，只有「知道了」', () => {
    actionResult.data = { ok: true, blockingEventTitle: '新春桌球體驗營' }
    render(<NewSlotDialog services={SERVICES} weekStart="2026-11-30" />)
    openAndSubmit()
    expect(toastSuccess).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('已新增時段')
    const notice = screen.getByTestId('new-slot-event-blocked')
    expect(notice.textContent).toContain('小團體課')
    expect(notice.textContent).toContain('12/20（日）11:00-12:00')
    expect(notice.textContent).toContain(
      '這個時間有活動「新春桌球體驗營」。時段可以照樣新增，但學員端不會列出它。',
    )
    expect(screen.queryByRole('button', { name: '新增' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '知道了' })).toBeInTheDocument()
  })

  it('按「知道了」→ 關視窗；再打開是空白的新增表單', async () => {
    actionResult.data = { ok: true, blockingEventTitle: '新春桌球體驗營' }
    render(<NewSlotDialog services={SERVICES} weekStart="2026-11-30" />)
    openAndSubmit()
    fireEvent.click(screen.getByRole('button', { name: '知道了' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: '+ 新增時段' }))
    expect(screen.queryByTestId('new-slot-event-blocked')).not.toBeInTheDocument()
    expect(screen.getByLabelText('日期')).toHaveValue('2026-11-30')
    expect(screen.getByLabelText('開始')).toHaveValue('19:00')
    expect(screen.getByRole('button', { name: '新增' })).toBeInTheDocument()
  })

  it('按 Esc 關掉提醒 → 一樣回到初始狀態', async () => {
    actionResult.data = { ok: true, blockingEventTitle: '新春桌球體驗營' }
    render(<NewSlotDialog services={SERVICES} weekStart="2026-11-30" />)
    openAndSubmit()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: '+ 新增時段' }))
    expect(screen.queryByTestId('new-slot-event-blocked')).not.toBeInTheDocument()
    expect(screen.getByLabelText('日期')).toHaveValue('2026-11-30')
  })
})
