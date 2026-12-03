import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import LateCancelDialog from '@/components/bookings/late-cancel-dialog'
import { FORBIDDEN_TERMS } from '@/lib/booking-terms'

function renderDialog() {
  const onConfirm = vi.fn()
  render(
    <LateCancelDialog
      trigger={<button type="button">學員臨時取消</button>}
      isPending={false}
      onConfirm={onConfirm}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '學員臨時取消' }))
  return { onConfirm }
}

const confirmButton = () => screen.getByRole('button', { name: '登記臨時取消' })

describe('學員臨時取消對話框（示意圖 M9）', () => {
  it('標題、固定的三件事、原因欄、返回與確認鈕', async () => {
    renderDialog()
    const dialog = await screen.findByRole('alertdialog')
    expect(screen.getByText('登記學員臨時取消？')).toBeInTheDocument()
    const text = dialog.textContent ?? ''
    expect(text).toContain('學員已經過了取消期限、臨時說不能來時使用。')
    expect(text).toContain('不退回這 1 堂')
    expect(text).toContain('這個名額不會再開放給別人預約')
    expect(text).toContain('學員會收到通知，並看到您填的原因')
    expect(screen.getByLabelText('原因＊')).toHaveAttribute('maxLength', '500')
    expect(screen.getByText('0 / 500')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '返回' })).toBeInTheDocument()
    expect(confirmButton()).toBeInTheDocument()
  })

  it('未填或只有空白不能送出；填了才送出（去頭尾空白）', async () => {
    const { onConfirm } = renderDialog()
    await waitFor(() => expect(confirmButton()).toBeDisabled())
    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' \n　' } })
    expect(confirmButton()).toBeDisabled()
    fireEvent.click(confirmButton())
    expect(onConfirm).not.toHaveBeenCalled()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '  學員臨時發燒 ' } })
    expect(confirmButton()).toBeEnabled()
    fireEvent.click(confirmButton())
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('學員臨時發燒'))
  })

  it('畫面文字不含禁用詞', async () => {
    renderDialog()
    const text = (await screen.findByRole('alertdialog')).textContent ?? ''
    for (const term of FORBIDDEN_TERMS) expect(text).not.toContain(term)
  })
})
