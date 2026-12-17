// 什麼時候要通知教練（規格 §10.2）。純函式，伺服器動作與通知小函式共用。

/** 送出報名之後：有開「有新報名時通知我」→ 新報名；不是候補而且送出後已額滿 → 活動額滿 */
export function signupNoticePlan(input: {
  notifyNewSignup: boolean
  waitlisted: boolean
  seatsTaken: number
  capacity: number
}): { newSignup: boolean; full: boolean } {
  return {
    newSignup: input.notifyNewSignup,
    full: !input.waitlisted && input.capacity > 0 && input.seatsTaken >= input.capacity,
  }
}

/** 填末 5 碼之後：第一次填才通知 */
export function shouldNotifyTransferReported(result: { first_report?: unknown }): boolean {
  return result.first_report === true
}

/** 自己取消之後：真的空出名額、而且有人在候補才通知 */
export function shouldNotifySeatFreed(result: {
  freed_seats?: unknown
  waitlist_count?: unknown
}): boolean {
  return (
    typeof result.freed_seats === 'number' &&
    result.freed_seats > 0 &&
    typeof result.waitlist_count === 'number' &&
    result.waitlist_count > 0
  )
}
