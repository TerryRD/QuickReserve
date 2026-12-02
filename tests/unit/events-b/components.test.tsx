// 畫面元件只吃 props：活動清單（E1）、建立／編輯（E2、E2a）、撞期提醒（E9 下半）、收款帳號（E3）、側欄。
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ enabled: true }))
const actions = vi.hoisted(() => ({
  save: vi.fn(),
  check: vi.fn(),
  status: vi.fn(),
  del: vi.fn(),
  pay: vi.fn(),
}))

vi.mock('@/lib/events/flags', () => ({
  get EVENTS_ENABLED() {
    return state.enabled
  },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/events',
}))
vi.mock('@/app/(tenant)/events/actions', () => ({
  saveEventAction: actions.save,
  checkBookingConflictsAction: actions.check,
  changeEventStatusAction: actions.status,
  deleteDraftEventAction: actions.del,
}))
vi.mock('@/app/(tenant)/settings/payment/actions', () => ({
  savePaymentSettingsAction: actions.pay,
}))
vi.mock('@/components/notifications/unread-badge', () => ({ UnreadBadge: () => null }))

import EventListView from '@/app/(tenant)/events/_components/event-list-view'
import EventForm, { type EventFormProps } from '@/app/(tenant)/events/_components/event-form'
import QuestionSection from '@/app/(tenant)/events/_components/question-editor'
import BookingConflictsNotice from '@/app/(tenant)/events/_components/booking-conflicts-notice'
import PaymentSettingsView from '@/app/(tenant)/settings/payment/_components/payment-settings-view'
import SidebarNav from '@/app/(tenant)/sidebar-nav'
import {
  defaultEventFormValues,
  questionRowToEditable,
  type EventFormValues,
} from '@/app/(tenant)/events/_components/event-form-logic'
import type { EventCardData } from '@/app/(tenant)/events/_components/event-list-logic'

const EVENT_ID = '11111111-1111-4111-8111-111111111111'

function card(over: Partial<EventCardData> = {}): EventCardData {
  return {
    id: 'e1',
    title: '新春桌球體驗營',
    rangeText: '2026/12/20（日）10:00–12:00',
    statusLabel: '開放報名',
    statusTone: 'ok',
    seatsTaken: 10,
    capacity: 12,
    waitlistCount: 3,
    toVerifyCount: 2,
    refundPendingCount: 1,
    feeText: 'NT$ 500・報名後轉帳',
    publicPath: '/coach/events/abc',
    rosterHref: '/events/e1',
    editHref: '/events/e1/edit',
    paymentMissing: false,
    ...over,
  }
}

function values(over: Partial<EventFormValues> = {}): EventFormValues {
  return { ...defaultEventFormValues(new Date(), 'm1'), title: '新春桌球體驗營', ...over }
}

function formProps(over: Partial<EventFormProps> = {}): EventFormProps {
  return {
    eventId: EVENT_ID,
    status: null,
    initialValues: values(),
    initialQuestions: [],
    original: null,
    hasSignups: false,
    purged: false,
    purgeStats: null,
    seatsTaken: 0,
    occupyingPhones: [],
    hostOptions: [
      { id: 'm1', label: '王教練（我）' },
      { id: 'm2', label: '陳教練' },
    ],
    paymentSummary: {
      bankName: '台灣銀行',
      bankCode: '004',
      accountLast4: '5678',
      accountName: '王小明',
    },
    isOwner: true,
    hasLine: true,
    publicPath: null,
    ...over,
  }
}

beforeEach(() => {
  state.enabled = true
  for (const f of Object.values(actions)) f.mockReset()
})

