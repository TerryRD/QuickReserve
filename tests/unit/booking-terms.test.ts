import { describe, expect, it } from 'vitest'
import {
  BOOKING_STATUS_LABEL,
  CANCEL_CATEGORY_LABEL,
  CLASS_DISPOSITION_LABEL,
  FORBIDDEN_TERMS,
  LEAVE_REQUEST_STATUS_LABEL,
  PURCHASE_APPROVAL_LABEL,
  actorRoleLabel,
  classDispositionText,
  describeActivity,
  formationText,
  type ActorRole,
  type Viewer,
} from '@/lib/booking-terms'

const TABLES = {
  BOOKING_STATUS_LABEL,
  CANCEL_CATEGORY_LABEL,
  CLASS_DISPOSITION_LABEL,
  PURCHASE_APPROVAL_LABEL,
  LEAVE_REQUEST_STATUS_LABEL,
} as const

const VIEWERS: Viewer[] = ['customer', 'tenant']
const ROLES: ActorRole[] = ['customer', 'owner', 'staff', 'system']

const EVENTS: { event: string; detail: Record<string, unknown> | null }[] = [
  { event: 'booking.created', detail: { slot_id: 's1' } },
  { event: 'booking.confirmed', detail: {} },
  { event: 'booking.confirmed', detail: { auto: true, trigger: 'min_attendance' } },
  { event: 'booking.cancelled', detail: { category: 'customer', disposition: 'forfeited' } },
  { event: 'booking.rescheduled_out', detail: { category: 'rescheduled' } },
  { event: 'booking.rescheduled_in', detail: {} },
  { event: 'booking.checked_in', detail: { source: 'customer_checkin' } },
  { event: 'booking.no_show', detail: { source: 'system' } },
  { event: 'slot.closed', detail: { cancelled_bookings: 2 } },
]

// 預約流程 v2 第 2 階段新增的事件與 detail（20261203100200、20261203100300、資料轉換）
const P2_EVENTS: { event: string; detail: Record<string, unknown> | null }[] = [
  { event: 'booking.created', detail: { slot_id: 's1', status: 'confirmed' } },
  { event: 'booking.confirmed', detail: { auto: true, trigger: 'p2_conversion' } },
  {
    event: 'booking.cancelled',
    detail: { category: 'customer', disposition: 'refunded', refund_result: 'returned' },
  },
  {
    event: 'booking.cancelled',
    detail: { category: 'coach_cancelled', disposition: 'refunded', refund_result: 'makeup' },
  },
  {
    event: 'booking.cancelled',
    detail: { category: 'under_min', disposition: 'refunded', refund_result: 'none' },
  },
  {
    event: 'booking.cancelled',
    detail: {
      category: 'coach_cancelled',
      disposition: 'refunded',
      refund_result: 'returned',
      via: 'slot_closed',
    },
  },
  {
    event: 'booking.cancelled',
    detail: { category: 'late_cancel', disposition: 'forfeited', class_returned: false },
  },
  {
    event: 'booking.cancelled',
    detail: { category: 'leave', leave_source: 'request', disposition: 'refunded' },
  },
  { event: 'slot.formed', detail: { active_count: 2, min_attendance: 2 } },
  { event: 'slot.formed', detail: { trigger: 'p2_conversion' } },
  { event: 'slot.closed', detail: { cancelled_bookings: 2, cause: 'under_min' } },
  { event: 'slot.closed', detail: { cancelled_bookings: 0, cause: 'coach' } },
  {
    event: 'purchase.makeup_issued',
    detail: { source_purchase_id: 'p1', source_booking_id: 'b1', expires_at: '2027-01-01' },
  },
  { event: 'leave_request.submitted', detail: { past_deadline: true, group_locked: false } },
  { event: 'leave_request.withdrawn', detail: {} },
  { event: 'leave_request.approved_reschedule', detail: { new_booking_id: 'b2' } },
  { event: 'leave_request.approved_refund', detail: { new_booking_id: null } },
  { event: 'leave_request.rejected', detail: {} },
  { event: 'leave_request.auto_rejected', detail: {} },
  { event: 'leave_request.voided', detail: { cause: 'booking_cancelled' } },
  { event: 'leave_request.voided', detail: { cause: 'booking_rescheduled' } },
  { event: 'leave_request.voided', detail: { cause: 'checked_in' } },
  { event: 'leave_request.voided', detail: {} },
  { event: 'leave_request.reminded', detail: {} },
]

