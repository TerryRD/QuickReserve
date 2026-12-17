'use client'

// 名單表格（示意圖 E8b）：一筆一列，每一題一欄（停用的題目也有一欄）；點欄位標題排序；手機上左右捲動。
// 全站沒有表格元件，用原生 <table>。排序規則在 roster-model 的 sortSignups。
import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { REFUND_STATE_LABEL_TENANT } from '@/lib/events/event-terms'
import { formatTwMobile } from '@/lib/events/phone'
import { formatTaipeiMonthDayTime } from '@/lib/taipei-time'
import {
  formatNtd,
  sortSignups,
  type RosterSignup,
  type SortDir,
  type SortKey,
} from './roster-model'

export type TableRow = RosterSignup & {
  /** 狀態文字（已經過 effectiveSignupStatus、signupStatusLabelTenant） */
  statusText: string
  /** 每一題的回答文字，順序同 columns */
  answerTexts: string[]
}

const DASH = '—'

function SortHeader({
  label,
  sortKey,
  active,
  dir,
  onSort,
}: {
  label: string
  sortKey: SortKey
  active: boolean
  dir: SortDir
  onSort: (key: SortKey) => void
}) {
  const Icon = !active ? ArrowUpDown : dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <th
      scope="col"
      aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className="px-3 py-2 text-left font-medium"
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="inline-flex items-center gap-1 hover:text-foreground"
      >
        {label}
        <Icon className={`size-3 ${active ? 'text-foreground' : 'text-muted-foreground/60'}`} />
      </button>
    </th>
  )
}

function PlainHeader({ label }: { label: string }) {
  return (
    <th scope="col" className="px-3 py-2 text-left font-medium">
      {label}
    </th>
  )
}

export function RosterTable({ rows, columns }: { rows: TableRow[]; columns: string[] }) {
  const [sortKey, setSortKey] = useState<SortKey>('code')
  const [dir, setDir] = useState<SortDir>('asc')

  const sorted = useMemo(() => sortSignups(rows, sortKey, dir), [rows, sortKey, dir])

  function onSort(key: SortKey) {
    if (key === sortKey) setDir(dir === 'asc' ? 'desc' : 'asc')
    else {
      setSortKey(key)
      setDir('asc')
    }
  }

  const header = (label: string, key: SortKey) => (
    <SortHeader label={label} sortKey={key} active={sortKey === key} dir={dir} onSort={onSort} />
  )

  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="font-cjk w-full min-w-max border-collapse text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr className="whitespace-nowrap">
              {header('編號', 'code')}
              {header('姓名', 'name')}
              <PlainHeader label="電話" />
              {header('人數', 'headcount')}
              {header('狀態', 'status')}
              <PlainHeader label="金額" />
              <PlainHeader label="末 5 碼" />
              {columns.map((label, i) => (
                <PlainHeader key={i} label={label} />
              ))}
              {header('報名時間', 'createdAt')}
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 ? (
              <tr>
                <td
                  colSpan={8 + columns.length}
                  className="px-3 py-8 text-center text-muted-foreground"
                >
                  沒有符合的報名
                </td>
              </tr>
            ) : (
              sorted.map((r) => (
                <tr key={r.id} className="border-t border-border align-top">
                  <td className="whitespace-nowrap px-3 py-2 font-mono">{r.code}</td>
                  <td className="whitespace-nowrap px-3 py-2">{r.name}</td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono">
                    {formatTwMobile(r.phone)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">{r.headcount}</td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {r.statusText}
                    {r.waitlistPosition !== null && `・第 ${r.waitlistPosition} 順位`}
                    {r.refundState && (
                      <span className="ml-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] text-amber-800">
                        {REFUND_STATE_LABEL_TENANT[r.refundState]}
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {r.status === 'waitlisted' ? DASH : formatNtd(r.amount)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono">
                    {r.transferLast5 ?? DASH}
                  </td>
                  {r.answerTexts.map((text, i) => (
                    <td key={i} className="max-w-[16rem] px-3 py-2">
                      <span className="line-clamp-3 break-words" title={text || undefined}>
                        {text || DASH}
                      </span>
                    </td>
                  ))}
                  <td className="whitespace-nowrap px-3 py-2">
                    {formatTaipeiMonthDayTime(r.createdAt)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <p className="text-center text-xs text-muted-foreground sm:hidden">← 左右滑動看其他欄 →</p>
    </div>
  )
}
