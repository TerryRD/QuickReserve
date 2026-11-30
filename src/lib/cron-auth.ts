import { NextResponse } from 'next/server'

/** 通過回 null；否則回 401 回應，呼叫端要直接 return 它。 */
export function rejectUnauthorizedCron(request: Request): NextResponse | null {
  const secret = process.env.CRON_SECRET
  // 沒設密鑰時一律拒絕：否則比對字串會變成「Bearer undefined」，任何人帶這個標頭就能觸發排程。
  if (!secret || secret.trim() === '') {
    return new NextResponse('Unauthorized', { status: 401 })
  }
  if (request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new NextResponse('Unauthorized', { status: 401 })
  }
  return null
}
