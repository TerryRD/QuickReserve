// @vitest-environment node
// 活動報名：報名者這一端（網站伺服器以後端身分呼叫的函式）
//   event_signup_create、event_seats_taken、event_signup_get、event_signup_find、
//   event_signup_report_transfer、event_signup_cancel_self
// 規格：docs/superpowers/specs/2026-11-30-event-signup-design.md §5、§6、§20 第 1～11、13、16～19 條
//
// 前置條件：
//   - 需要 migration 20261202100000_event_signup.sql 已執行（含第 13 段「查詢我的報名」次數限制）。
//   - 會寫入資料庫：與其他整合測試、e2e 不可同時跑（共用同一個資料庫）。
//   - 不會被 `npm test` 執行，只用 `npm run test:integration` 跑。
//   - 不呼叫 event_daily_cleanup：它會處理資料庫裡全部的活動，不只本檔建立的（已在本機 PGlite 驗證）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Database } from '@/lib/supabase/types'
import { admin, setupBfv2, teardownBfv2, type Bfv2Ctx } from './helpers/bfv2-fixture'
import {
  expireHold,
  isAboutHoursFromNow,
  makeEvent,
  makeTransferEvent,
  markExpired,
  nextPhone,
  patchSignup,
  purgeEventData,
  seatsTaken,
  setPaymentAccount,
  signup,
  signupRow,
} from './helpers/event-signup-fixture'

let ctx: Bfv2Ctx

type GetResult = {
  signup: Record<string, unknown> & {
    status: string
    signup_code: string
    waitlist_position: number | null
  }
  event: Record<string, unknown>
  questions: Array<{ id: string; is_active: boolean }>
  bank: { bank_code: string } | null
  bank_missing: boolean
}

async function get(token: string): Promise<GetResult> {
  const { data, error } = await admin.rpc('event_signup_get', { p_access_token: token })
  if (error) throw new Error(error.message)
  return data as unknown as GetResult
}
async function find(eventId: string, phone: string, name: string, source: string | null = null) {
  return admin.rpc('event_signup_find', {
    p_event_id: eventId,
    p_phone: phone,
    p_name: name,
    p_source_hash: source as string,
  })
}
async function report(token: string, last5: string) {
  return admin.rpc('event_signup_report_transfer', { p_access_token: token, p_last5: last5 })
}
async function cancelSelf(token: string) {
  return admin.rpc('event_signup_cancel_self', { p_access_token: token })
}