function allOutputs(): string[] {
  const out: string[] = []
  for (const table of Object.values(TABLES)) out.push(...Object.values(table))
  for (const viewer of VIEWERS) {
    for (const role of ROLES) {
      out.push(actorRoleLabel(role, viewer))
      for (const e of [...EVENTS, ...P2_EVENTS])
        out.push(describeActivity({ ...e, actor_role: role }, viewer))
    }
  }
  out.push(formationText(3, 5, null), formationText(5, 5, '2026-12-01T00:00:00Z'))
  return out
}

describe('booking-terms 對照表', () => {
  it.each(Object.entries(TABLES))('%s 每個鍵都有非空字串', (_name, table) => {
    for (const value of Object.values(table)) {
      expect(typeof value).toBe('string')
      expect(value.trim().length).toBeGreaterThan(0)
    }
  })

  it('所有用語與歷程描述都不含禁用詞', () => {
    for (const text of allOutputs()) {
      for (const term of FORBIDDEN_TERMS) expect(text).not.toContain(term)
    }
  })

  it('預約狀態與購買審核狀態的關鍵用語', () => {
    expect(BOOKING_STATUS_LABEL.completed).toBe('已出席')
    expect(BOOKING_STATUS_LABEL.no_show).toBe('未出席')
    expect(PURCHASE_APPROVAL_LABEL.confirmed).toBe('已核准')
  })

  it('禁用詞清單', () => {
    expect(FORBIDDEN_TERMS).toEqual(['套裝', '課卡', '套票', '已完成', '未到場'])
  })
})

describe('actorRoleLabel', () => {
  it('學員端把 Owner 與助教都顯示為教練', () => {
    expect(actorRoleLabel('staff', 'customer')).toBe('教練')
    expect(actorRoleLabel('owner', 'customer')).toBe('教練')
  })
  it('教練端分別顯示 Owner 與助教', () => {
    expect(actorRoleLabel('staff', 'tenant')).toBe('助教')
    expect(actorRoleLabel('owner', 'tenant')).toBe('Owner')
  })
  it('學員與系統兩端相同', () => {
    for (const viewer of VIEWERS) {
      expect(actorRoleLabel('customer', viewer)).toBe('學員')
      expect(actorRoleLabel('system', viewer)).toBe('系統')
    }
  })
})

describe('describeActivity', () => {
  it('未知事件回傳「其他紀錄」', () => {
    expect(describeActivity({ event: 'x.y', actor_role: 'system', detail: null }, 'customer')).toBe(
      '其他紀錄',
    )
  })

  it('取消事件顯示取消類別與堂數處理', () => {
    expect(
      describeActivity(
        {
          event: 'booking.cancelled',
          actor_role: 'owner',
          detail: { category: 'coach_cancelled', disposition: 'refunded' },
        },
        'customer',
      ),
    ).toBe('教練取消・退回')
  })

  it('取消事件缺少類別或堂數處理時不露出代碼', () => {
    expect(
      describeActivity(
        { event: 'booking.cancelled', actor_role: 'system', detail: { category: 'bogus' } },
        'tenant',
      ),
    ).toBe('取消預約')
  })

  it('依身分與檢視端組出描述', () => {
    expect(
      describeActivity({ event: 'booking.created', actor_role: 'staff', detail: {} }, 'customer'),
    ).toBe('教練建立預約')
    expect(
      describeActivity({ event: 'booking.confirmed', actor_role: 'staff', detail: {} }, 'tenant'),
    ).toBe('助教確認預約')
    expect(
      describeActivity(
        { event: 'booking.confirmed', actor_role: 'system', detail: { auto: true } },
        'tenant',
      ),
    ).toBe('已達開班人數，系統自動確認')
    // 2026-12-02：學員看自己做的事，句首不寫「學員」；教練端照舊寫「學員」
    expect(
      describeActivity(
        { event: 'booking.rescheduled_out', actor_role: 'customer', detail: null },
        'customer',
      ),
    ).toBe('改期（改到新的時段）')
    expect(
      describeActivity(
        { event: 'booking.rescheduled_out', actor_role: 'customer', detail: null },
        'tenant',
      ),
    ).toBe('學員改期（改到新的時段）')
  })

  it('學員視角、操作人是學員自己：句首不寫「學員」（示意圖 M2）', () => {
    const self = (event: string, detail: Record<string, unknown> | null = {}) =>
      describeActivity({ event, actor_role: 'customer', detail }, 'customer')
    expect(self('leave_request.submitted')).toBe('送出請假申請')
    expect(self('leave_request.withdrawn')).toBe('撤回請假申請')
    expect(self('booking.created', { slot_id: 's1' })).toBe('建立預約')
    expect(self('booking.created', { status: 'confirmed' })).toBe('預約，已成立')
    expect(self('booking.cancelled', { category: 'customer', disposition: 'refunded' })).toBe(
      '取消預約・退回',
    )
    expect(
      self('booking.cancelled', {
        category: 'customer',
        disposition: 'refunded',
        refund_result: 'makeup',
      }),
    ).toBe('取消預約・改發補堂 1 堂')
    // 學員視角但操作人是教練：照舊
    expect(
      describeActivity(
        { event: 'leave_request.rejected', actor_role: 'staff', detail: {} },
        'customer',
      ),
    ).toBe('教練不同意請假申請')
    // 教練端看學員做的事：照舊寫「學員」
    expect(
      describeActivity(
        { event: 'booking.cancelled', actor_role: 'customer', detail: { category: 'customer' } },
        'tenant',
      ),
    ).toBe('學員取消')
  })

  it('送出請假申請：有想改去的時段就帶出來（台灣時間），沒有或不是時間就不帶', () => {
    const submitted = (detail: Record<string, unknown>, viewer: Viewer = 'customer') =>
      describeActivity({ event: 'leave_request.submitted', actor_role: 'customer', detail }, viewer)
    expect(submitted({ requested_start_at: '2026-12-06T06:00:00Z' })).toBe(
      '送出請假申請（想改到 12/6 14:00）',
    )
    expect(submitted({ requested_start_at: '2026-12-06T06:00:00Z' }, 'tenant')).toBe(
      '學員送出請假申請（想改到 12/6 14:00）',
    )
    expect(submitted({ requested_slot_id: 's9' })).toBe('送出請假申請')
    expect(submitted({ requested_start_at: 'not-a-time' })).toBe('送出請假申請')
    expect(submitted({ requested_start_at: 123 })).toBe('送出請假申請')
  })

  it('輸出不含事件代碼或英文底線代碼', () => {
    for (const text of allOutputs()) expect(text).not.toMatch(/[a-z]+[._][a-z]+/)
  })
})

