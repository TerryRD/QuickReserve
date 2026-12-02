'use client'

// 收款帳號設定（示意圖 E3）：Owner 可改、助教唯讀。只吃 props，不查資料。
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAction } from 'next-safe-action/hooks'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Kicker } from '@/components/ui/kicker'
import { SubNav } from '@/components/shell/sub-nav'
import { formatTaipeiDate, formatTaipeiTime } from '@/lib/taipei-time'
import { cn } from '@/lib/utils'
import { savePaymentSettingsAction } from '../actions'
import { paymentSettingsIssues } from './payment-schema'

export type PaymentSettingsValues = {
  bankName: string
  bankCode: string
  accountNumber: string
  accountName: string
}

export type PaymentSettingsViewProps = {
  navItems: { href: string; label: string; eng: string }[]
  /** 只有 Owner 可以改 */
  canEdit: boolean
  /** 讀取失敗：顯示錯誤，不可顯示成「還沒有設定」 */
  loadError: boolean
  /** 還沒設定是 null */
  initial: PaymentSettingsValues | null
  /** 最後修改：誰（找不到人時 null）、什麼時候 */
  lastUpdated: { byName: string | null; at: string } | null
}

const EMPTY: PaymentSettingsValues = {
  bankName: '',
  bankCode: '',
  accountNumber: '',
  accountName: '',
}

const lab = 'mb-1 block text-sm font-medium'
const err = 'mt-1 text-xs text-destructive'

export default function PaymentSettingsView({
  navItems,
  canEdit,
  loadError,
  initial,
  lastUpdated,
}: PaymentSettingsViewProps) {
  const router = useRouter()
  const [v, setV] = useState<PaymentSettingsValues>(initial ?? EMPTY)
  const [issues, setIssues] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const save = useAction(savePaymentSettingsAction)

  async function submit() {
    setFormError(null)
    const found = paymentSettingsIssues(v)
    setIssues(found)
    if (Object.keys(found).length > 0) return
    const res = await save.executeAsync(v)
    if (res?.data) {
      toast.success('已儲存收款帳號')
      router.refresh()
      return
    }
    const m = res?.serverError?.message
    setFormError(typeof m === 'string' && m.trim() ? m : '儲存失敗，請稍後再試')
  }

  const field = (key: keyof PaymentSettingsValues, label: string, extra?: string) => (
    <div>
      <label className={lab} htmlFor={`pay-${key}`}>
        {label}
        {canEdit && '＊'}
        {extra && canEdit && <small className="ml-1 text-muted-foreground">{extra}</small>}
      </label>
      <Input
        id={`pay-${key}`}
        value={v[key]}
        readOnly={!canEdit}
        inputMode={key === 'bankCode' || key === 'accountNumber' ? 'numeric' : undefined}
        className={cn(!canEdit && 'bg-muted', key === 'accountNumber' && 'font-mono')}
        onChange={(e) => setV((prev) => ({ ...prev, [key]: e.target.value }))}
        aria-invalid={!!issues[key]}
      />
      {issues[key] && <p className={err}>{issues[key]}</p>}
    </div>
  )

  return (
    <div className="space-y-7 pb-12">
      <div>
        <Kicker>SETTINGS · 教練設定</Kicker>
        <h1 className="font-display font-cjk mt-2 text-3xl font-black uppercase sm:text-4xl">
          收款帳號
        </h1>
        <p className="font-cjk mt-2 text-sm text-muted-foreground">
          報名「轉帳付款」活動的人，報名完成後會看到這個帳號
        </p>
      </div>

      <SubNav items={navItems} active="/settings/payment" className="max-w-full overflow-x-auto" />

      {loadError ? (
        <div
          role="alert"
          className="max-w-xl rounded-2xl border bg-card p-10 text-center text-sm text-muted-foreground"
        >
          目前無法取得資料，請稍後再試
        </div>
      ) : (
        <section className="max-w-xl space-y-4 rounded-2xl border bg-card p-4 sm:p-5">
          {!canEdit && !initial ? (
            <p className="text-sm text-muted-foreground">
              還沒有設定收款帳號，請負責人先設定收款帳號。
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                {field('bankName', '銀行名稱')}
                {field('bankCode', '銀行代碼', '3 碼')}
              </div>
              {field('accountNumber', '帳號', '只填數字')}
              {field('accountName', '戶名')}
            </>
          )}
          {!canEdit && (
            <p className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">
              只有 Owner 可以修改收款帳號。要改請找 Owner。
            </p>
          )}
          {lastUpdated && (
            <p className="text-xs text-muted-foreground">
              最後修改：{lastUpdated.byName ? `${lastUpdated.byName}・` : ''}
              {formatTaipeiDate(lastUpdated.at)} {formatTaipeiTime(lastUpdated.at)}
            </p>
          )}
          {formError && (
            <p role="alert" className="text-sm text-destructive">
              {formError}
            </p>
          )}
          {canEdit && (
            <div className="flex justify-end">
              <Button type="button" onClick={() => void submit()} disabled={save.isPending}>
                儲存
              </Button>
            </div>
          )}
        </section>
      )}

      <p className="max-w-xl rounded-xl bg-sky-50 px-3 py-2 text-xs text-sky-900">
        這個帳號不會出現在公開頁或活動頁，只有報名了轉帳活動、而且不是候補的人，在自己的報名結果頁看得到。
      </p>
    </div>
  )
}