describe('EventListView（E1）', () => {
  it('卡片：狀態、待核對、候補、待處理退款、報名人數、費用、複製連結、名單、編輯', () => {
    render(<EventListView isOwner tab="active" cards={[card()]} loadError={false} hasAnyEvent />)
    const c = screen.getByTestId('event-card')
    for (const t of [
      '開放報名',
      '待核對 2',
      '候補 3 筆',
      '待處理退款 1 筆',
      '報名 10 / 12',
      'NT$ 500・報名後轉帳',
    ])
      expect(within(c).getByText(t)).toBeInTheDocument()
    expect(within(c).getByRole('button', { name: '複製連結' })).toBeInTheDocument()
    expect(within(c).getByRole('link', { name: '名單' })).toHaveAttribute('href', '/events/e1')
    expect(within(c).getByRole('link', { name: '編輯' })).toHaveAttribute('href', '/events/e1/edit')
  })
  it('沒有的統計不顯示；草稿沒有複製連結與名單', () => {
    render(
      <EventListView
        isOwner
        tab="draft"
        cards={[
          card({
            waitlistCount: 0,
            toVerifyCount: 0,
            refundPendingCount: 0,
            publicPath: null,
            rosterHref: null,
            statusLabel: '草稿',
          }),
        ]}
        loadError={false}
        hasAnyEvent
      />,
    )
    expect(screen.queryByText(/待核對/)).toBeNull()
    expect(screen.queryByText(/候補/)).toBeNull()
    expect(screen.queryByRole('button', { name: '複製連結' })).toBeNull()
    expect(screen.queryByRole('link', { name: '名單' })).toBeNull()
  })
  it('還沒有活動：空的提示與新增活動', () => {
    render(<EventListView isOwner tab="active" cards={[]} loadError={false} hasAnyEvent={false} />)
    expect(screen.getByText('還沒有活動')).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: /新增活動/ }).length).toBeGreaterThan(1)
  })
  it('讀取失敗：顯示錯誤，不顯示「還沒有活動」', () => {
    render(<EventListView isOwner tab="active" cards={[]} loadError hasAnyEvent={false} />)
    expect(screen.getByRole('alert')).toHaveTextContent('目前無法取得活動資料，請稍後再試')
    expect(screen.queryByText('還沒有活動')).toBeNull()
  })
  it.each([
    [true, '還沒有設定收款帳號，報名的人現在看不到收款帳號。', true],
    [false, '還沒有設定收款帳號，報名的人現在看不到收款帳號。請負責人先設定收款帳號。', false],
  ])('收款帳號被清掉：Owner=%s 的說法與連結', (isOwner, text, hasLink) => {
    render(
      <EventListView
        tab="active"
        cards={[card({ paymentMissing: true })]}
        loadError={false}
        hasAnyEvent
        isOwner={isOwner}
      />,
    )
    const box = screen.getByTestId('payment-missing-live')
    expect(box).toHaveTextContent(text)
    const link = within(box).queryByRole('link', { name: '請到收款帳號設定填寫' })
    if (hasLink) expect(link).toHaveAttribute('href', '/settings/payment')
    else expect(link).toBeNull()
  })
  it('沒有警告時不顯示', () => {
    render(<EventListView isOwner tab="active" cards={[card()]} loadError={false} hasAnyEvent />)
    expect(screen.queryByTestId('payment-missing-live')).toBeNull()
  })
  it('分類一次選一個', () => {
    render(<EventListView isOwner tab="ended" cards={[]} loadError={false} hasAnyEvent />)
    expect(screen.getByRole('link', { name: '已結束' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: '進行中' })).not.toHaveAttribute('aria-current')
  })
})

