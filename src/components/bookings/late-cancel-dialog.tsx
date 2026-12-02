'use client'

import type { ReactElement } from 'react'
import CancelReasonDialog from '@/components/bookings/cancel-reason-dialog'

/** 學員臨時取消固定要讓教練知道的三件事（示意圖 M9）：[前段, 粗體, 後段] */
export const LATE_CANCEL_CONSEQUENCES: readonly (readonly [string, string, string])[] = [
  ['', '不退回', '這 1 堂'],
  ['這個名額', '不會再開放', '給別人預約'],
  ['學員會收到通知，並看到你填的原因', '', ''],
]

export type LateCancelDialogProps = {
  trigger: ReactElement
  isPending: boolean
  /** 收到去除前後空白後的原因（必填、不超過 500 字）；回傳 false 時對話框保持開啟 */
  onConfirm: (reason: string) => void | boolean | Promise<void | boolean>
}

/**
 * 「學員臨時取消」對話框（示意圖 M9）：沿用取消對話框的元件（必填原因、500 字、返回／確認的排列），
 * 只換標題、說明與確認鈕文字。說明放在對話框的描述段落裡，條列用行內元素排成清單，避免段落裡放清單元素。
 */
export default function LateCancelDialog({ trigger, isPending, onConfirm }: LateCancelDialogProps) {
  return (
    <CancelReasonDialog
      trigger={trigger}
      title="登記學員臨時取消？"
      description={
        <>
          學員已經過了取消期限、臨時說不能來時使用。
          {LATE_CANCEL_CONSEQUENCES.map(([before, strong, after]) => (
            <span key={before + strong} className="ml-5 mt-1 list-item list-disc text-left">
              {before}
              {strong && <b className="font-semibold text-foreground">{strong}</b>}
              {after}
            </span>
          ))}
        </>
      }
      reasonLabel="原因"
      confirmLabel="登記臨時取消"
      isPending={isPending}
      onConfirm={onConfirm}
    />
  )
}
