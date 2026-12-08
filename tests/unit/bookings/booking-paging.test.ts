// 預約管理清單的分頁計算（booking-paging.ts）：頁數解析、讀取範圍、頁碼與筆數、網址。
import { describe, expect, it } from 'vitest'
import {
  BOOKINGS_PAGE_SIZE,
  bookingsHref,
  pageRange,
  pageSummary,
  parsePage,
  totalPages,
} from '@/app/(tenant)/bookings/booking-paging'

describe('parsePage', () => {
  it('正整數照用', () => {
    expect(parsePage('1')).toBe(1)
    expect(parsePage('7')).toBe(7)
  })
  it('沒給、空白、0、負數、小數、文字、超大數字：當第 1 頁', () => {
    for (const raw of [
      undefined,
      '',
      '0',
      '-1',
      '1.5',
      'abc',
      '2abc',
      ' 3',
      '99999999999999999999',
    ]) {
      expect(parsePage(raw), String(raw)).toBe(1)
    }
  })
})

describe('pageRange', () => {
  it('一頁 20 筆：第 1 頁 0～19、第 2 頁 20～39', () => {
    expect(BOOKINGS_PAGE_SIZE).toBe(20)
    expect(pageRange(1)).toEqual({ from: 0, to: 19 })
    expect(pageRange(2)).toEqual({ from: 20, to: 39 })
  })
})

describe('totalPages', () => {
  it('0 筆算 1 頁；20 筆 1 頁；21 筆 2 頁；40 筆 2 頁；41 筆 3 頁', () => {
    expect(totalPages(0)).toBe(1)
    expect(totalPages(20)).toBe(1)
    expect(totalPages(21)).toBe(2)
    expect(totalPages(40)).toBe(2)
    expect(totalPages(41)).toBe(3)
  })
})

describe('pageSummary', () => {
  it('第 1 頁（共 45 筆）：第 1～20 筆，沒有上一頁、有下一頁', () => {
    expect(pageSummary(1, 45, 20)).toEqual({
      page: 1,
      totalPages: 3,
      total: 45,
      firstNo: 1,
      lastNo: 20,
      hasPrev: false,
      hasNext: true,
    })
  })
  it('最後一頁（共 45 筆）：第 41～45 筆，有上一頁、沒有下一頁', () => {
    expect(pageSummary(3, 45, 5)).toMatchObject({
      firstNo: 41,
      lastNo: 45,
      hasPrev: true,
      hasNext: false,
    })
  })
  it('剛好 20 筆：1 頁，前後都沒有', () => {
    expect(pageSummary(1, 20, 20)).toMatchObject({ totalPages: 1, hasPrev: false, hasNext: false })
  })
  it('0 筆：第 0～0 筆，前後都沒有', () => {
    expect(pageSummary(1, 0, 0)).toMatchObject({
      totalPages: 1,
      firstNo: 0,
      lastNo: 0,
      hasNext: false,
    })
  })
})

describe('bookingsHref', () => {
  it('全部＋第 1 頁：不帶任何參數', () => {
    expect(bookingsHref('all', 1)).toBe('/bookings')
  })
  it('全部＋第 2 頁：只帶 page', () => {
    expect(bookingsHref('all', 2)).toBe('/bookings?page=2')
  })
  it('篩選＋第 1 頁：只帶 status；篩選＋第 3 頁：兩個都帶', () => {
    expect(bookingsHref('cancelled', 1)).toBe('/bookings?status=cancelled')
    expect(bookingsHref('leave', 3)).toBe('/bookings?status=leave&page=3')
  })
})
