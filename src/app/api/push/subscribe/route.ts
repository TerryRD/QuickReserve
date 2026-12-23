import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabase/server'

const SubscriptionSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string(),
    auth: z.string(),
  }),
})

export async function POST(request: NextRequest) {
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'invalid json' }, { status: 400 })
  }
  const parsed = SubscriptionSchema.safeParse(body)
  if (!parsed.success)
    return NextResponse.json(
      { error: 'invalid subscription', details: parsed.error.flatten() },
      { status: 400 },
    )

  const userAgent = request.headers.get('user-agent') ?? null

  // 同一台裝置（同一個 endpoint）先前掛在別的帳號（共用裝置換人登入、前一人沒登出）：
  // 先拿掉別人的那筆，再掛到目前登入者。RLS 只讓使用者動自己的列，刪別人的列要用最高權限連線；
  // 條件限定 endpoint 相同且不是自己，不會動到其他裝置。
  const admin = createSupabaseAdminClient()
  const { error: releaseError } = await admin
    .from('push_subscriptions')
    .delete()
    .eq('endpoint', parsed.data.endpoint)
    .neq('user_id', user.id)
  if (releaseError) return NextResponse.json({ error: releaseError.message }, { status: 500 })

  const { error } = await supabase.from('push_subscriptions').upsert(
    {
      user_id: user.id,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      user_agent: userAgent,
      last_used_at: new Date().toISOString(),
    },
    { onConflict: 'endpoint' },
  )
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // Initialize preferences if not present
  await supabase
    .from('notification_preferences')
    .upsert({ user_id: user.id }, { onConflict: 'user_id' })

  return NextResponse.json({ ok: true })
}

/**
 * 這台裝置的 endpoint 是否訂閱在「目前登入者」名下。
 * 瀏覽器有訂閱不代表目前登入者收得到（可能是前一個人訂的），畫面上的「已啟用」以這裡為準。
 * 查詢失敗回 500，不回 subscribed:false 冒充結果。
 */
export async function GET(request: NextRequest) {
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 })

  const endpoint = new URL(request.url).searchParams.get('endpoint')
  if (!endpoint) return NextResponse.json({ error: 'missing endpoint' }, { status: 400 })

  const { data, error } = await supabase
    .from('push_subscriptions')
    .select('id')
    .eq('user_id', user.id)
    .eq('endpoint', endpoint)
    .maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ subscribed: data !== null })
}

export async function DELETE(request: NextRequest) {
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 })

  const url = new URL(request.url)
  const endpoint = url.searchParams.get('endpoint')
  if (!endpoint) return NextResponse.json({ error: 'missing endpoint' }, { status: 400 })

  await supabase.from('push_subscriptions').delete().eq('user_id', user.id).eq('endpoint', endpoint)
  return NextResponse.json({ ok: true })
}