describe('活動報名：報名者這一端', () => {
  beforeAll(async () => {
    ctx = await setupBfv2('evpub', [])
    await setPaymentAccount(ctx.tenantId)
  }, 120_000)

  afterAll(async () => {
    await purgeEventData(ctx)
    await teardownBfv2(ctx)
  }, 120_000)

  describe('送出報名（§6）', () => {
    it('活動狀態：草稿 → EVENT_NOT_FOUND；停止報名 → EVENT_NOT_OPEN；過了截止 → SIGNUP_CLOSED', async () => {
      const draft = await makeEvent(ctx, { status: 'draft' })
      await expect(signup(draft.id)).rejects.toThrow('EVENT_NOT_FOUND')
      const closed = await makeEvent(ctx, { status: 'closed' })
      await expect(signup(closed.id)).rejects.toThrow('EVENT_NOT_OPEN')
      const past = await makeEvent(ctx, { startInHours: 5 })
      await admin
        .from('events')
        .update({ signup_close_at: new Date(Date.now() - 60_000).toISOString() })
        .eq('id', past.id)
      await expect(signup(past.id)).rejects.toThrow('SIGNUP_CLOSED')
    })

    it('名額上限 10、已佔 9：1 人成功、再 2 人沒帶同意 → 問要不要候補', async () => {
      const e = await makeEvent(ctx, { capacity: 10, max_per_signup: 9 })
      await signup(e.id, { headcount: 9 })
      await signup(e.id, { headcount: 1 })
      expect(await seatsTaken(e.id)).toBe(10)
      await expect(signup(e.id, { headcount: 1 })).rejects.toThrow('EVENT_FULL_CAN_WAITLIST')
    })

    it('人數：每筆最多 3 → 3 人成功、4 人與 0 人被擋；金額＝每人費用 × 人數', async () => {
      const e = await makeEvent(ctx, {
        capacity: 10,
        max_per_signup: 3,
        fee: 200,
        payment_method: 'onsite',
      })
      const t = await signup(e.id, { headcount: 3 })
      expect(Number((await signupRow(t)).amount)).toBe(600)
      await expect(signup(e.id, { headcount: 4 })).rejects.toThrow('HEADCOUNT_INVALID')
      await expect(signup(e.id, { headcount: 0 })).rejects.toThrow('HEADCOUNT_INVALID')
    })

    it('姓名、電話格式', async () => {
      const e = await makeEvent(ctx)
      await expect(signup(e.id, { name: '   ' })).rejects.toThrow('NAME_INVALID')
      await expect(signup(e.id, { name: '字'.repeat(31) })).rejects.toThrow('NAME_INVALID')
      await expect(signup(e.id, { phone: '0812345678' })).rejects.toThrow('PHONE_INVALID')
      await expect(signup(e.id, { phone: '091234567' })).rejects.toThrow('PHONE_INVALID')
    })

    it('同一支電話：有效報名（含候補）存在時被擋；取消或逾期後可再報；空白與連字號視為同一支', async () => {
      const e = await makeTransferEvent(ctx, { capacity: 1, max_per_signup: 1 })
      const phone = nextPhone()
      const dashed = `${phone.slice(0, 4)}-${phone.slice(4, 7)} ${phone.slice(7)}`
      const t1 = await signup(e.id, { phone })
      await expect(signup(e.id, { phone: dashed, waitlist: true })).rejects.toThrow(
        'PHONE_ALREADY_SIGNED',
      )
      await markExpired(t1)
      const t2 = await signup(e.id, { phone: dashed })
      expect((await signupRow(t2)).phone).toBe(phone)
      const { error } = await cancelSelf(t2)
      expect(error).toBeNull()
      await signup(e.id, { phone })
    })

    it('保留期限：一般＝現在＋保留時數；活動快開始＝開始時間；剛好到期不佔名額', async () => {
      const e = await makeTransferEvent(ctx, { transfer_hold_hours: 6 })
      const t = await signup(e.id, { headcount: 2 })
      const r = await signupRow(t)
      expect(r.status).toBe('awaiting_transfer')
      expect(isAboutHoursFromNow(r.hold_expires_at, 6)).toBe(true)
      expect(await seatsTaken(e.id)).toBe(2)
      await expireHold(t)
      expect(await seatsTaken(e.id)).toBe(0)

      const near = await makeTransferEvent(ctx, { startInHours: 2, transfer_hold_hours: 24 })
      const tn = await signup(near.id)
      expect(new Date((await signupRow(tn)).hold_expires_at!).getTime()).toBe(
        new Date(near.start_at).getTime(),
      )
    })

    it('六個可選保留時數各自正確', async () => {
      for (const h of [2, 6, 12, 24, 48, 72]) {
        const e = await makeTransferEvent(ctx, { transfer_hold_hours: h, startInHours: 200 })
        const t = await signup(e.id)
        expect(isAboutHoursFromNow((await signupRow(t)).hold_expires_at, h)).toBe(true)
      }
    })

    it('送出報名時順手把這場過期的待付款改成逾期釋出', async () => {
      const e = await makeTransferEvent(ctx)
      const t = await signup(e.id)
      await expireHold(t)
      await signup(e.id)
      expect((await signupRow(t)).status).toBe('expired')
    })

    it('候補：額滿＋有開 → 帶同意才成為候補；沒開 → EVENT_FULL；已有人候補時還有空位也排候補', async () => {
      const e = await makeEvent(ctx, { capacity: 2, max_per_signup: 2 })
      await signup(e.id, { headcount: 2 })
      await expect(signup(e.id)).rejects.toThrow('EVENT_FULL_CAN_WAITLIST')
      const w = await signup(e.id, { waitlist: true })
      expect((await signupRow(w)).status).toBe('waitlisted')

      const e2 = await makeEvent(ctx, { capacity: 3, max_per_signup: 2 })
      await signup(e2.id, { headcount: 2 })
      await signup(e2.id, { headcount: 2, waitlist: true }) // 剩 1、要 2 → 候補
      await expect(signup(e2.id, { headcount: 1 })).rejects.toThrow('EVENT_FULL_CAN_WAITLIST')

      const off = await makeEvent(ctx, { capacity: 1, max_per_signup: 1, waitlist_enabled: false })
      await signup(off.id)
      await expect(signup(off.id, { waitlist: true })).rejects.toThrow('EVENT_FULL')
    })

    it('候補第 50 筆成功、第 51 筆被擋', async () => {
      const e = await makeEvent(ctx, { capacity: 1, max_per_signup: 1 })
      await signup(e.id)
      for (let i = 0; i < 50; i++) await signup(e.id, { waitlist: true })
      await expect(signup(e.id, { waitlist: true })).rejects.toThrow('EVENT_FULL')
    }, 120_000)

    it('報名編號：同一場依序遞增、取消的號碼不重用；兩場活動的英文字不同', async () => {
      const e1 = await makeEvent(ctx)
      const e2 = await makeEvent(ctx)
      expect(e1.signup_prefix).not.toBe(e2.signup_prefix)
      const a = await signup(e1.id)
      const b = await signup(e1.id)
      await cancelSelf(b)
      const c = await signup(e1.id)
      expect([
        (await signupRow(a)).signup_no,
        (await signupRow(b)).signup_no,
        (await signupRow(c)).signup_no,
      ]).toEqual([1, 2, 3])
      expect((await get(c)).signup.signup_code).toBe(`${e1.signup_prefix}03`)
    })

    it('來源頻率：同一來源第 5 筆成功、第 6 筆 TOO_MANY_ATTEMPTS', async () => {
      const e = await makeEvent(ctx)
      const src = `src-${ctx.ts}`
      for (let i = 0; i < 5; i++) await signup(e.id, { sourceHash: src })
      await expect(signup(e.id, { sourceHash: src })).rejects.toThrow('TOO_MANY_ATTEMPTS')
      await signup(e.id, { sourceHash: `${src}-other` })
    })

    it('題目九種題型的合法與不合法回答；停用的題目不檢查', async () => {
      const e = await makeEvent(ctx)
      const q = async (row: Partial<Database['public']['Tables']['event_questions']['Insert']>) => {
        const { data, error } = await admin
          .from('event_questions')
          .insert({
            event_id: e.id,
            tenant_id: ctx.tenantId,
            label: '題',
            kind: 'short_text',
            ...row,
          })
          .select('id')
          .single()
        if (error) throw new Error(error.message)
        return data.id
      }
      const ids = {
        short: await q({ kind: 'short_text', is_required: true }),
        para: await q({ kind: 'paragraph' }),
        single: await q({ kind: 'single', options: ['葷', '素'], allow_other: true }),
        multi: await q({ kind: 'multi', options: ['球拍', '球'], allow_other: true }),
        drop: await q({ kind: 'dropdown', options: ['北', '中', '南'] }),
        scale: await q({ kind: 'scale', settings: { min: 1, max: 5 } }),
        date: await q({ kind: 'date' }),
        time: await q({ kind: 'time' }),
        num: await q({ kind: 'number' }),
        off: await q({ kind: 'short_text', is_required: true, is_active: false }),
      }
      const base = { [ids.short]: '可以' }
      const bad: Array<[string, Record<string, unknown>]> = [
        ['必填沒答', {}],
        ['簡答 101 字', { [ids.short]: '字'.repeat(101) }],
        ['段落 1001 字', { ...base, [ids.para]: '字'.repeat(1001) }],
        ['單選不是選項', { ...base, [ids.single]: '魚' }],
        ['其他沒填文字', { ...base, [ids.single]: '其他：' }],
        ['多選兩個其他', { ...base, [ids.multi]: ['其他：甲', '其他：乙'] }],
        ['下拉不能其他', { ...base, [ids.drop]: '其他：東' }],
        ['刻度超出', { ...base, [ids.scale]: 6 }],
        ['不存在的日期', { ...base, [ids.date]: '2026-02-30' }],
        ['時間格式', { ...base, [ids.time]: '24:00' }],
        ['數字 -1', { ...base, [ids.num]: -1 }],
        ['數字 100000', { ...base, [ids.num]: 100000 }],
      ]
      for (const [label, answers] of bad) {
        await expect(signup(e.id, { answers: answers as never }), label).rejects.toThrow(
          /ANSWER_(REQUIRED|INVALID)/,
        )
      }
      await signup(e.id, {
        answers: {
          ...base,
          [ids.para]: '字'.repeat(1000),
          [ids.single]: '其他：不吃牛',
          [ids.multi]: ['球拍', '其他：毛巾'],
          [ids.drop]: '南',
          [ids.scale]: 5,
          [ids.date]: '2026-02-28',
          [ids.time]: '23:59',
          [ids.num]: 99999,
        },
      })
    })
  })

  describe('結果頁 event_signup_get', () => {
    it('轉帳的正式報名：帶收款帳號、編號、題目（含停用）；不含 access_token、source_hash', async () => {
      const e = await makeTransferEvent(ctx)
      await admin.from('event_questions').insert([
        {
          event_id: e.id,
          tenant_id: ctx.tenantId,
          label: 'A',
          kind: 'short_text',
          display_order: 1,
        },
        {
          event_id: e.id,
          tenant_id: ctx.tenantId,
          label: 'B',
          kind: 'short_text',
          display_order: 2,
          is_active: false,
        },
      ])
      const t = await signup(e.id, { headcount: 2, sourceHash: 'h' })
      const g = await get(t)
      expect(g.signup.status).toBe('awaiting_transfer')
      expect(g.signup.signup_code).toBe(`${e.signup_prefix}01`)
      expect(g.bank?.bank_code).toBe('004')
      expect(g.bank_missing).toBe(false)
      expect(g.questions.map((x) => x.is_active)).toEqual([true, false])
      expect(JSON.stringify(g)).not.toContain('access_token')
      expect(JSON.stringify(g)).not.toContain('source_hash')
    })

    it('候補：順位照送出順序、拿不到收款帳號', async () => {
      const e = await makeTransferEvent(ctx, { capacity: 1, max_per_signup: 1 })
      await signup(e.id)
      const w1 = await signup(e.id, { waitlist: true })
      const w2 = await signup(e.id, { waitlist: true })
      const g1 = await get(w1)
      const g2 = await get(w2)
      expect([g1.signup.waitlist_position, g2.signup.waitlist_position]).toEqual([1, 2])
      expect(g1.bank).toBeNull()
      await cancelSelf(w1)
      expect((await get(w2)).signup.waitlist_position).toBe(1)
    })

    it('現場付款、已取消拿不到收款帳號；轉帳但沒設定收款帳號 → bank_missing', async () => {
      const on = await makeEvent(ctx, { fee: 100, payment_method: 'onsite' })
      expect((await get(await signup(on.id))).bank).toBeNull()
      const e = await makeTransferEvent(ctx)
      const t = await signup(e.id)
      await cancelSelf(t)
      const gc = await get(t)
      expect([gc.bank, gc.bank_missing]).toEqual([null, false])

      await admin.from('tenant_payment_settings').delete().eq('tenant_id', ctx.tenantId)
      try {
        const g = await get(await signup(e.id))
        expect([g.bank, g.bank_missing]).toEqual([null, true])
      } finally {
        await setPaymentAccount(ctx.tenantId)
      }
    })

    it('打開連結時把這一筆過期的待付款改成逾期釋出', async () => {
      const e = await makeTransferEvent(ctx)
      const t = await signup(e.id)
      await expireHold(t)
      expect((await get(t)).signup.status).toBe('expired')
      expect((await signupRow(t)).status).toBe('expired')
    })

    it('連結錯一個字元 → SIGNUP_NOT_FOUND', async () => {
      const e = await makeEvent(ctx)
      const t = await signup(e.id)
      const wrong = t.slice(0, -1) + (t.endsWith('0') ? '1' : '0')
      await expect(get(wrong)).rejects.toThrow('SIGNUP_NOT_FOUND')
    })
  })

  describe('查詢我的報名 event_signup_find', () => {
    it('手機與姓名都相符才找到；任一不符、別場活動、活動不存在都回 null', async () => {
      const e = await makeEvent(ctx)
      const other = await makeEvent(ctx)
      const phone = nextPhone()
      const t = await signup(e.id, { phone, name: '  林小華 ' })
      expect((await find(e.id, `${phone.slice(0, 4)} ${phone.slice(4)}`, '林小華')).data).toBe(t)
      expect((await find(e.id, phone, '林小花')).data).toBeNull()
      expect((await find(e.id, nextPhone(), '林小華')).data).toBeNull()
      expect((await find(other.id, phone, '林小華')).data).toBeNull()
      expect((await find('00000000-0000-0000-0000-000000000000', phone, '林小華')).data).toBeNull()
    })

    it('有多筆時回有效的那一筆；都取消了回最新的', async () => {
      const e = await makeEvent(ctx)
      const phone = nextPhone()
      const a = await signup(e.id, { phone, name: '甲' })
      await cancelSelf(a)
      const b = await signup(e.id, { phone, name: '甲' })
      await cancelSelf(b)
      expect((await find(e.id, phone, '甲')).data).toBe(b)
      const c = await signup(e.id, { phone, name: '甲' })
      expect((await find(e.id, phone, '甲')).data).toBe(c)
    })

    it('次數限制：同一來源第 5 次以內可查（查不到也計數）、第 6 次 TOO_MANY_ATTEMPTS、不同來源不互相影響', async () => {
      const e = await makeEvent(ctx)
      const phone = nextPhone()
      const t = await signup(e.id, { phone, name: '乙' })
      const src = `lookup-${ctx.ts}`
      for (let i = 0; i < 4; i++) expect((await find(e.id, phone, '乙', src)).data).toBe(t)
      expect((await find(e.id, nextPhone(), '查不到', src)).data).toBeNull()
      const { error } = await find(e.id, phone, '乙', src)
      expect(error?.message).toContain('TOO_MANY_ATTEMPTS')
      expect((await find(e.id, phone, '乙', `${src}-b`)).data).toBe(t)
      const { count } = await admin
        .from('event_lookup_attempts')
        .select('*', { count: 'exact', head: true })
        .eq('event_id', e.id)
        .eq('source_hash', src)
      expect(count).toBe(5)
    })
  })

  describe('填末 5 碼 event_signup_report_transfer', () => {
    it('格式：4 碼、6 碼、含字母、全形數字 → LAST5_INVALID', async () => {
      const e = await makeTransferEvent(ctx)
      const t = await signup(e.id)
      for (const bad of ['1234', '123456', '12a45', '１２３４５']) {
        expect((await report(t, bad)).error?.message, bad).toContain('LAST5_INVALID')
      }
      expect((await report('nope', '12345')).error?.message).toContain('SIGNUP_NOT_FOUND')
    })

    it('期限內填 → 待核對、第一次填；再填 → 修改', async () => {
      const e = await makeTransferEvent(ctx)
      const t = await signup(e.id)
      const r1 = await report(t, '11111')
      expect(r1.data).toMatchObject({
        status: 'transfer_reported',
        first_report: true,
        event_id: e.id,
      })
      const r2 = await report(t, '22222')
      expect(r2.data).toMatchObject({ first_report: false })
      expect((await signupRow(t)).transfer_last5).toBe('22222')
    })

    it('候補、現場付款、已取消 → NOT_ALLOWED；已收款 → ALREADY_PAID', async () => {
      const e = await makeTransferEvent(ctx, { capacity: 1, max_per_signup: 1 })
      await signup(e.id)
      const w = await signup(e.id, { waitlist: true })
      expect((await report(w, '12345')).error?.message).toContain('NOT_ALLOWED')
      const on = await makeEvent(ctx, { fee: 100, payment_method: 'onsite' })
      expect((await report(await signup(on.id), '12345')).error?.message).toContain('NOT_ALLOWED')
      const e2 = await makeTransferEvent(ctx)
      const c = await signup(e2.id)
      await cancelSelf(c)
      expect((await report(c, '12345')).error?.message).toContain('NOT_ALLOWED')
      const p = await signup(e2.id)
      await patchSignup(p, {
        status: 'paid',
        paid_at: new Date().toISOString(),
        status_before_paid: 'awaiting_transfer',
      })
      expect((await report(p, '12345')).error?.message).toContain('ALREADY_PAID')
    })

    it('過期補填：有名額 → 待核對；名額不夠 → HOLD_EXPIRED_FULL、狀態不變', async () => {
      const e = await makeTransferEvent(ctx, { capacity: 2, max_per_signup: 2 })
      const a = await signup(e.id, { headcount: 2 })
      await markExpired(a)
      expect((await report(a, '33333')).data).toMatchObject({ status: 'transfer_reported' })
      expect(await seatsTaken(e.id)).toBe(2)

      const e2 = await makeTransferEvent(ctx, { capacity: 2, max_per_signup: 2 })
      const b = await signup(e2.id, { headcount: 2 })
      await expireHold(b)
      await signup(e2.id, { headcount: 2 }) // 期限過了的 b 不佔名額 → 這一筆進來
      expect((await report(b, '44444')).error?.message).toContain('HOLD_EXPIRED_FULL')
      const rb = await signupRow(b)
      expect([rb.status, rb.transfer_last5]).toEqual(['awaiting_transfer', null])
    })

    it('逾期釋出後同一支電話又報了一筆 → 補填 PHONE_ALREADY_SIGNED', async () => {
      const e = await makeTransferEvent(ctx)
      const phone = nextPhone()
      const a = await signup(e.id, { phone })
      await markExpired(a)
      await signup(e.id, { phone })
      expect((await report(a, '12345')).error?.message).toContain('PHONE_ALREADY_SIGNED')
    })
  })

  describe('自己取消 event_signup_cancel_self', () => {
    it('待付款、現場未收、免費、候補可以；待核對、已收款 → CANCEL_NEEDS_COACH；重複按不出錯', async () => {
      const e = await makeTransferEvent(ctx, { capacity: 4, max_per_signup: 4 })
      const a = await signup(e.id, { headcount: 2 })
      const b = await signup(e.id, { headcount: 2 })
      const w = await signup(e.id, { waitlist: true })
      const ra = await cancelSelf(a)
      expect(ra.data).toMatchObject({ status: 'cancelled', freed_seats: 2, waitlist_count: 1 })
      const rowA = await signupRow(a)
      expect([rowA.cancelled_by, rowA.refund_state]).toEqual(['self', null])
      expect((await cancelSelf(w)).data).toMatchObject({ freed_seats: 0, waitlist_count: 0 })
      expect((await cancelSelf(a)).data).toMatchObject({ status: 'cancelled', freed_seats: 0 })
      await report(b, '12345')
      expect((await cancelSelf(b)).error?.message).toContain('CANCEL_NEEDS_COACH')
      await patchSignup(b, {
        status: 'paid',
        paid_at: new Date().toISOString(),
        status_before_paid: 'transfer_reported',
      })
      expect((await cancelSelf(b)).error?.message).toContain('CANCEL_NEEDS_COACH')

      const on = await makeEvent(ctx, { fee: 100, payment_method: 'onsite' })
      expect((await cancelSelf(await signup(on.id, { headcount: 3 }))).data).toMatchObject({
        freed_seats: 3,
      })
      const free = await makeEvent(ctx)
      expect((await cancelSelf(await signup(free.id))).data).toMatchObject({ freed_seats: 1 })
      expect((await cancelSelf('nope')).error?.message).toContain('SIGNUP_NOT_FOUND')
    })

    it('期限已過的待付款、逾期釋出取消 → freed_seats 0', async () => {
      const e = await makeTransferEvent(ctx)
      const a = await signup(e.id)
      await expireHold(a)
      expect((await cancelSelf(a)).data).toMatchObject({ freed_seats: 0 })
      const b = await signup(e.id)
      await markExpired(b)
      expect((await cancelSelf(b)).data).toMatchObject({ freed_seats: 0 })
    })
  })
})
