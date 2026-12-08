'use client'

import { useRef, type FormEvent, type ReactNode } from 'react'

/**
 * 登出表單（各版面的「登出」按鈕共用）。按鈕的外觀由 children 決定，這裡不加任何樣式。
 *
 * 送出前先解除這台裝置的推播訂閱：把 endpoint 帶給 /api/logout（伺服器端刪掉目前登入者
 * 的那筆），再在瀏覽器端 unsubscribe。共用裝置換人登入後，才不會收到前一個人的推播。
 * 取訂閱失敗也照樣登出；沒有 JS 時表單照原樣送出、只登出。
 */
export function LogoutForm({ children }: { children: ReactNode }) {
  const endpointRef = useRef<HTMLInputElement>(null)
  const submittingRef = useRef(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    if (submittingRef.current) return
    event.preventDefault()
    submittingRef.current = true
    const form = event.currentTarget

    try {
      const sub = await currentPushSubscription()
      if (sub) {
        if (endpointRef.current) endpointRef.current.value = sub.endpoint
        await sub.unsubscribe()
      }
    } catch (err) {
      console.error('[logout] 解除推播訂閱失敗', err)
    }

    form.submit()
  }

  return (
    <form action="/api/logout" method="post" onSubmit={handleSubmit}>
      <input ref={endpointRef} type="hidden" name="endpoint" defaultValue="" />
      {children}
    </form>
  )
}

/** 這台裝置目前的推播訂閱；沒註冊 service worker 或不支援推播時回 null（不會卡住等 ready）。 */
async function currentPushSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null
  const reg = await navigator.serviceWorker.getRegistration()
  if (!reg) return null
  return reg.pushManager.getSubscription()
}
