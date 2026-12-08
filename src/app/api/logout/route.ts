import { NextResponse } from 'next/server'
import { createSupabaseServerClient } from '@/lib/supabase/server'

/**
 * 登出。表單（LogoutForm）會在送出前把這台裝置的推播 endpoint 放進 `endpoint` 欄位，
 * 這裡在 signOut 之前刪掉「屬於目前登入者」的那筆訂閱——共用裝置換人登入後，
 * 才不會繼續收到前一個人的推播。瀏覽器端的 unsubscribe 由 LogoutForm 負責。
 * 沒帶 endpoint（沒訂閱、瀏覽器不支援、關掉 JS）就只登出。
 */
export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient()

  const endpoint = await readEndpoint(request)
  if (endpoint) {
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (user) {
      const { error } = await supabase
        .from('push_subscriptions')
        .delete()
        .eq('user_id', user.id)
        .eq('endpoint', endpoint)
      // 刪不掉也照樣登出：瀏覽器端已 unsubscribe，這筆 endpoint 之後發送會失效並由發送端清掉。
      if (error) console.error('[logout] 刪除推播訂閱失敗', error.message)
    }
  }

  await supabase.auth.signOut()
  const { origin } = new URL(request.url)
  return NextResponse.redirect(`${origin}/login`, { status: 303 })
}

async function readEndpoint(request: Request): Promise<string | null> {
  try {
    const form = await request.formData()
    const value = form.get('endpoint')
    return typeof value === 'string' && value.length > 0 ? value : null
  } catch {
    return null
  }
}