describe('describeActivity：第 2 階段的新事件', () => {
  const d = (
    event: string,
    actor_role: ActorRole,
    detail: Record<string, unknown> | null,
    viewer: Viewer,
  ) => describeActivity({ event, actor_role, detail }, viewer)

  it.each(P2_EVENTS)('$event 有白話描述，不是「其他紀錄」', (e) => {
    for (const viewer of VIEWERS)
      for (const role of ROLES)
        expect(describeActivity({ ...e, actor_role: role }, viewer)).not.toBe('其他紀錄')
  })

  it('學員視角不出現 Owner、助教', () => {
    for (const e of [...EVENTS, ...P2_EVENTS])
      for (const role of ROLES) {
        const text = describeActivity({ ...e, actor_role: role }, 'customer')
        expect(text).not.toContain('Owner')
        expect(text).not.toContain('助教')
      }
  })

  it('預約成立：detail.status 是已確認時寫「預約，已成立」', () => {
    expect(d('booking.created', 'customer', { status: 'confirmed' }, 'tenant')).toBe(
      '學員預約，已成立',
    )
    expect(d('booking.created', 'system', { status: 'confirmed' }, 'customer')).toBe(
      '系統預約，已成立',
    )
  })

  it('舊資料（沒有新 detail 欄位）的說法與改版前一字不差', () => {
    expect(d('booking.created', 'customer', { slot_id: 's1' }, 'tenant')).toBe('學員建立預約')
    expect(d('booking.created', 'owner', null, 'tenant')).toBe('Owner建立預約')
    expect(
      d('booking.confirmed', 'system', { auto: true, trigger: 'min_attendance' }, 'tenant'),
    ).toBe('已達開班人數，系統自動確認')
    expect(
      d(
        'booking.cancelled',
        'customer',
        { category: 'customer', disposition: 'forfeited' },
        'tenant',
      ),
    ).toBe('學員取消・不退回')
    expect(d('slot.closed', 'system', { cancelled_bookings: 2 }, 'tenant')).toBe('時段關閉')
  })

  it('資料轉換的確認（同時帶 auto: true）寫成系統改版調整', () => {
    expect(
      d('booking.confirmed', 'system', { auto: true, trigger: 'p2_conversion' }, 'customer'),
    ).toBe('系統改版調整：預約改為已確認')
  })

  it('成班與補堂', () => {
    expect(d('slot.formed', 'system', { active_count: 2, min_attendance: 2 }, 'tenant')).toBe(
      '已達開班人數，成班',
    )
    expect(d('purchase.makeup_issued', 'system', {}, 'customer')).toBe('系統發放補堂 1 堂')
  })

  it('關閉時段依原因區分人數不足與教練關閉', () => {
    expect(d('slot.closed', 'system', { cause: 'under_min' }, 'tenant')).toBe(
      '人數不足，系統自動關閉時段',
    )
    expect(d('slot.closed', 'staff', { cause: 'coach' }, 'tenant')).toBe('助教關閉時段')
    expect(d('slot.closed', 'staff', { cause: 'coach' }, 'customer')).toBe('教練關閉時段')
  })

  it('取消：退回結果與關閉時段', () => {
    const base = { category: 'coach_cancelled', disposition: 'refunded' }
    expect(d('booking.cancelled', 'owner', { ...base, refund_result: 'returned' }, 'tenant')).toBe(
      '教練取消・退回',
    )
    expect(d('booking.cancelled', 'owner', { ...base, refund_result: 'makeup' }, 'customer')).toBe(
      '教練取消・改發補堂 1 堂',
    )
    expect(
      d(
        'booking.cancelled',
        'system',
        { ...base, category: 'under_min', refund_result: 'none' },
        'tenant',
      ),
    ).toBe('人數不足・沒有可退回的堂數')
    expect(
      d(
        'booking.cancelled',
        'owner',
        { ...base, refund_result: 'returned', via: 'slot_closed' },
        'tenant',
      ),
    ).toBe('教練取消（關閉時段）・退回')
    expect(
      d(
        'booking.cancelled',
        'owner',
        { category: 'late_cancel', disposition: 'forfeited', class_returned: false },
        'customer',
      ),
    ).toBe('學員臨時取消（教練代登）・不退回')
  })

  it('請假申請的八種事件', () => {
    expect(d('leave_request.submitted', 'customer', {}, 'tenant')).toBe('學員送出請假申請')
    expect(d('leave_request.withdrawn', 'customer', {}, 'tenant')).toBe('學員撤回請假申請')
    expect(d('leave_request.approved_reschedule', 'owner', {}, 'tenant')).toBe(
      'Owner同意請假申請（改期）',
    )
    expect(d('leave_request.approved_refund', 'staff', {}, 'customer')).toBe(
      '教練同意請假申請（退回）',
    )
    expect(d('leave_request.rejected', 'staff', {}, 'tenant')).toBe('助教不同意請假申請')
    expect(d('leave_request.rejected', 'staff', {}, 'customer')).toBe('教練不同意請假申請')
    expect(d('leave_request.auto_rejected', 'system', {}, 'customer')).toBe(
      '開課前沒有處理，系統自動視為不同意請假申請',
    )
    expect(d('leave_request.voided', 'system', { cause: 'booking_cancelled' }, 'tenant')).toBe(
      '預約已取消，請假申請失效',
    )
    expect(d('leave_request.voided', 'system', { cause: 'booking_rescheduled' }, 'tenant')).toBe(
      '預約已改期，請假申請失效',
    )
    expect(d('leave_request.voided', 'system', { cause: 'checked_in' }, 'tenant')).toBe(
      '學員已簽到，請假申請失效',
    )
    expect(d('leave_request.voided', 'system', { cause: 'weird' }, 'tenant')).toBe('請假申請失效')
    expect(d('leave_request.reminded', 'system', {}, 'tenant')).toBe('系統再次提醒教練處理請假申請')
  })
})

