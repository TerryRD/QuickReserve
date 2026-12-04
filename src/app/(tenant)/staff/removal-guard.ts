/**
 * 移除成員前的檢查（terry 2026-12-04 看板第 2 題「移除前擋下」）：
 * 成員還有未來的時段（開始時間在現在之後、沒有取消）或啟用中的重複規則時不能移除，
 * 請 Owner 先在行事曆關閉或刪除那些時段、到「重複規則」停用規則。不動任何資料。
 * 回 null 表示可以移除；否則回給 Owner 看的白話提示。
 */
export function removalBlockedMessage(
  name: string,
  futureSlots: number,
  activeRules: number,
): string | null {
  if (futureSlots <= 0 && activeRules <= 0) return null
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
  return `${name}還有 ${has.join('、')}，請先${todo.join('、')}，再移除`
}
