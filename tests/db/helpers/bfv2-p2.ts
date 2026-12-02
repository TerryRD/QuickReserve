/** 預約流程改版 v2 第 2 階段（bfv2 P2）的 migration 檔名，給 bfv2-p2-*.test.ts 共用 */
export const P2 = {
  tables: '20261203100000_bfv2_p2_tables.sql',
  cronGates: '20261203100100_bfv2_p2_cron_gates.sql',
  bookingFunctions: '20261203100200_bfv2_p2_booking_functions.sql',
  leaveFunctions: '20261203100300_bfv2_p2_leave_functions.sql',
  dataConversion: '20261203100400_bfv2_p2_data_conversion.sql',
} as const

/** 第 1～4 份（原 QR-A 腳本的 DRAFTS 順序：資料表、預約函式、請假函式、資料轉換） */
export const P2_DRAFTS = [
  P2.tables,
  P2.bookingFunctions,
  P2.leaveFunctions,
  P2.dataConversion,
] as const

/** 第 2 階段全部 5 個檔：以「現行版本」當底時要先跳過，由各測試自己挑時機跑 */
export const P2_ALL = [...P2_DRAFTS, P2.cronGates] as const
