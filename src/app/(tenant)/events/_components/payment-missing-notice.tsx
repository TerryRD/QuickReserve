// 轉帳的活動而教練團隊沒有收款帳號時的警告（示意圖 E2「還沒設定收款帳號時」、規格 §4.3、§7）。只吃 props。
import Link from 'next/link'
import { cn } from '@/lib/utils'

export type PaymentMissingNoticeProps = {
  /** cannot_open：草稿或新活動，還不能開放；live_missing：已開放或停止報名，報名的人現在看不到收款帳號 */
  kind: 'cannot_open' | 'live_missing'
  isOwner: boolean
  /** 連結開新分頁（表單上用，避免剛填的內容不見） */
  newTab?: boolean
  className?: string
}

export default function PaymentMissingNotice({
  kind,
  isOwner,
  newTab = false,
  className,
}: PaymentMissingNoticeProps) {
  const link = (text: string) => (
    <Link
      href="/settings/payment"
      target={newTab ? '_blank' : undefined}
      className="ml-1 underline underline-offset-2"
    >
      {text}
    </Link>
  )
  return (
    <div
      role={kind === 'live_missing' ? 'alert' : undefined}
      data-testid={kind === 'live_missing' ? 'payment-missing-live' : 'payment-missing'}
      className={cn(
        'rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900',
        className,
      )}
    >
      {kind === 'cannot_open' ? (
        isOwner ? (
          <>
            還沒有設定收款帳號，所以還不能開放轉帳的活動。
            {link('現在去設定')}
          </>
        ) : (
          '還沒有設定收款帳號，請負責人先設定收款帳號。'
        )
      ) : isOwner ? (
        <>
          還沒有設定收款帳號，報名的人現在看不到收款帳號。
          {link('請到收款帳號設定填寫')}
        </>
      ) : (
        '還沒有設定收款帳號，報名的人現在看不到收款帳號。請負責人先設定收款帳號。'
      )}
    </div>
  )
}
