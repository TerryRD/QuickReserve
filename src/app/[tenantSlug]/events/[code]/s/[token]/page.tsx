// 報名結果頁（示意圖 E6）。網址：/[tenantSlug]/events/[code]/s/[token]
// 網址裡的 token 等同這筆報名的鑰匙：不被搜尋引擎收錄、不經由 Referer 外流、每次請求即時產生。
// 收款帳號只照資料庫 event_signup_get 回傳的 bank 顯示；各版本要顯示什麼見 _lib/result-view.ts。
import type { ReactElement, ReactNode } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { getTenantBySlug } from '@/lib/auth/get-tenant-context'
import { EVENTS_ENABLED } from '@/lib/events/flags'
import { eventErrorCode, safeErrorForLog } from '@/lib/events/event-rpc-errors'
import { signupStatusLabelPublic } from '@/lib/events/event-terms'
import { getPublicEventByCode, getPublicEventStats } from '@/lib/events/queries'
import { formatTaipeiDateTime } from '@/lib/taipei-time'
import CopyButton from '@/components/copy-button'
import {
  CoachContact,
  NoticeBox,
  PublicShell,
  RefundSection,
  SignupCodeTag,
  SuspendedNotice,
} from '../../../_components/page-bits'
import {
  BANK_MISSING_MESSAGE,
  BOOKMARK_HINT,
  EXPIRED_FALLBACK_TEXT,
  EXPIRED_TEXT,
  EVENT_CODE_RE,
  PURGED_MESSAGE,
  READ_FAILED_MESSAGE,
  SIGNUP_NOT_FOUND_MESSAGE,
  TOKEN_RE,
  eventPagePath,
  formatEventRange,
  formatNtd,
  formatTwMobile,
} from '../../../_lib/copy'
import { parseSignupResult, type SignupResult } from '../../../_lib/signup-result'
import {
  expiredSeatState,
  needsExpiredSeatCheck,
  resultView,
  type ExpiredSeatState,
  type ResultView,
} from '../../../_lib/result-view'
import TransferForm from './transfer-form'
import CancelSelfButton from './cancel-self-button'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: '我的報名',
  robots: { index: false, follow: false, nocache: true },
  referrer: 'no-referrer',
}

type Params = { tenantSlug: string; code: string; token: string }

/** 找不到這筆：這場活動的報名資料已刪除 → 已刪除；否則「找不到這筆報名」＋查詢入口 */
async function notFoundOrPurged({
  tenantId,
  tenantSlug,
  code,
  lineId,
}: {
  tenantId: string
  tenantSlug: string
  code: string
  lineId: string | null
}): Promise<ReactElement> {
  let purged = false
  let eventExists = false
  if (EVENT_CODE_RE.test(code)) {
    try {
      const found = await getPublicEventByCode(createSupabaseAdminClient(), tenantId, code)
      eventExists = found !== null
      purged = Boolean(found?.event.signups_purged_at)
    } catch {
      return <Message tenantSlug={tenantSlug} lineId={lineId} text={READ_FAILED_MESSAGE} error />
    }
  }
  if (purged) return <Message tenantSlug={tenantSlug} lineId={lineId} text={PURGED_MESSAGE} />
  return (
    <Message tenantSlug={tenantSlug} lineId={lineId} text={SIGNUP_NOT_FOUND_MESSAGE}>
      {eventExists && (
        <Link
          href={`${eventPagePath(tenantSlug, code)}#lookup`}
          className="font-cjk mt-2 inline-block text-sm font-semibold underline underline-offset-4"
        >
          查詢我的報名
        </Link>
      )}
    </Message>
  )
}

/**
 * 逾期釋出的轉帳報名：先查目前還有沒有名額，額滿或查不到就不顯示收款帳號（見 result-view 的 ExpiredSeatState）。
 * 名額上限從活動資料讀、已佔名額由資料庫 event_seats_taken 算；任何一步失敗都回 unknown（擋住，不請人轉帳）。
 */
async function loadExpiredSeats(tenantId: string, result: SignupResult): Promise<ExpiredSeatState> {
  try {
    const admin = createSupabaseAdminClient()
    const found = await getPublicEventByCode(admin, tenantId, result.event.code)
    if (!found) return 'unknown'
    const { seatsTaken } = await getPublicEventStats(admin, result.event.id)
    return expiredSeatState(found.event.capacity, seatsTaken, result.signup.headcount)
  } catch (error) {
    console.error('[event-signup-result] 讀取名額失敗', safeErrorForLog(error))
    return 'unknown'
  }
}

function Message({
  tenantSlug,
  lineId,
  text,
  error,
  children,
}: {
  tenantSlug: string
  lineId: string | null
  text: string
  error?: boolean
  children?: ReactNode
}) {
  return (
    <PublicShell>
      <NoticeBox tone={error ? 'error' : 'info'} title={text} role={error ? 'alert' : undefined}>
        {children}
      </NoticeBox>
      <CoachContact tenantSlug={tenantSlug} lineId={lineId} />
    </PublicShell>
  )
}

