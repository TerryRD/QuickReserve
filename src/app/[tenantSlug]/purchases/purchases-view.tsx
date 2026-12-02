// 學員的購課紀錄畫面（只吃 props、不查資料；查詢在 page.tsx）。示意圖 M6：多一種「補堂 1 堂」的列。
import Link from 'next/link'
import { ArrowLeft, Wallet } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { PURCHASE_APPROVAL_LABEL } from '@/lib/booking-terms'
import { formatTaipeiDate, formatTaipeiTime } from '@/lib/taipei-time'
import { makeupSourceText } from './purchase-display'

const STATUS_LABEL: Record<string, { label: string; color: string }> = {
  pending_review: {
    label: PURCHASE_APPROVAL_LABEL.pending_review,
    color: 'bg-amber-100 text-amber-800',
  },
  confirmed: { label: PURCHASE_APPROVAL_LABEL.confirmed, color: 'bg-emerald-100 text-emerald-800' },
  rejected: { label: PURCHASE_APPROVAL_LABEL.rejected, color: 'bg-slate-200 text-slate-700' },
}

const MAKEUP_STATUS = {
  usable: { label: '可使用', color: 'bg-emerald-100 text-emerald-800' },
  used: { label: '已用完', color: 'bg-slate-200 text-slate-700' },
  expired: { label: '已過期', color: 'bg-slate-200 text-slate-700' },
} as const

export type PurchaseRowView = {
  id: string
  name: string
  serviceName: string | null
  approvalStatus: string
  classesTotal: number
  classesUsed: number
  expiresAt: string | null
  rejectedReason: string | null
  createdAt: string
  /** 補堂才有：來源預約（讀不到時間時 startAt 為 null，仍可連過去） */
  makeup: {
    sourceBookingId: string | null
    source: { startAt: string | null; serviceName: string | null } | null
  } | null
}

/** 補堂的狀態：可使用／已用完／已過期 */
export function makeupStatus(
  p: Pick<PurchaseRowView, 'classesTotal' | 'classesUsed' | 'expiresAt'>,
  now: Date,
): keyof typeof MAKEUP_STATUS {
  if (p.expiresAt && new Date(p.expiresAt).getTime() <= now.getTime()) return 'expired'
  return p.classesUsed >= p.classesTotal ? 'used' : 'usable'
}

function MakeupSource({ makeup }: { makeup: NonNullable<PurchaseRowView['makeup']> }) {
  const text = makeupSourceText(makeup.source) ?? '原本那堂課的退回'
  if (!makeup.sourceBookingId) return <>{text}</>
  return (
    <Link
      href={`/my-bookings/${makeup.sourceBookingId}`}
      className="underline underline-offset-[3px] hover:text-muted-foreground"
    >
      {text}
    </Link>
  )
}

export function PurchasesView({
  tenant,
  purchases,
  now,
}: {
  tenant: { name: string; slug: string }
  /** 讀取失敗為 'error'（不顯示成沒有紀錄） */
  purchases: PurchaseRowView[] | 'error'
  now: Date
}) {
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <div>
        <Link
          href={`/${tenant.slug}`}
          className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />回 {tenant.name}
        </Link>
        <h1 className="font-display text-3xl tracking-tight">
          <span className="italic">購課紀錄</span>
        </h1>
      </div>

      {purchases === 'error' ? (
        <Card>
          <CardContent className="p-12 text-center">
            <Wallet className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-3 font-medium text-slate-700">目前無法取得購課紀錄，請稍後再試</p>
          </CardContent>
        </Card>
      ) : purchases.length === 0 ? (
        <Card>
          <CardContent className="p-12 text-center">
            <Wallet className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-3 font-medium text-slate-700">尚無購買紀錄</p>
            <Link
              href={`/${tenant.slug}/packages`}
              className="mt-3 inline-block text-sm text-blue-600 hover:underline"
            >
              去購買堂數 →
            </Link>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {purchases.map((p) => {
            const status = p.makeup
              ? MAKEUP_STATUS[makeupStatus(p, now)]
              : (STATUS_LABEL[p.approvalStatus] ?? STATUS_LABEL.pending_review!)
            const remaining = p.classesTotal - p.classesUsed
            const showBalance = p.makeup !== null || p.approvalStatus === 'confirmed'
            return (
              <Card key={p.id}>
                <CardContent className="p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display text-lg italic">{p.name}</h3>
                      <p className="text-xs text-muted-foreground">{p.serviceName ?? '—'}</p>
                    </div>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${status.color}`}
                    >
                      {status.label}
                    </span>
                  </div>
                  {showBalance && (
                    <div className="mt-3 grid gap-1 text-sm sm:grid-cols-2">
                      <div>
                        <span className="text-muted-foreground">剩餘堂數：</span>
                        <span className="font-medium">
                          {remaining} / {p.classesTotal} 堂
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">到期：</span>
                        {p.expiresAt ? formatTaipeiDate(p.expiresAt) : '永久'}
                      </div>
                      {p.makeup && (
                        <div className="sm:col-span-2">
                          <span className="text-muted-foreground">來源：</span>
                          <MakeupSource makeup={p.makeup} />
                        </div>
                      )}
                    </div>
                  )}
                  {p.approvalStatus === 'rejected' && p.rejectedReason && !p.makeup && (
                    <div className="mt-3 rounded border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                      拒絕原因：{p.rejectedReason}
                    </div>
                  )}
                  <div className="mt-3 text-[10px] text-muted-foreground">
                    {p.makeup ? '發放於' : '申請於'} {formatTaipeiDate(p.createdAt)}{' '}
                    {formatTaipeiTime(p.createdAt)}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
