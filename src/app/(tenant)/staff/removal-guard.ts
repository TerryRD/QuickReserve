/**
 * 移除成員前的檢查（terry 2026-12-04 看板第 2 題「移除前擋下」、第 7 題加「活動也擋」）：
 * 成員還有未來的時段（開始時間在現在之後、沒有取消）、啟用中的重複規則、或尚未結束的活動
 * （他是帶活動的教練、活動沒取消、結束時間在現在之後）時不能移除，
 * 請 Owner 先在行事曆關閉或刪除那些時段、到「重複規則」停用規則、到活動改帶活動的教練、取消活動或刪除草稿（草稿不能取消，只能刪除）。
 * 不動任何資料。回 null 表示可以移除；否則回給 Owner 看的白話提示。
 */
export function removalBlockedMessage(
  name: string,
  futureSlots: number,
  activeRules: number,
  openEvents: number,
): string | null {
  if (futureSlots <= 0 && activeRules <= 0 && openEvents <= 0) return null
  const has: string[] = []
  const todo: string[] = []
  if (futureSlots > 0) {
    has.push(`${futureSlots} 個未來時段`)
    todo.push('在行事曆關閉或刪除這些時段')
  }
  if (activeRules > 0) {
    has.push(`${activeRules} 個啟用中的重複規則`)
    todo.push('到「重複規則」停用規則')
  }
  if (openEvents > 0) {
    has.push(`${openEvents} 場還沒結束的活動`)
    todo.push('到活動改「帶活動的教練」、取消活動或刪除草稿')
  }
  return `${name}還有 ${has.join('、')}，請先${todo.join('、')}，再移除`
}

/**
 * 資料庫那一道擋下時（程式查完、更新之前剛好有人新增）的提示：資料庫不回名字與數量，只給通用說明。
 */
export const MEMBER_HAS_FUTURE_WORK_MESSAGE =
  '這位助教還有未來時段、啟用中的重複規則或還沒結束的活動，請先處理後再移除'
