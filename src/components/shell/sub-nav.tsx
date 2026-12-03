'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import { cn } from '@/lib/utils'

type SubNavItem = { href: string; label: string; eng: string }

/**
 * 設定頁上方的分頁列。
 * 項目放不下時（手機寬度）整列可以左右滑，每一項不換行、不被擠窄；
 * 進到頁面時把目前所在的那一項捲進看得到的範圍（否則排在後面的分頁會以為不見了）。
 */
export function SubNav({
  items,
  active,
  className,
}: {
  items: SubNavItem[]
  active: string
  className?: string
}) {
  const navRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const nav = navRef.current
    const current = nav?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!nav || !current) return
    // 只捲分頁列自己，不動整頁的捲動位置。
    // 用畫面上的位置差算，不用 offsetLeft（那是相對於最近的定位祖先，不是分頁列本身）
    const left = current.getBoundingClientRect().left - nav.getBoundingClientRect().left
    const target = nav.scrollLeft + left - (nav.clientWidth - current.offsetWidth) / 2
    nav.scrollLeft = Math.max(0, target)
  }, [active])

  return (
    <nav
      ref={navRef}
      // 鍵盤 Tab 到只露出一半的分頁時，瀏覽器不會自己捲；這裡補捲到整項看得到
      onFocus={(e) => {
        if (e.target !== e.currentTarget) {
          e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        }
      }}
      className={cn(
        'inline-flex max-w-full overflow-x-auto rounded-full border border-border bg-card p-1 shadow-[0_8px_24px_-18px_rgba(0,0,0,0.18)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        className,
      )}
    >
      {items.map((it) => {
        const isActive = it.href === active
        return (
          <Link
            key={it.href}
            href={it.href}
            aria-current={isActive ? 'page' : undefined}
            className={cn(
              'flex shrink-0 items-baseline gap-2 whitespace-nowrap rounded-full px-4 py-2 text-sm transition',
              isActive
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            <span className="font-cjk">{it.label}</span>
            <span className="font-mono text-[10px] tracking-[0.15em] opacity-70">{it.eng}</span>
          </Link>
        )
      })}
    </nav>
  )
}