describe('EventForm（E2）', () => {
  it('新活動：四段、儲存草稿與開放報名；帶活動的教練預設勾自己', () => {
    render(<EventForm {...formProps()} />)
    for (const t of ['① 基本資料', '② 名額與候補', '③ 費用與付款', '④ 報名表單'])
      expect(screen.getByText(t)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '儲存草稿' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '開放報名' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: '王教練（我）' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: '陳教練' })).not.toBeChecked()
  })
  it('免費活動不顯示付款方式與取消退費說明', () => {
    render(<EventForm {...formProps()} />)
    expect(screen.queryByText('怎麼付款＊')).toBeNull()
    expect(screen.queryByLabelText('取消與退費說明的補充文字')).toBeNull()
  })
  it('轉帳：保留時間選項來自共用清單；收款帳號只顯示末 4 碼', () => {
    render(<EventForm {...formProps({ initialValues: values({ fee: '500' }) })} />)
    for (const h of [2, 6, 12, 24, 48, 72])
      expect(screen.getByRole('radio', { name: `${h} 小時` })).toBeInTheDocument()
    expect(screen.getByText(/帳號末 4 碼 5678/)).toBeInTheDocument()
    expect(screen.getByText(/活動開始前 \d+ 天內（/)).toBeInTheDocument()
  })
  it('沒設定收款帳號：Owner 看到去設定的連結、助教看到請負責人設定', () => {
    const { unmount } = render(
      <EventForm {...formProps({ paymentSummary: null, initialValues: values({ fee: '500' }) })} />,
    )
    const box = screen.getByTestId('payment-missing')
    expect(box).toHaveTextContent('還沒有設定收款帳號，所以還不能開放轉帳的活動。')
    expect(within(box).getByRole('link', { name: '現在去設定' })).toHaveAttribute(
      'href',
      '/settings/payment',
    )
    unmount()
    render(
      <EventForm
        {...formProps({
          paymentSummary: null,
          isOwner: false,
          initialValues: values({ fee: '500' }),
        })}
      />,
    )
    expect(screen.getByTestId('payment-missing')).toHaveTextContent(
      '還沒有設定收款帳號，請負責人先設定收款帳號。',
    )
  })
  it.each([
    ['open', true, 'payment-missing-live', '報名的人現在看不到收款帳號'],
    ['closed', false, 'payment-missing-live', '請負責人先設定收款帳號'],
    ['draft', true, 'payment-missing', '還不能開放轉帳的活動'],
  ] as const)(
    '沒有收款帳號的轉帳活動，狀態 %s、Owner=%s：顯示對應的警告',
    (status, isOwner, testId, text) => {
      render(
        <EventForm
          {...formProps({
            status,
            isOwner,
            paymentSummary: null,
            initialValues: values({ fee: '500' }),
          })}
        />,
      )
      expect(screen.getByTestId(testId)).toHaveTextContent(text)
    },
  )
  it('唯讀頁：只對編輯有意義的提示都不顯示，保留時間選項停用', () => {
    render(
      <EventForm
        {...formProps({
          status: 'cancelled',
          hasSignups: true,
          seatsTaken: 16,
          initialValues: values({ fee: '500' }),
        })}
      />,
    )
    for (const t of [
      '這一段可以自由改、刪。',
      '名額上限不能改到比已佔名額（16）還少。',
      '填 0 就是免費',
      '0～999,999 的整數',
      '（選填）',
    ])
      expect(screen.queryByText(t)).toBeNull()
    expect(screen.queryByText(/一筆報名可以幫朋友一起報/)).toBeNull()
    for (const r of screen.getAllByRole('radio', { name: /小時$/ })) expect(r).toBeDisabled()
    expect(screen.queryByTestId('payment-missing')).toBeNull()
  })
  it('沒填 LINE：提醒但不擋', () => {
    render(<EventForm {...formProps({ hasLine: false })} />)
    expect(screen.getByText(/你還沒填 LINE，報名者會找不到你。/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '開放報名' })).not.toBeDisabled()
  })
  it('有人報名後：費用、付款方式、不退費天數鎖住並說明；只有「儲存」與「停止報名」', () => {
    const original = {
      startAt: '2026-12-20T02:00:00.000Z',
      endAt: '2026-12-20T04:00:00.000Z',
      hostMemberIds: ['m1'],
    }
    render(
      <EventForm
        {...formProps({
          status: 'open',
          hasSignups: true,
          seatsTaken: 10,
          original,
          initialValues: values({
            fee: '500',
            startDate: '2026-12-20',
            startTime: '10:00',
            endDate: '2026-12-20',
            endTime: '12:00',
          }),
        })}
      />,
    )
    expect(screen.getByLabelText(/每人費用/)).toBeDisabled()
    // 鎖住的付款方式：一個灰框顯示目前的方式，不再顯示可以選的選項（示意圖 E2）
    expect(screen.getByTestId('payment-method-locked')).toHaveTextContent('報名後轉帳')
    expect(screen.queryByRole('radio', { name: /轉帳|現場付款/ })).toBeNull()
    expect(screen.getByLabelText(/活動開始前/)).toBeDisabled()
    expect(
      screen.getByText(/已經有人報名，費用、付款方式、「幾天內不退費」不能再改/),
    ).toBeInTheDocument()
    expect(screen.getByText('名額上限不能改到比已佔名額（10）還少。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '儲存' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '停止報名' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '開放報名' })).toBeNull()
  })
  it('有人報名後改時間：提醒不會通知已報名的人＋複製全部電話', () => {
    const original = {
      startAt: '2026-12-20T02:00:00.000Z',
      endAt: '2026-12-20T04:00:00.000Z',
      hostMemberIds: ['m1'],
    }
    render(
      <EventForm
        {...formProps({
          status: 'open',
          hasSignups: true,
          seatsTaken: 10,
          occupyingPhones: ['0912345678', '0922333444'],
          original,
          initialValues: values({
            startDate: '2026-12-20',
            startTime: '10:00',
            endDate: '2026-12-20',
            endTime: '12:00',
          }),
        })}
      />,
    )
    expect(screen.queryByTestId('time-change-warning')).toBeNull()
    fireEvent.change(screen.getByLabelText('開始時間'), { target: { value: '11:00' } })
    const warn = screen.getByTestId('time-change-warning')
    expect(warn).toHaveTextContent('系統不會通知已報名的 10 個人，請自行聯絡。')
    expect(within(warn).getByRole('button', { name: '複製全部電話' })).not.toBeDisabled()
  })
  it('已取消：整頁唯讀、沒有儲存鈕', () => {
    render(<EventForm {...formProps({ status: 'cancelled', hasSignups: true })} />)
    expect(screen.getByText('這場活動已取消，不能再修改。')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /儲存/ })).toBeNull()
    expect(screen.getByLabelText('活動名稱＊')).toBeDisabled()
  })
  it('已取消（收費活動）：沒有「修改」收款帳號連結、兩個文字框也是唯讀', () => {
    render(
      <EventForm
        {...formProps({
          status: 'cancelled',
          hasSignups: true,
          initialValues: values({ fee: '500' }),
        })}
      />,
    )
    expect(screen.queryByRole('link', { name: '修改' })).toBeNull()
    expect(screen.getByLabelText(/^說明/)).toBeDisabled()
    expect(screen.getByLabelText('取消與退費說明的補充文字')).toBeDisabled()
  })
  it('編輯頁沒有新增頁的副標題；費用鎖住時不顯示填寫提示', () => {
    render(
      <EventForm
        {...formProps({ status: 'open', hasSignups: true, initialValues: values({ fee: '500' }) })}
      />,
    )
    expect(screen.queryByText('填好名稱和時間就可以開放報名，其他都有預設值')).toBeNull()
    expect(screen.queryByText('0～999,999 的整數')).toBeNull()
  })
  it('新增頁有副標題；付款方式一欄一個、選到的是報名後轉帳', () => {
    render(<EventForm {...formProps({ initialValues: values({ fee: '500' }) })} />)
    expect(screen.getByText('填好名稱和時間就可以開放報名，其他都有預設值')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /報名後轉帳/ })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(screen.getByRole('radio', { name: /活動當天現場付款/ })).toHaveAttribute(
      'aria-checked',
      'false',
    )
  })
  it('草稿：可以刪除草稿', () => {
    render(<EventForm {...formProps({ status: 'draft' })} />)
    expect(screen.getByRole('button', { name: '刪除草稿' })).toBeInTheDocument()
  })
  it('欄位錯誤顯示在欄位下方、不送出', async () => {
    render(
      <EventForm
        {...formProps({ initialValues: values({ title: '', capacity: '5', maxPerSignup: '6' }) })}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '儲存草稿' }))
    expect(await screen.findByText('請填活動名稱')).toBeInTheDocument()
    expect(screen.getByText('不能超過名額上限 5')).toBeInTheDocument()
    expect(actions.check).not.toHaveBeenCalled()
    expect(actions.save).not.toHaveBeenCalled()
  })
  it('撞到已有的預約：列出來、只提醒；按「知道了，照樣儲存」才送出', async () => {
    actions.check.mockResolvedValue({
      data: {
        conflicts: [
          {
            bookingId: 'b1',
            startAt: '2026-12-20T02:00:00Z',
            endAt: '2026-12-20T03:00:00Z',
            serviceName: '一對一',
            customerName: '林小芳',
            hostMemberId: 'm1',
          },
        ],
      },
    })
    actions.save.mockResolvedValue({ data: { eventId: EVENT_ID } })
    render(<EventForm {...formProps()} />)
    fireEvent.click(screen.getByRole('button', { name: '儲存草稿' }))
    const notice = await screen.findByTestId('booking-conflicts')
    expect(notice).toHaveTextContent('這段時間已經有 1 筆預約')
    expect(notice).toHaveTextContent('林小芳')
    expect(notice).toHaveTextContent('這些預約照常有效，系統不會自動取消')
    expect(actions.save).not.toHaveBeenCalled()
    fireEvent.click(within(notice).getByRole('button', { name: '知道了，照樣儲存' }))
    await waitFor(() => expect(actions.save).toHaveBeenCalledTimes(1))
    expect(actions.save.mock.calls[0]![0]).toMatchObject({ eventId: EVENT_ID, intent: 'draft' })
  })
  it('撞期查詢失敗：顯示無法確認，不當成沒有撞到、不自動送出', async () => {
    actions.check.mockResolvedValue({ serverError: { message: '目前無法確認有沒有撞到既有預約' } })
    render(<EventForm {...formProps()} />)
    fireEvent.click(screen.getByRole('button', { name: '開放報名' }))
    const notice = await screen.findByTestId('booking-conflicts')
    expect(notice).toHaveTextContent('目前無法確認有沒有撞到既有預約')
    expect(actions.save).not.toHaveBeenCalled()
  })
  it('沒有撞到：直接送出', async () => {
    actions.check.mockResolvedValue({ data: { conflicts: [] } })
    actions.save.mockResolvedValue({ data: { eventId: EVENT_ID } })
    render(<EventForm {...formProps()} />)
    fireEvent.click(screen.getByRole('button', { name: '開放報名' }))
    await waitFor(() => expect(actions.save).toHaveBeenCalledTimes(1))
    expect(screen.queryByTestId('booking-conflicts')).toBeNull()
  })
  it('送出失敗：留在表單、顯示白話訊息，不冒充成功', async () => {
    actions.check.mockResolvedValue({ data: { conflicts: [] } })
    actions.save.mockResolvedValue({
      serverError: { message: '還沒有設定收款帳號，請先到設定頁填寫' },
    })
    render(<EventForm {...formProps()} />)
    fireEvent.click(screen.getByRole('button', { name: '開放報名' }))
    expect(await screen.findByText('還沒有設定收款帳號，請先到設定頁填寫')).toBeInTheDocument()
    expect(screen.getByLabelText('活動名稱＊')).toHaveValue('新春桌球體驗營')
  })
})

