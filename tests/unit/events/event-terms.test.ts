// @vitest-environment node
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import * as T from '@/lib/events/event-terms'
import { FORBIDDEN_TERMS } from '@/lib/booking-terms'

const SQL = readFileSync(
  path.resolve(__dirname, '../../../supabase/migrations/20261202100000_event_signup.sql'),
  'utf-8',
)

/** 取出某個 constraint 的 check 內容（到下一個 constraint 或表的結尾） */
function constraint(name: string): string {
  const start = SQL.indexOf(`constraint ${name} check`)
  expect(start, `migration 找不到 ${name}`).toBeGreaterThan(-1)
  const rest = SQL.slice(start)
  const end = rest.search(/\n\s*(constraint |\);)/)
  return rest.slice(0, end === -1 ? undefined : end).replace(/\s+/g, ' ')
}

describe('數字上限與 migration 的 check 一致', () => {
  it('保留時數', () => {
    expect(T.HOLD_HOURS_OPTIONS).toEqual([2, 6, 12, 24, 48, 72])
    expect(constraint('events_hold_hours_check')).toContain(
      `in (${T.HOLD_HOURS_OPTIONS.join(', ')})`,
    )
    expect(SQL).toMatch(
      new RegExp(`transfer_hold_hours int not null default ${T.HOLD_HOURS_DEFAULT}`),
    )
  })

  it('活動欄位', () => {
    expect(constraint('events_title_check')).toContain(`between 1 and ${T.EVENT_TITLE_MAX}`)
    expect(constraint('events_description_check')).toContain(`<= ${T.EVENT_DESCRIPTION_MAX}`)
    expect(constraint('events_location_check')).toContain(`<= ${T.EVENT_LOCATION_MAX}`)
    expect(constraint('events_capacity_check')).toContain(
      `between ${T.EVENT_CAPACITY_MIN} and ${T.EVENT_CAPACITY_MAX}`,
    )
    expect(constraint('events_max_per_signup_check')).toContain(
      `max_per_signup >= ${T.MAX_PER_SIGNUP_MIN} and max_per_signup <= capacity`,
    )
    expect(constraint('events_fee_check')).toContain(`fee <= ${T.EVENT_FEE_MAX}`)
    expect(constraint('events_no_refund_days_check')).toContain(
      `between 0 and ${T.NO_REFUND_DAYS_MAX}`,
    )
    expect(constraint('events_refund_note_check')).toContain(`<= ${T.REFUND_NOTE_MAX}`)
    expect(constraint('events_cancel_reason_check')).toContain(
      `between 1 and ${T.CANCEL_REASON_MAX}`,
    )
    expect(constraint('event_signups_cancel_reason_check')).toContain(
      `between 1 and ${T.CANCEL_REASON_MAX}`,
    )
  })

  it('預設值', () => {
    expect(SQL).toMatch(new RegExp(`capacity +int not null default ${T.EVENT_CAPACITY_DEFAULT}`))
    expect(SQL).toMatch(
      new RegExp(`max_per_signup +int not null default ${T.MAX_PER_SIGNUP_DEFAULT}`),
    )
    expect(SQL).toMatch(
      new RegExp(`no_refund_days +int not null default ${T.NO_REFUND_DAYS_DEFAULT}`),
    )
  })

  it('題目', () => {
    expect(constraint('event_questions_label_check')).toContain(
      `between 1 and ${T.QUESTION_LABEL_MAX}`,
    )
    expect(constraint('event_questions_help_check')).toContain(`<= ${T.QUESTION_HELP_MAX}`)
    const options = constraint('event_questions_options_count_check')
    expect(options).toContain(
      `kind in ('single', 'multi') and jsonb_array_length(options) between ${T.CHOICE_OPTIONS_MIN} and ${T.CHOICE_OPTIONS_MAX}`,
    )
    expect(options).toContain(
      `kind = 'dropdown' and jsonb_array_length(options) between ${T.DROPDOWN_OPTIONS_MIN} and ${T.DROPDOWN_OPTIONS_MAX}`,
    )
    const scale = constraint('event_questions_scale_check')
    expect(scale).toContain(`in (${T.SCALE_MIN_VALUES.map((n) => `'${n}'`).join(', ')})`)
    const maxValues = Array.from(
      { length: T.SCALE_MAX_MAX - T.SCALE_MAX_MIN + 1 },
      (_, i) => `'${i + T.SCALE_MAX_MIN}'`,
    )
    expect(scale).toContain(`in (${maxValues.join(', ')})`)
    expect(SQL).toContain(`if v_count >= ${T.QUESTION_LIMIT} then`)
    expect(constraint('event_questions_kind_check')).toContain(
      `kind in (${T.QUESTION_KINDS.map((k) => `'${k}'`).join(', ')})`,
    )
  })

  it('回答（event_signup_create 的逐題檢查）', () => {
    expect(SQL).toContain(`char_length(v_text) > ${T.SHORT_TEXT_MAX}`)
    expect(SQL).toContain(`char_length(v_text) > ${T.PARAGRAPH_MAX}`)
    expect(SQL).toContain(
      `char_length(btrim(substr(v_text, 4))) not between 1 and ${T.OTHER_TEXT_MAX}`,
    )
    expect(SQL).toContain(`not between 0 and ${T.NUMBER_ANSWER_MAX}`)
    expect(SQL).toContain(
      `where event_id = p_event_id and status = 'waitlisted') >= ${T.WAITLIST_LIMIT}`,
    )
  })

  it('報名者與收款帳號', () => {
    expect(constraint('event_signups_name_check')).toContain(`between 1 and ${T.SIGNUP_NAME_MAX}`)
    expect(constraint('tenant_payment_bank_name_check')).toContain(
      `between 1 and ${T.BANK_NAME_MAX}`,
    )
    expect(constraint('tenant_payment_account_name_check')).toContain(
      `between 1 and ${T.ACCOUNT_NAME_MAX}`,
    )
    expect(constraint('tenant_payment_bank_code_check')).toContain(`'${T.BANK_CODE_RE.source}'`)
    expect(constraint('tenant_payment_account_number_check')).toContain(
      `'${T.ACCOUNT_NUMBER_RE.source}'`,
    )
    expect(constraint('event_signups_last5_check')).toContain(`'${T.LAST5_RE.source}'`)
  })

  it('狀態代碼與 migration 一致', () => {
    expect(constraint('events_status_check')).toContain(
      `in (${T.EVENT_STATUSES.map((s) => `'${s}'`).join(', ')})`,
    )
    expect(constraint('event_signups_status_check')).toContain(
      `in (${T.SIGNUP_STATUSES.map((s) => `'${s}'`).join(', ')})`,
    )
    expect(constraint('events_payment_method_check')).toContain(
      `in (${T.PAYMENT_METHODS.map((s) => `'${s}'`).join(', ')})`,
    )
    expect(constraint('event_signups_refund_check')).toContain(
      `in (${T.REFUND_STATES.map((s) => `'${s}'`).join(', ')})`,
    )
  })

  it('90 天刪除', () => {
    expect(SQL).toContain(`< now() - interval '${T.PURGE_AFTER_DAYS} days'`)
  })
})

