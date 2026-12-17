// src/lib/events/flags.ts
// 活動功能的上線開關。資料庫還沒執行前不開，側欄不顯示入口、/events 底下一律找不到頁面。
// 讀 NEXT_PUBLIC_ 開頭的環境變數，建置時就決定；瀏覽器端元件也可以 import。

/** 環境變數 NEXT_PUBLIC_EVENTS_ENABLED 等於 'true' 才開 */
export const EVENTS_ENABLED = process.env.NEXT_PUBLIC_EVENTS_ENABLED === 'true'