describe('EventForm：開放報名、重新開放前也查撞期（E9 下半）', () => {
  const original = {
    startAt: '2026-12-20T02:00:00.000Z',
    endAt: '2026-12-20T04:00:00.000Z',
    hostMemberIds: ['m1'],
  }
  const sameAsOriginal = values({
    startDate: '2026-12-20',
    startTime: '10:00',
    endDate: '2026-12-20',
    endTime: '12:00',
  })
  const oneConflict = {
    data: {
      conflicts: [
        {
          bookingId: 'b1',
          startAt: '2026-12-20T02:00:00Z',
          endAt: '2026-12-20T03:00:00Z',
          serviceName: '一對一',
          customerName: '林小芳',
          hostMemberId: 'm1',
        },
      ],
    },
  }
  const draft = () => formProps({ status: 'draft', original, initialValues: sameAsOriginal })
  const closed = () => formProps({ status: 'closed', original, initialValues: sameAsOriginal })

  it('草稿原封不動按開放報名：先查；撞到時不送出，按「知道了」才送出', async () => {
    actions.check.mockResolvedValue(oneConflict)
    actions.save.mockResolvedValue({ data: { eventId: EVENT_ID } })
    render(<EventForm {...draft()} />)
    fireEvent.click(screen.getByRole('button', { name: '開放報名' }))
    const notice = await screen.findByTestId('booking-conflicts')
    expect(actions.check).toHaveBeenCalledTimes(1)
    expect(actions.check.mock.calls[0]![0]).toEqual({
      hostMemberIds: ['m1'],
      startAt: original.startAt,
      endAt: original.endAt,
    })
    expect(notice).toHaveTextContent('林小芳')
    expect(notice).toHaveTextContent('這些預約照常有效，系統不會自動取消')
    expect(actions.save).not.toHaveBeenCalled()
    fireEvent.click(within(notice).getByRole('button', { name: '知道了，照樣開放報名' }))
    await waitFor(() => expect(actions.save).toHaveBeenCalledTimes(1))
    expect(actions.save.mock.calls[0]![0]).toMatchObject({ intent: 'open' })
  })
  it('草稿原封不動按開放報名：沒撞到直接送出', async () => {
    actions.check.mockResolvedValue({ data: { conflicts: [] } })
    actions.save.mockResolvedValue({ data: { eventId: EVENT_ID } })
    render(<EventForm {...draft()} />)
    fireEvent.click(screen.getByRole('button', { name: '開放報名' }))
    await waitFor(() => expect(actions.save).toHaveBeenCalledTimes(1))
    expect(actions.check).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('booking-conflicts')).toBeNull()
  })
  it('草稿原封不動按開放報名：查詢失敗顯示無法確認、不自動送出', async () => {
    actions.check.mockResolvedValue({ serverError: { message: '目前無法確認有沒有撞到既有預約' } })
    render(<EventForm {...draft()} />)
    fireEvent.click(screen.getByRole('button', { name: '開放報名' }))
    const notice = await screen.findByTestId('booking-conflicts')
    expect(notice).toHaveTextContent('目前無法確認有沒有撞到既有預約')
    expect(actions.save).not.toHaveBeenCalled()
  })
  it('草稿原封不動存草稿：不查、直接送出', async () => {
    actions.save.mockResolvedValue({ data: { eventId: EVENT_ID } })
    render(<EventForm {...draft()} />)
    fireEvent.click(screen.getByRole('button', { name: '儲存草稿' }))
    await waitFor(() => expect(actions.save).toHaveBeenCalledTimes(1))
    expect(actions.check).not.toHaveBeenCalled()
  })

  it('編輯頁重新開放報名：撞到時不改狀態，按「知道了，照樣開放報名」才改', async () => {
    actions.check.mockResolvedValue(oneConflict)
    actions.status.mockResolvedValue({ data: { ok: true } })
    render(<EventForm {...closed()} />)
    fireEvent.click(screen.getByRole('button', { name: '重新開放報名' }))
    const notice = await screen.findByTestId('booking-conflicts')
    expect(notice).toHaveTextContent('這段時間已經有 1 筆預約')
    expect(actions.status).not.toHaveBeenCalled()
    fireEvent.click(within(notice).getByRole('button', { name: '知道了，照樣開放報名' }))
    await waitFor(() => expect(actions.status).toHaveBeenCalledTimes(1))
    expect(actions.status.mock.calls[0]![0]).toEqual({ eventId: EVENT_ID, to: 'open' })
    expect(actions.save).not.toHaveBeenCalled()
  })
  it('編輯頁重新開放報名：沒撞到直接改狀態', async () => {
    actions.check.mockResolvedValue({ data: { conflicts: [] } })
    actions.status.mockResolvedValue({ data: { ok: true } })
    render(<EventForm {...closed()} />)
    fireEvent.click(screen.getByRole('button', { name: '重新開放報名' }))
    await waitFor(() => expect(actions.status).toHaveBeenCalledTimes(1))
    expect(actions.check).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('booking-conflicts')).toBeNull()
  })
  it('編輯頁重新開放報名：查詢失敗顯示無法確認、不自動改狀態', async () => {
    actions.check.mockResolvedValue({ serverError: { message: '目前無法確認有沒有撞到既有預約' } })
    render(<EventForm {...closed()} />)
    fireEvent.click(screen.getByRole('button', { name: '重新開放報名' }))
    const notice = await screen.findByTestId('booking-conflicts')
    expect(notice).toHaveTextContent('目前無法確認有沒有撞到既有預約')
    expect(within(notice).getByRole('button', { name: '知道了，照樣開放報名' })).toBeEnabled()
    expect(actions.status).not.toHaveBeenCalled()
  })
  it('編輯頁重新開放報名：表單上改了沒存的時間，查的仍是資料庫現存的時間', async () => {
    actions.check.mockResolvedValue({ data: { conflicts: [] } })
    actions.status.mockResolvedValue({ data: { ok: true } })
    render(<EventForm {...closed()} />)
    fireEvent.change(screen.getByLabelText('開始時間'), { target: { value: '11:00' } })
    fireEvent.click(screen.getByRole('button', { name: '重新開放報名' }))
    await waitFor(() => expect(actions.status).toHaveBeenCalledTimes(1))
    expect(actions.check.mock.calls[0]![0]).toEqual({
      hostMemberIds: ['m1'],
      startAt: original.startAt,
      endAt: original.endAt,
    })
    expect(actions.save).not.toHaveBeenCalled()
  })
  it('編輯頁停止報名：不查', async () => {
    actions.status.mockResolvedValue({ data: { ok: true } })
    render(
      <EventForm {...formProps({ status: 'open', original, initialValues: sameAsOriginal })} />,
    )
    fireEvent.click(screen.getByRole('button', { name: '停止報名' }))
    await waitFor(() => expect(actions.status).toHaveBeenCalledTimes(1))
    expect(actions.status.mock.calls[0]![0]).toEqual({ eventId: EVENT_ID, to: 'closed' })
    expect(actions.check).not.toHaveBeenCalled()
  })
  it('已開放的活動只改名稱按儲存：不查', async () => {
    actions.save.mockResolvedValue({ data: { eventId: EVENT_ID } })
    render(
      <EventForm {...formProps({ status: 'open', original, initialValues: sameAsOriginal })} />,
    )
    fireEvent.change(screen.getByLabelText('活動名稱＊'), { target: { value: '改過的名稱' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    await waitFor(() => expect(actions.save).toHaveBeenCalledTimes(1))
    expect(actions.check).not.toHaveBeenCalled()
  })
})

describe('QuestionSection（E2a）', () => {
  const saved = questionRowToEditable(
    {
      id: 'q1',
      label: '葷食或素食？',
      help_text: '',
      kind: 'single',
      is_required: true,
      options: ['葷', '素'],
      allow_other: true,
      settings: {},
      is_active: true,
    },
    10,
  )
  it('新增題目：九種題型可選', () => {
    render(
      <QuestionSection
        questions={[]}
        onChange={() => {}}
        hasSignups={false}
        issues={{}}
        readOnly={false}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /新增題目/ }))
    expect(screen.getAllByRole('menuitem')).toHaveLength(9)
  })
  it('沒有人報名：題型可改、可以刪', () => {
    render(
      <QuestionSection
        questions={[saved]}
        onChange={() => {}}
        hasSignups={false}
        issues={{}}
        readOnly={false}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '編輯' }))
    expect(screen.getByLabelText(/^題型/)).not.toBeDisabled()
    expect(screen.getByRole('button', { name: '刪除' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '刪除選項 1' })).toBeInTheDocument()
    // 動作列照示意圖 E2a ②：上移、下移、複製這一題、停用、刪除
    for (const name of ['上移', '下移', '複製這一題', '停用'])
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
  })
  it('有人報名後：題型鎖住、沒有刪除（只能停用）、原本的選項不能刪改、可以加選項', () => {
    render(
      <QuestionSection
        questions={[saved]}
        onChange={() => {}}
        hasSignups
        issues={{}}
        readOnly={false}
      />,
    )
    expect(screen.getByText('已有 10 筆回答')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '編輯' }))
    expect(screen.getByLabelText(/^題型/)).toBeDisabled()
    expect(screen.queryByRole('button', { name: '刪除' })).toBeNull()
    expect(screen.getByRole('button', { name: '停用這一題' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '刪除選項 1' })).toBeNull()
    expect(screen.getByLabelText('選項 1')).toHaveAttribute('readonly')
    expect(screen.getByRole('button', { name: '＋ 新增選項' })).not.toBeDisabled()
    expect(screen.getByText(/不要這一題就按「停用」/)).toBeInTheDocument()
  })
  it('有人報名後：原選項是灰底（鎖住）、新加的不是；手機上標籤與動作不拆字', () => {
    const withNew = {
      ...saved,
      options: [...saved.options, { key: 'n', text: '蛋奶素', original: false }],
    }
    render(
      <QuestionSection
        questions={[withNew]}
        onChange={() => {}}
        hasSignups
        issues={{}}
        readOnly={false}
      />,
    )
    expect(screen.getByText('已有 10 筆回答')).toHaveClass('whitespace-nowrap')
    const toggle = screen.getByRole('button', { name: '編輯' })
    expect(toggle).toHaveClass('whitespace-nowrap')
    expect(toggle).toHaveClass('shrink-0')
    fireEvent.click(toggle)
    expect(screen.getByLabelText('選項 1').closest('li')).toHaveAttribute('data-locked', 'true')
    expect(screen.getByLabelText('選項 3').closest('li')).not.toHaveAttribute('data-locked')
  })
  it('唯讀：沒有新增選項、刪除選項、上下移、鎖住說明', () => {
    render(
      <QuestionSection questions={[saved]} onChange={() => {}} hasSignups issues={{}} readOnly />,
    )
    fireEvent.click(screen.getByRole('button', { name: '查看' }))
    expect(screen.queryByRole('button', { name: '＋ 新增選項' })).toBeNull()
    expect(screen.queryByRole('button', { name: '選項 1 上移' })).toBeNull()
    expect(screen.queryByText(/不要這一題就按「停用」/)).toBeNull()
    expect(screen.getByLabelText('選項 1').closest('li')).toHaveAttribute('data-locked', 'true')
  })
  it('停用：交給上層的題目 is_active 變成 false', () => {
    const onChange = vi.fn()
    render(
      <QuestionSection
        questions={[saved]}
        onChange={onChange}
        hasSignups
        issues={{}}
        readOnly={false}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '編輯' }))
    fireEvent.click(screen.getByRole('button', { name: '停用這一題' }))
    expect(onChange.mock.calls[0]![0][0].is_active).toBe(false)
  })
})

