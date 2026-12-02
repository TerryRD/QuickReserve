// src/lib/notify-leave.ts
// 請假申請的通知（預約流程 v2 第 2 階段）。
// 簽章先定，內容由通知那一包補上；現在呼叫不會發任何通知。
// 空實作：不讀資料庫、不發通知、不丟錯，讓呼叫端（Server Action、排程）可以先接上。

/** 學員送出請假申請：通知該時段的教練 */
export async function notifyLeaveSubmitted(_requestId: string): Promise<void> {}

/** 請假申請到了開課前提醒時間仍未處理：再提醒該時段的教練一次 */
export async function notifyLeaveReminder(_requestId: string): Promise<void> {}

/** 教練處理了請假申請（同意改期／同意退回／不同意）：通知學員 */
export async function notifyLeaveResolved(_requestId: string): Promise<void> {}

/** 開課時仍未處理、系統自動不同意：通知學員 */
export async function notifyLeaveAutoRejected(_requestId: string): Promise<void> {}