export default async function SignupResultPage({ params }: { params: Promise<Params> }) {
  if (!EVENTS_ENABLED) notFound()
  const { tenantSlug, code, token } = await params
  const tenant = await getTenantBySlug(tenantSlug)
  if (!tenant) notFound()
  if (tenant.status === 'suspended') return <SuspendedNotice />

  const lineId = tenant.contact_line_id
  const notFoundView = () =>
    notFoundOrPurged({ tenantId: tenant.id, tenantSlug: tenant.slug, code, lineId })
  if (!TOKEN_RE.test(token)) return notFoundView()

  let result: SignupResult | null
  try {
    const { data, error } = await createSupabaseAdminClient().rpc('event_signup_get', {
      p_access_token: token,
    })
    if (error) {
      if (eventErrorCode(error) === 'SIGNUP_NOT_FOUND') return notFoundView()
      console.error('[event-signup-result] 讀取失敗', safeErrorForLog(error))
      result = null
    } else {
      result = parseSignupResult(data)
    }
  } catch {
    result = null
  }
  if (!result) {
    return <Message tenantSlug={tenant.slug} lineId={lineId} text={READ_FAILED_MESSAGE} error />
  }
  // 別的教練或別場活動的連結套到這個網址 → 當成找不到
  if (result.event.tenant_id !== tenant.id || result.event.code !== code) return notFoundView()

  const now = new Date()
  const expiredSeats = needsExpiredSeatCheck(result, now)
    ? await loadExpiredSeats(tenant.id, result)
    : undefined
  const view = resultView(result, now, expiredSeats)
  return (
    <PublicShell>
      <ResultBody result={result} view={view} tenantSlug={tenant.slug} token={token} />
      <CoachContact tenantSlug={tenant.slug} lineId={lineId} />
    </PublicShell>
  )
}

function Headline({ result, view }: { result: SignupResult; view: ResultView }) {
  const { signup } = result
  const tag = <SignupCodeTag code={signup.signup_code} />
  switch (view.headline) {
    case 'awaiting_transfer':
      return (
        <NoticeBox tone="ok" role="status">
          {tag}報名已收到，還差一步：轉帳並回來填末 5 碼
        </NoticeBox>
      )
    case 'transfer_reported':
      return (
        <NoticeBox tone="ok" role="status">
          {tag}已收到末 5 碼 {signup.transfer_last5}，等教練核對
        </NoticeBox>
      )
    case 'paid':
      return (
        <NoticeBox tone="ok" role="status">
          {tag}已收款，報名完成 ✓
        </NoticeBox>
      )
    case 'onsite':
    case 'free':
      return (
        <NoticeBox tone="ok" role="status">
          {tag}報名成功 ✓
        </NoticeBox>
      )
    case 'waitlisted':
      return (
        <NoticeBox tone="waitlist" role="status">
          {tag}
          {signupStatusLabelPublic('waitlisted', signup.payment_method, signup.waitlist_position)}
        </NoticeBox>
      )
    case 'waitlist_not_promoted':
      return (
        <NoticeBox tone="info" role="status">
          {tag}未遞補。這次沒有空出名額，謝謝您的耐心。
        </NoticeBox>
      )
    case 'expired':
      return view.expiredSeats ? (
        <NoticeBox
          tone={view.expiredSeats === 'available' ? 'info' : 'warn'}
          role="status"
          title={
            <>
              {tag}
              {EXPIRED_TEXT[view.expiredSeats].title}
            </>
          }
        >
          {EXPIRED_TEXT[view.expiredSeats].body}
        </NoticeBox>
      ) : (
        <NoticeBox tone="info" role="status" title={<>{tag}名額已釋出</>}>
          {EXPIRED_FALLBACK_TEXT}
        </NoticeBox>
      )
    case 'cancelled':
      return (
        <NoticeBox tone="info" role="status" title={<>{tag}已取消</>}>
          {view.coachCancelReason && <p>教練取消了這筆報名。原因：{view.coachCancelReason}</p>}
          {result.signup.refund_state && <p>{view.cancelledLine}</p>}
        </NoticeBox>
      )
  }
}