describe('BookingConflictsNotice（E9 下半）', () => {
  it('撞到時列出學員、服務、時間，按鈕是改活動時間與照樣儲存', () => {
    render(
      <BookingConflictsNotice
        state={{
          kind: 'found',
          conflicts: [
            {
              bookingId: 'b1',
              startAt: '2026-12-20T02:00:00Z',
              endAt: '2026-12-20T03:00:00Z',
              serviceName: '一對一',
              customerName: '林小芳',
              hostMemberId: 'm1',
            },
          ],
        }}
        hostNames="王教練"
        rangeText="2026/12/20（日）10:00–12:00"
        pending={false}
        onChangeTime={() => {}}
        onProceed={() => {}}
      />,
    )
    expect(screen.getByRole('listitem').textContent).toBe('12/20 10:00–11:00　一對一　林小芳')
    expect(screen.getByRole('button', { name: '改活動時間' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '知道了，照樣儲存' })).toBeInTheDocument()
  })
  it('可以指定照樣繼續的按鈕文字；沒有教練名字時括號裡只留時間', () => {
    render(
      <BookingConflictsNotice
        state={{
          kind: 'found',
          conflicts: [
            {
              bookingId: 'b1',
              startAt: '2026-12-20T02:00:00Z',
              endAt: '2026-12-20T03:00:00Z',
              serviceName: '一對一',
              customerName: '林小芳',
              hostMemberId: 'm1',
            },
          ],
        }}
        hostNames=""
        rangeText="12/20 10:00–12:00"
        pending={false}
        onChangeTime={() => {}}
        onProceed={() => {}}
        proceedLabel="知道了，照樣開放報名"
      />,
    )
    expect(screen.getByTestId('booking-conflicts')).toHaveTextContent(
      '這段時間已經有 1 筆預約（12/20 10:00–12:00）',
    )
    expect(screen.getByRole('button', { name: '知道了，照樣開放報名' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '知道了，照樣儲存' })).toBeNull()
  })
})

