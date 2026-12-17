import { render, screen } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import { SubNav } from '@/components/shell/sub-nav'

const ITEMS = [
  { href: '/settings/profile', label: '公開頁', eng: 'PROFILE' },
  { href: '/settings/notifications', label: '通知', eng: 'NOTIF' },
]

describe('SubNav', () => {
  it('renders all items', () => {
    render(<SubNav items={ITEMS} active="/settings/profile" />)
    expect(screen.getByText('PROFILE')).toBeInTheDocument()
    expect(screen.getByText('NOTIF')).toBeInTheDocument()
  })

  it('marks the active item with aria-current', () => {
    render(<SubNav items={ITEMS} active="/settings/notifications" />)
    const active = screen.getByText('NOTIF').closest('a')
    expect(active).toHaveAttribute('aria-current', 'page')
  })

  // 手機寬度放不下時：每一項不換行、不被擠窄，整列改成可以左右滑
  it('keeps every item on one line and unshrunk', () => {
    render(<SubNav items={ITEMS} active="/settings/profile" />)
    for (const eng of ['PROFILE', 'NOTIF']) {
      const link = screen.getByText(eng).closest('a')
      expect(link).toHaveClass('shrink-0', 'whitespace-nowrap')
    }
  })

  it('lets the nav scroll horizontally within its container', () => {
    render(<SubNav items={ITEMS} active="/settings/profile" />)
    expect(screen.getByRole('navigation')).toHaveClass('max-w-full', 'overflow-x-auto')
  })

  it('still appends a caller className', () => {
    render(<SubNav items={ITEMS} active="/settings/profile" className="mt-4" />)
    const nav = screen.getByRole('navigation')
    expect(nav).toHaveClass('mt-4')
    expect(nav).toHaveClass('overflow-x-auto')
  })
})
