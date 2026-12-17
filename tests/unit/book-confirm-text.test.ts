import { describe, expect, it } from 'vitest'
import {
  BOOK_FORM_TEXT,
  PUBLIC_PAGE_DEFAULT_INTRO,
  allExpiredHint,
  buildPurchaseOptions,
  cancelPolicyText,
  slotEventBlockState,
} from '@/app/book/[slotId]/book-text'
import { EVENT_BLOCKED_NOTICE } from '@/app/book/[slotId]/book-confirm-view'
import { BOOKING_RPC_ERROR_MESSAGE } from '@/lib/booking-rpc-errors'
import { RESCHEDULE_BANNER_TITLE } from '@/components/booking/reschedule-banner'
import { FORBIDDEN_TERMS } from '@/lib/booking-terms'

/** 預約確認頁與公開頁的新文字（計畫任務 21、示意圖 M5） */
describe('文字：送出就成立，不再寫「待確認」「等教練確認」', () => {
  it('確認頁、改期、按鈕、公開頁上方說明', () => {
    expect(BOOK_FORM_TEXT.hint).toBe('確認資訊後送出，預約立即成立。')
    expect(BOOK_FORM_TEXT.submit).toBe('確認預約')
    expect(BOOK_FORM_TEXT.footnote).toBe('送出後預約立即成立。')
    expect(BOOK_FORM_TEXT.rescheduleFootnote).toBe('原預約會取消，新預約立即成立。')
    expect(BOOK_FORM_TEXT.rescheduleHint).toBe('送出後原預約會取消，新預約立即成立。')
    expect(PUBLIC_PAGE_DEFAULT_INTRO).toBe(
      '在下方選擇您想預訂的服務、日期與時段。選好時段送出，預約立即成立。',
    )
  })
  it('取消政策：時數取自服務設定', () => {
    const p = cancelPolicyText(12)
    expect(`${p.before} ${p.strong} ${p.after}`).toBe(
      '開始前 12 小時 以上可自己取消或改期，堂數退回；之後要送請假申請，由教練決定。',
    )
  })
  it('全部文字不含舊說法、禁用詞', () => {
    const all = [
      ...Object.values(BOOK_FORM_TEXT),
      PUBLIC_PAGE_DEFAULT_INTRO,
      RESCHEDULE_BANNER_TITLE,
      cancelPolicyText(24).after,
    ].join('\n')
    for (const term of ['待確認', '等教練確認', '預約申請', ...FORBIDDEN_TERMS, '退還'])
      expect(all).not.toContain(term)
  })
})

describe('堂數選單：到期日早於上課時間的不能選（M5）', () => {
  const START = '2026-12-12T11:00:00.000Z'
  const p = (id: string, expires_at: string | null, extra: object = {}) => ({
    id,
    classes_total: 5,
    classes_used: 1,
    expires_at,
    service_packages: { name: `${id} 方案` },
    ...extra,
  })

  it('預設選最快到期、而且到期日不早於上課時間的那一筆', () => {
    const { options, defaultPurchaseId } = buildPurchaseOptions(
      [p('early', '2026-12-10T00:00:00Z'), p('ok', '2027-03-31T00:00:00Z'), p('forever', null)],
      START,
    )
    expect(options.map((o) => [o.id, o.usable])).toEqual([
      ['early', false],
      ['ok', true],
      ['forever', true],
    ])
    expect(defaultPurchaseId).toBe('ok')
  })
  it('到期日剛好等於上課時間可以用；早 1 毫秒不行', () => {
    expect(buildPurchaseOptions([p('a', START)], START).defaultPurchaseId).toBe('a')
    expect(
      buildPurchaseOptions([p('a', '2026-12-12T10:59:59.999Z')], START).defaultPurchaseId,
    ).toBeNull()
  })
  it('每一筆都不能用 → 沒有預設，說明寫出最晚的到期日', () => {
    const { options, defaultPurchaseId } = buildPurchaseOptions(
      [p('a', '2026-12-05T00:00:00Z'), p('b', '2026-12-10T03:00:00Z')],
      START,
    )
    expect(defaultPurchaseId).toBeNull()
    expect(allExpiredHint(options)).toBe('可以改選 12/10 以前的時段，或先購買新的堂數。')
    expect(BOOK_FORM_TEXT.expiresBeforeClass).toBe('到期日早於上課時間，這堂課不能用')
  })
  it('補堂在選單裡寫「補堂 1 堂」', () => {
    const { options } = buildPurchaseOptions(
      [
        p('m', null, {
          origin: 'makeup',
          classes_total: 1,
          classes_used: 0,
          service_packages: null,
        }),
      ],
      START,
    )
    expect(options[0]!.name).toBe('補堂 1 堂')
  })
})

/** 時段被活動擋住（規格 §13.1）：確認頁依 slot_blocked_by_event 的結果決定怎麼處理 */
describe('slotEventBlockState：被活動擋住時不顯示表單', () => {
  it('回 true → 被擋；回 false → 照常往下', () => {
    expect(slotEventBlockState({ data: true, error: null })).toBe('blocked')
    expect(slotEventBlockState({ data: false, error: null })).toBe('not_blocked')
  })
  it('查詢錯誤 → 讀取失敗，不當成沒被擋', () => {
    expect(slotEventBlockState({ data: null, error: { code: '08006' } })).toBe('load_failed')
    expect(slotEventBlockState({ data: null, error: {} })).toBe('load_failed')
  })
  it('資料庫還沒有這支函式（PGRST202）→ 當成沒被擋（那時也還沒有擋預約的檢查）', () => {
    expect(slotEventBlockState({ data: null, error: { code: 'PGRST202' } })).toBe('not_blocked')
  })
  it('回傳不是 true／false → 讀取失敗', () => {
    expect(slotEventBlockState({ data: null, error: null })).toBe('load_failed')
    expect(slotEventBlockState({ data: 'true', error: null })).toBe('load_failed')
    expect(slotEventBlockState({ data: 1, error: null })).toBe('load_failed')
  })
  it('被擋的說明與送出預約被擋時的訊息同一句', () => {
    expect(EVENT_BLOCKED_NOTICE).toEqual({
      kicker: '無法預約',
      title: '這個時間不能預約',
      hint: '這個時間有活動，不能預約',
    })
    expect(EVENT_BLOCKED_NOTICE.hint).toBe(BOOKING_RPC_ERROR_MESSAGE.SLOT_EVENT_BLOCKED)
  })
})
