import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FORBIDDEN_TERMS } from '@/lib/booking-terms'

// 教練處理請假申請的表單（示意圖 M8 ①②）：三個處理方式、「同意改期」停用與原因、送出條件、失敗時保留內容

type Callbacks = {
  onSuccess?: (args: { data?: unknown }) => void
  onError?: (args: {
    error: { serverError?: { message: string }; validationErrors?: unknown }
  }) => void
}

const h = vi.hoisted(() => ({
  execute: vi.fn(),
  refresh: vi.fn(),
  callbacks: {} as Callbacks,
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('next-safe-action/hooks', () => ({
  useAction: (_action: unknown, callbacks: Callbacks) => {
    h.callbacks = callbacks
    return { execute: h.execute, isPending: false }
  },
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: h.refresh }) }))
vi.mock('sonner', () => ({ toast: { success: h.toastSuccess, error: h.toastError } }))
vi.mock('@/app/(tenant)/bookings/actions', () => ({
  resolveLeaveRequestAction: { name: 'resolve_leave' },
}))

import LeaveResolveActions from '@/app/(tenant)/bookings/[bookingId]/leave-resolve-actions'

const REQUEST_ID = '55555555-5555-4555-8555-555555555555'
const ALLOWED = { allowed: true as const, hint: '改到學員選的 12/05（六）14:00，堂數跟著過去' }

const radio = (name: string) => screen.getByRole('radio', { name: new RegExp(`^${name}`) })
const submit = () => screen.getByRole('button', { name: '送出處理' })
const noteBox = () => screen.getByRole('textbox')

beforeEach(() => {
  h.execute.mockReset()
  h.refresh.mockReset()
  h.toastSuccess.mockReset()
  h.toastError.mockReset()
  h.callbacks = {}
})

describe('教練處理請假申請 LeaveResolveActions（示意圖 M8）', () => {
  it('黃底提示、三個選項各帶一句說明、處理說明欄（提示字、500 字上限與計數）', () => {
    render(<LeaveResolveActions requestId={REQUEST_ID} reschedule={ALLOWED} />)
    expect(screen.getByText('請在開課前處理。開課前沒有處理，就視為不同意。')).toBeInTheDocument()
    expect(screen.getByText('處理方式＊')).toBeInTheDocument()
    expect(screen.getAllByRole('radio')).toHaveLength(3)
    expect(radio('同意改期')).toHaveAccessibleDescription(ALLOWED.hint)
    expect(radio('同意退回')).toHaveAccessibleDescription('取消這筆預約，退回學員 1 堂')
    expect(radio('不同意')).toHaveAccessibleDescription('預約照舊，學員要照原時間上課')
    expect(noteBox()).toHaveAttribute('placeholder', '學員會看到這段說明')
    expect(noteBox()).toHaveAttribute('maxLength', '500')
    expect(screen.getByText('0 / 500')).toBeInTheDocument()
    expect(screen.getByText(/選「不同意」時必填/)).toBeInTheDocument()
    expect(radio('同意改期')).toBeEnabled()
  })

  it.each([
    '學員沒有指定想改去的時段，無法直接同意改期',
    '學員想改去的時段已經額滿，無法同意改期',
    '學員想改去的時段已取消，無法同意改期',
  ])('「同意改期」不能選時停用並顯示原因：%s', (reason) => {
    render(<LeaveResolveActions requestId={REQUEST_ID} reschedule={{ allowed: false, reason }} />)
    expect(radio('同意改期')).toBeDisabled()
    expect(radio('同意改期')).toHaveAccessibleDescription(reason)
    fireEvent.click(radio('同意改期'))
    expect(radio('同意改期')).not.toBeChecked()
    expect(submit()).toBeDisabled()
  })

  it('沒選處理方式不能送', () => {
    render(<LeaveResolveActions requestId={REQUEST_ID} reschedule={ALLOWED} />)
    fireEvent.change(noteBox(), { target: { value: '說明' } })
    expect(submit()).toBeDisabled()
    fireEvent.submit(submit().closest('form')!)
    expect(h.execute).not.toHaveBeenCalled()
  })

  it('選不同意：沒填或只有空白不能送；填了可以送，帶去頭尾空白的說明', () => {
    render(<LeaveResolveActions requestId={REQUEST_ID} reschedule={ALLOWED} />)
    fireEvent.click(radio('不同意'))
    expect(radio('不同意')).toBeChecked()
    expect(submit()).toBeDisabled()
    fireEvent.change(noteBox(), { target: { value: ' \n　' } })
    expect(submit()).toBeDisabled()
    fireEvent.submit(submit().closest('form')!)
    expect(h.execute).not.toHaveBeenCalled()
    fireEvent.change(noteBox(), { target: { value: '  這週時段都滿了 ' } })
    expect(submit()).toBeEnabled()
    fireEvent.click(submit())
    expect(h.execute).toHaveBeenCalledWith({
      requestId: REQUEST_ID,
      decision: 'reject',
      note: '這週時段都滿了',
    })
  })

  it('選同意退回、不填說明也能送，不帶說明', () => {
    render(<LeaveResolveActions requestId={REQUEST_ID} reschedule={ALLOWED} />)
    fireEvent.click(radio('同意退回'))
    expect(submit()).toBeEnabled()
    fireEvent.click(submit())
    expect(h.execute).toHaveBeenCalledWith({ requestId: REQUEST_ID, decision: 'approve_refund' })
  })

  it('選同意改期、有填說明：帶處理方式與說明', () => {
    render(<LeaveResolveActions requestId={REQUEST_ID} reschedule={ALLOWED} />)
    fireEvent.click(radio('同意改期'))
    fireEvent.change(noteBox(), { target: { value: '沒問題，週六見' } })
    fireEvent.click(submit())
    expect(h.execute).toHaveBeenCalledWith({
      requestId: REQUEST_ID,
      decision: 'approve_reschedule',
      note: '沒問題，週六見',
    })
  })

  it('送出失敗（時段剛被訂滿）：留在原畫面跳出訊息（只有一處），已選與已填的內容都還在，不重新整理', () => {
    render(<LeaveResolveActions requestId={REQUEST_ID} reschedule={ALLOWED} />)
    fireEvent.click(radio('同意改期'))
    fireEvent.change(noteBox(), { target: { value: '週六見' } })
    fireEvent.click(submit())
    act(() => h.callbacks.onError?.({ error: { serverError: { message: '這個時段名額已滿' } } }))
    expect(h.toastError).toHaveBeenCalledTimes(1)
    expect(h.toastError).toHaveBeenCalledWith('這個時段名額已滿')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(radio('同意改期')).toBeChecked()
    expect(noteBox()).toHaveValue('週六見')
    expect(submit()).toBeEnabled()
    expect(h.refresh).not.toHaveBeenCalled()
  })

  it('輸入檢查沒過：顯示通用的白話訊息', () => {
    render(<LeaveResolveActions requestId={REQUEST_ID} reschedule={ALLOWED} />)
    act(() => h.callbacks.onError?.({ error: { validationErrors: { note: ['x'] } } }))
    expect(h.toastError).toHaveBeenCalledWith('請確認處理方式與處理說明後再送出')
  })

  it('送出成功：顯示成功訊息並重新整理頁面', () => {
    render(<LeaveResolveActions requestId={REQUEST_ID} reschedule={ALLOWED} />)
    fireEvent.click(radio('同意退回'))
    fireEvent.click(submit())
    act(() => h.callbacks.onSuccess?.({ data: { ok: true } }))
    expect(h.toastSuccess).toHaveBeenCalledWith('已同意退回')
    expect(h.refresh).toHaveBeenCalledTimes(1)
  })

  it('畫面文字不含禁用詞', () => {
    const { container } = render(
      <LeaveResolveActions requestId={REQUEST_ID} reschedule={ALLOWED} />,
    )
    const text = container.textContent ?? ''
    for (const term of FORBIDDEN_TERMS) expect(text).not.toContain(term)
  })
})
