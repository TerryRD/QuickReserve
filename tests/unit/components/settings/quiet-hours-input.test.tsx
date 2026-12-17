import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { QuietHoursInput } from '@/components/settings/quiet-hours-input'

describe('QuietHoursInput', () => {
  it('renders enabled toggle, start, end inputs', () => {
    render(<QuietHoursInput start="22:00" end="07:00" onChange={() => {}} />)
    expect(screen.getByRole('switch', { name: '勿擾時段' })).toBeChecked()
    expect(screen.getByDisplayValue('22:00')).toBeInTheDocument()
    expect(screen.getByDisplayValue('07:00')).toBeInTheDocument()
  })

  it('shows disabled state when both are null', () => {
    render(<QuietHoursInput start={null} end={null} onChange={() => {}} />)
    expect(screen.getByRole('switch', { name: '勿擾時段' })).not.toBeChecked()
  })

  it('calls onChange when start changes', () => {
    const onChange = vi.fn()
    render(<QuietHoursInput start="22:00" end="07:00" onChange={onChange} />)
    fireEvent.change(screen.getByDisplayValue('22:00'), { target: { value: '23:00' } })
    expect(onChange).toHaveBeenCalledWith({ start: '23:00', end: '07:00' })
  })

  it('打開開關 → 帶預設時段 22:00 到 07:00', () => {
    const onChange = vi.fn()
    render(<QuietHoursInput start={null} end={null} onChange={onChange} />)
    fireEvent.click(screen.getByRole('switch', { name: '勿擾時段' }))
    expect(onChange).toHaveBeenCalledWith({ start: '22:00', end: '07:00' })
  })

  it('關掉開關 → 兩個時間都清空', () => {
    const onChange = vi.fn()
    render(<QuietHoursInput start="22:00" end="07:00" onChange={onChange} />)
    fireEvent.click(screen.getByRole('switch', { name: '勿擾時段' }))
    expect(onChange).toHaveBeenCalledWith({ start: null, end: null })
  })

  it('說明文字：勿擾時段內不推播、站內仍有，不再說延後發送', () => {
    const { container } = render(<QuietHoursInput start="22:00" end="07:00" onChange={() => {}} />)
    expect(container.textContent).toContain('勿擾時段內不推播，通知仍會出現在站內的通知清單。')
    expect(container.textContent).not.toContain('延後')
  })
})