describe('畫面用語', () => {
  it('每個代碼都有文字', () => {
    for (const s of T.EVENT_STATUSES) expect(T.EVENT_STATUS_LABEL[s]).toBeTruthy()
    for (const s of T.SIGNUP_STATUSES) {
      expect(T.SIGNUP_STATUS_LABEL_TENANT[s]).toBeTruthy()
      expect(T.SIGNUP_STATUS_LABEL_PUBLIC[s]).toBeTruthy()
    }
    for (const s of T.REFUND_STATES) {
      expect(T.REFUND_STATE_LABEL_TENANT[s]).toBeTruthy()
      expect(T.REFUND_STATE_LABEL_PUBLIC[s]).toBeTruthy()
    }
    for (const m of T.PAYMENT_METHODS) expect(T.PAYMENT_METHOD_LABEL[m]).toBeTruthy()
    for (const k of T.QUESTION_KINDS) expect(T.QUESTION_KIND_LABEL[k]).toBeTruthy()
  })

  it('規格 §3.1 活動狀態', () => {
    expect(T.EVENT_STATUS_LABEL).toEqual({
      draft: '草稿',
      open: '開放報名',
      closed: '停止報名',
      cancelled: '已取消',
    })
  })

  it('教練端：已報名依付款方式', () => {
    expect(T.signupStatusLabelTenant('registered', 'onsite')).toBe('現場付款・未收')
    expect(T.signupStatusLabelTenant('registered', 'free')).toBe('已報名（免費）')
    expect(T.signupStatusLabelTenant('awaiting_transfer', 'transfer')).toBe('待付款')
    expect(T.signupStatusLabelTenant('transfer_reported', 'transfer')).toBe('待核對')
    expect(T.signupStatusLabelTenant('expired', 'transfer')).toBe('逾期釋出')
    expect(T.signupStatusLabelTenant('waitlisted', 'onsite')).toBe('候補')
    expect(T.signupStatusLabelTenant('paid', 'onsite')).toBe('已收款')
  })

  it('報名者端：已報名依付款方式、候補帶順位', () => {
    expect(T.signupStatusLabelPublic('registered', 'onsite')).toBe('報名成功，當天現場付款')
    expect(T.signupStatusLabelPublic('registered', 'free')).toBe('報名成功')
    expect(T.signupStatusLabelPublic('waitlisted', 'transfer', 3)).toBe('候補中，第 3 順位')
    expect(T.signupStatusLabelPublic('waitlisted', 'transfer')).toBe('候補中')
    expect(T.signupStatusLabelPublic('awaiting_transfer', 'transfer')).toBe('等你轉帳並填末 5 碼')
    expect(T.signupStatusLabelPublic('transfer_reported', 'transfer')).toBe(
      '已收到末 5 碼，等教練核對',
    )
    expect(T.signupStatusLabelPublic('paid', 'transfer')).toBe('已收款，報名完成')
    expect(T.signupStatusLabelPublic('expired', 'transfer')).toBe('名額已釋出')
  })

  it('退款紀錄兩套', () => {
    expect(T.REFUND_STATE_LABEL_TENANT).toEqual({
      pending: '待處理退款',
      refunded: '已退款',
      not_refunded: '不退款',
    })
    expect(T.REFUND_STATE_LABEL_PUBLIC).toEqual({
      pending: '已取消，退費請等教練處理',
      refunded: '已取消，教練已退款',
      not_refunded: '已取消，依說明不退費',
    })
  })

  it('未遞補（規格 §5.5）', () => {
    expect(T.NOT_PROMOTED_LABEL).toBe('未遞補')
  })

  it('活動顯示狀態 → 教練端文字，涵蓋 eventDisplayState 的每一種', () => {
    expect(T.EVENT_DISPLAY_STATE_LABEL_TENANT).toEqual({
      not_found: '草稿',
      cancelled: '已取消',
      ended: '已結束',
      closed: '停止報名',
      signup_closed: '報名已截止',
      full_waitlist: '額滿',
      full: '額滿',
      open: '開放報名',
    })
    for (const text of Object.values(T.EVENT_DISPLAY_STATE_LABEL_TENANT)) {
      for (const word of FORBIDDEN_TERMS) expect(text).not.toContain(word)
    }
  })

  it('報名者看的文字不出現助教、Owner、成員，也不含禁用詞', () => {
    const publicTexts = [
      ...Object.values(T.SIGNUP_STATUS_LABEL_PUBLIC),
      ...Object.values(T.REFUND_STATE_LABEL_PUBLIC),
      ...Object.values(T.PAYMENT_METHOD_LABEL),
    ]
    for (const text of publicTexts) {
      for (const word of ['助教', 'Owner', '成員', '負責人', ...FORBIDDEN_TERMS]) {
        expect(text).not.toContain(word)
      }
    }
  })
})
