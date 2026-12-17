import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { Switch } from '@/components/ui/switch'

describe('Switch', () => {
  it('是開關角色，帶名稱與開／關狀態', () => {
    render(<Switch checked aria-label="預約取消" onCheckedChange={() => {}} />)
    const sw = screen.getByRole('switch', { name: '預約取消' })
    expect(sw).toHaveAttribute('aria-checked', 'true')
    expect(sw).toHaveAttribute('type', 'button')
    expect(sw.className).toContain('bg-foreground')
  })

  it('關的時候是灰底', () => {
    render(<Switch checked={false} aria-label="每週摘要" onCheckedChange={() => {}} />)
    const sw = screen.getByRole('switch', { name: '每週摘要' })
    expect(sw).toHaveAttribute('aria-checked', 'false')
    expect(sw.className).toContain('bg-muted-foreground/40')
  })

  it('點一下 → 回傳相反的值', () => {
    const onCheckedChange = vi.fn()
    render(<Switch checked={false} aria-label="開關" onCheckedChange={onCheckedChange} />)
    fireEvent.click(screen.getByRole('switch'))
    expect(onCheckedChange).toHaveBeenCalledWith(true)
  })

  it('停用時點了沒有反應', () => {
    const onCheckedChange = vi.fn()
    render(<Switch checked aria-label="開關" disabled onCheckedChange={onCheckedChange} />)
    const sw = screen.getByRole('switch')
    expect(sw).toBeDisabled()
    fireEvent.click(sw)
    expect(onCheckedChange).not.toHaveBeenCalled()
  })
})