function ResultBody({
  result,
  view,
  tenantSlug,
  token,
}: {
  result: SignupResult
  view: ResultView
  tenantSlug: string
  token: string
}) {
  const { signup, event, bank } = result
  const code = event.code
  return (
    <div className="space-y-4">
      {view.eventCancelled && (
        <NoticeBox tone="warn" title="這場活動已取消">
          {event.cancel_reason && `原因：${event.cancel_reason}`}
        </NoticeBox>
      )}
      {view.timeChanged && (
        <NoticeBox tone="warn" title="活動時間已更改">
          請以下面的新時間為準。新時間不方便？請聯絡教練。
        </NoticeBox>
      )}

      <Headline result={result} view={view} />

      {view.showHoldDeadline && signup.hold_expires_at && (
        <NoticeBox tone="warn">
          <b>名額替您保留到 {formatTaipeiDateTime(signup.hold_expires_at)}</b>
          。超過時間沒填末 5 碼，名額會讓給別人。
        </NoticeBox>
      )}

      {view.showBank && bank && (
        <section>
          <h2 className="font-cjk mb-2 text-sm font-semibold">① 轉帳到這個帳號</h2>
          <dl className="font-cjk grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 rounded-2xl border border-border bg-card p-4 text-sm">
            <dt className="text-muted-foreground">銀行</dt>
            <dd className="break-words">
              {bank.bank_name}（{bank.bank_code}）
            </dd>
            <span />
            <dt className="text-muted-foreground">帳號</dt>
            <dd className="font-mono break-all text-base font-semibold">{bank.account_number}</dd>
            <CopyButton
              text={bank.account_number}
              ariaLabel="複製帳號"
              copiedMessage="已複製帳號"
            />
            <dt className="text-muted-foreground">戶名</dt>
            <dd className="break-words">{bank.account_name}</dd>
            <span />
            <dt className="text-muted-foreground">金額</dt>
            <dd>
              <b>{formatNtd(signup.amount)}</b>
              <small className="ml-1 text-muted-foreground">（{signup.headcount} 人）</small>
            </dd>
            <CopyButton
              text={String(Math.round(signup.amount))}
              ariaLabel="複製金額"
              copiedMessage="已複製金額"
            />
            <dt className="text-muted-foreground">備註</dt>
            <dd>
              轉帳備註請寫：<b className="font-mono">{signup.signup_code}</b>
            </dd>
            <CopyButton
              text={signup.signup_code}
              ariaLabel="複製報名編號"
              copiedMessage="已複製報名編號"
            />
          </dl>
        </section>
      )}

      {view.showBankMissing && <NoticeBox tone="warn">{BANK_MISSING_MESSAGE}</NoticeBox>}

      {view.last5Mode === 'first' && (
        <section>
          <h2 className="font-cjk mb-2 text-sm font-semibold">
            {view.showBank ? '② ' : ''}轉完之後，填您轉出帳號的末 5 碼
          </h2>
          <TransferForm tenantSlug={tenantSlug} code={code} token={token} mode="first" />
          <p className="font-cjk mt-2 text-xs text-muted-foreground">
            末 5 碼是「您自己」帳號的最後 5 個數字，教練用它來確認是您轉的。
          </p>
        </section>
      )}

      {view.last5Mode === 'edit' && (
        <NoticeBox tone="info">
          <p>名額已經替您留住，不會再被釋出。教練核對後這一頁會顯示「已收款」。</p>
          <div className="mt-2">
            <TransferForm tenantSlug={tenantSlug} code={code} token={token} mode="edit" />
          </div>
        </NoticeBox>
      )}

      {view.showOnsiteAmount && (
        <NoticeBox tone="warn">
          當天請準備 <b>{formatNtd(signup.amount)}</b>（{signup.headcount} 人），現場付給教練。
        </NoticeBox>
      )}

      {view.headline === 'waitlisted' && (
        <NoticeBox tone="info">
          有空位時教練會打電話給您（{formatTwMobile(signup.phone)}）。現在不用付款。
          <br />
          接到電話後，請再打開這一頁，會看到付款方式。
        </NoticeBox>
      )}

      {view.showContactToCancel && (
        <NoticeBox tone="info">
          {view.status === 'transfer_reported'
            ? '要取消請聯絡教練（已經填了末 5 碼，這裡不能自己取消）。'
            : '要取消請聯絡教練。'}
        </NoticeBox>
      )}

      <section className="rounded-2xl border border-border bg-card p-4">
        <h2 className="font-cjk text-base font-bold">{event.title}</h2>
        <dl className="font-cjk mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">時間</dt>
          <dd>
            {view.timeChanged ? (
              <b>{formatEventRange(event.start_at, event.end_at)}</b>
            ) : (
              formatEventRange(event.start_at, event.end_at)
            )}
          </dd>
          {event.location && (
            <>
              <dt className="text-muted-foreground">地點</dt>
              <dd className="break-words">{event.location}</dd>
            </>
          )}
          <dt className="text-muted-foreground">報名</dt>
          <dd className="break-words">
            {signup.name}・{formatTwMobile(signup.phone)}・{signup.headcount} 人
          </dd>
        </dl>
      </section>

      {!view.eventCancelled && view.status !== 'cancelled' && (
        <RefundSection
          paymentMethod={event.payment_method}
          startAt={event.start_at}
          noRefundDays={event.no_refund_days}
          refundNote={event.refund_note}
          collapsible
        />
      )}

      <div className="font-cjk flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted px-4 py-3 text-sm">
        <span className="min-w-0 flex-1">{BOOKMARK_HINT}</span>
        <CopyButton label="複製這一頁的連結" copiedMessage="已複製連結" />
      </div>

      {view.showCancelButton && (
        <div className="font-cjk text-sm text-muted-foreground">
          {view.status === 'waitlisted' ? '不想等了？' : '不能參加了？'}
          <CancelSelfButton
            tenantSlug={tenantSlug}
            code={code}
            token={token}
            waitlisted={view.status === 'waitlisted'}
            awaitingTransfer={view.status === 'awaiting_transfer'}
          />
        </div>
      )}
    </div>
  )
}