describe('PaymentSettingsView（E3）', () => {
  const nav = [{ href: '/settings/payment', label: '收款', eng: 'PAYMENT' }]
  const initial = {
    bankName: '台灣銀行',
    bankCode: '004',
    accountNumber: '012345675678',
    accountName: '王小明',
  }
  it('Owner：可以改、有儲存鈕、顯示最後修改', () => {
    render(
      <PaymentSettingsView
        navItems={nav}
        canEdit
        loadError={false}
        initial={initial}
        lastUpdated={{ byName: '王教練', at: '2026-11-30T06:20:00Z' }}
      />,
    )
    expect(screen.getByLabelText(/^帳號/)).not.toHaveAttribute('readonly')
    expect(screen.getByRole('button', { name: '儲存' })).toBeInTheDocument()
    expect(screen.getByText('最後修改：王教練・2026/11/30 14:20')).toBeInTheDocument()
  })
  it('助教：唯讀、沒有儲存鈕、說明只有 Owner 可以改', () => {
    render(
      <PaymentSettingsView
        navItems={nav}
        canEdit={false}
        loadError={false}
        initial={initial}
        lastUpdated={null}
      />,
    )
    expect(screen.getByLabelText(/^帳號/)).toHaveAttribute('readonly')
    expect(screen.queryByRole('button', { name: '儲存' })).toBeNull()
    expect(screen.getByText('只有 Owner 可以修改收款帳號。要改請找 Owner。')).toBeInTheDocument()
  })
  it('讀取失敗：顯示錯誤，不顯示成還沒設定', () => {
    render(
      <PaymentSettingsView navItems={nav} canEdit loadError initial={null} lastUpdated={null} />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('目前無法取得資料，請稍後再試')
    expect(screen.queryByLabelText(/^帳號/)).toBeNull()
  })
  it('格式錯誤時不送出', async () => {
    render(
      <PaymentSettingsView
        navItems={nav}
        canEdit
        loadError={false}
        initial={null}
        lastUpdated={null}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    expect(await screen.findByText('請填銀行名稱')).toBeInTheDocument()
    expect(actions.pay).not.toHaveBeenCalled()
  })
})

describe('側欄「活動」入口跟著上線開關', () => {
  it('開：在「預約管理」之後出現；Owner 與助教都看得到', () => {
    state.enabled = true
    const { unmount } = render(<SidebarNav isOwner={false} unread={0} />)
    const labels = screen.getAllByRole('link').map((a) => a.textContent)
    expect(labels.indexOf('活動')).toBe(labels.indexOf('預約管理') + 1)
    unmount()
  })
  it('沒開：不顯示', () => {
    state.enabled = false
    render(<SidebarNav isOwner unread={0} />)
    expect(screen.queryByRole('link', { name: '活動' })).toBeNull()
  })
})