describe('LEAVE_REQUEST_STATUS_LABEL', () => {
  it('六種狀態的名稱', () => {
    expect(LEAVE_REQUEST_STATUS_LABEL).toEqual({
      pending: '審核中',
      approved_reschedule: '同意改期',
      approved_refund: '同意退回',
      rejected: '不同意',
      withdrawn: '已撤回',
      void: '已失效',
    })
  })
})

describe('formationText（成班資訊）', () => {
  it('尚未成班顯示人數', () => {
    expect(formationText(3, 5, null)).toBe('尚未成班（3/5）')
    expect(formationText(0, 2, null)).toBe('尚未成班（0/2）')
  })
  it('有成班時間就是已成班（人數之後掉下來也不撤銷）', () => {
    expect(formationText(5, 5, '2026-12-01T00:00:00Z')).toBe('已成班')
    expect(formationText(1, 5, '2026-12-01T00:00:00Z')).toBe('已成班')
  })
})

describe('classDispositionText（堂數結果的說法）', () => {
  it('已退回 1 堂／不退回／已轉到新預約', () => {
    expect(classDispositionText('refunded')).toBe('已退回 1 堂')
    expect(classDispositionText('forfeited')).toBe('不退回')
    expect(classDispositionText('transferred')).toBe('已轉到新預約')
  })

  it('不含禁用詞與「退還」', () => {
    for (const d of ['refunded', 'forfeited', 'transferred'] as const)
      for (const term of [...FORBIDDEN_TERMS, '退還'])
        expect(classDispositionText(d)).not.toContain(term)
  })
})
