// 行事曆「檢視」下拉（member-filter.tsx）寫進網址的 members 參數：
//   - Owner（預設看全部）：全選＝不帶參數，其他＝逗號分隔
//   - 助教（預設只看自己）：只勾自己＝不帶參數，全選＝members=all，其他＝逗號分隔
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const push = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams('view=month'),
}))

import MemberFilter from '@/app/(tenant)/calendar/member-filter'

const MEMBERS = [
  { id: 'm-owner', role: 'owner', label: '林雅婷', isSelf: false },
  { id: 'm-self', role: 'staff', label: '我', isSelf: true },
  { id: 'm-other', role: 'staff', label: '陳教練', isSelf: false },
]

function open(selectedIds: string[], defaultSelfOnly: boolean) {
  render(
    <MemberFilter
      members={MEMBERS}
      selectedIds={selectedIds}
      week="2026-12-02"
      defaultSelfOnly={defaultSelfOnly}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: /檢視/ }))
}

const lastUrl = () => new URL(push.mock.calls.at(-1)![0] as string, 'http://x')

beforeEach(() => push.mockReset())

describe('助教（預設只看自己）', () => {
  it('打開時顯示只看自己；勾選別的教練 → members＝自己＋那位，保留其他參數', () => {
    open(['m-self'], true)
    expect(screen.getByRole('button', { name: /檢視：我/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: /陳教練/ }))
    const url = lastUrl()
    expect(url.pathname).toBe('/calendar')
    expect(url.searchParams.get('members')).toBe('m-self,m-other')
    expect(url.searchParams.get('view')).toBe('month')
    expect(url.searchParams.get('week')).toBe('2026-12-02')
  })

  it('全選 → members=all（不帶參數會變回只看自己）', () => {
    open(['m-self'], true)
    fireEvent.click(screen.getByRole('button', { name: '全選' }))
    expect(lastUrl().searchParams.get('members')).toBe('all')
  })

  it('取消別人、只剩自己 → 不帶 members（回到預設）', () => {
    open(['m-self', 'm-other'], true)
    fireEvent.click(screen.getByRole('checkbox', { name: /陳教練/ }))
    expect(lastUrl().searchParams.has('members')).toBe(false)
  })
})

describe('Owner（預設看全部，行為不變）', () => {
  it('全選 → 不帶 members', () => {
    open(['m-owner'], false)
    fireEvent.click(screen.getByRole('button', { name: '全選' }))
    expect(lastUrl().searchParams.has('members')).toBe(false)
  })

  it('勾選幾位 → 逗號分隔', () => {
    open(['m-owner'], false)
    fireEvent.click(screen.getByRole('checkbox', { name: /陳教練/ }))
    expect(lastUrl().searchParams.get('members')).toBe('m-owner,m-other')
  })
})
