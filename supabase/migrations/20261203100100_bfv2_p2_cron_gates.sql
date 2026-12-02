-- ============================================================================
-- 預約流程改版 v2 / P2 — Migration 5：排程「有沒有東西要處理」的判斷，跟著第 2 階段放寬
-- 【terry 2026-12-02 已同意內容；尚未執行，由 terry 執行】可重複執行。
-- 不加資料表、不加欄位、不改資料、不重排排程（兩個排程的指令本來就是呼叫這兩支函式）。
-- 前置：20261130160000（這兩支函式的現行版本）、20261203100000（formed_at、leave_requests）。
--
-- 為什麼要有這個檔（審閱清單 2026-11-30 補記的那一項）：
--   2026-11-30 的 #46 讓兩個排程「有東西要處理才打網站」，判斷寫在兩支函式裡，
--   條件是照「當時的路由」寫的。第 2 階段的路由會多處理兩種情況，判斷要一起放寬，否則會漏打：
--
--   1. group_auto_cancel_due()（人數不足自動取消，每 5 分鐘）
--      現在：只看 48 小時內開課的團體課時段。
--      之後：拿掉 48 小時（取消期限設超過 48 小時的服務也要處理），並只看「還沒成過班」的時段
--            ——跟 auto_cancel_unformed_slots() 挑時段的條件一致（時間各放寬 5 分鐘）。
--            成過班的時段不會再被自動取消，所以不必為它們打網站。
--
--   2. checkin_reminder_due()（簽到提醒，每分鐘）
--      現在：有「已確認、未簽到、3 小時 5 分內開課」的預約就打。
--      之後：多一個條件——有審核中的請假申請，而且那堂課已經進入「提醒提前量」之內（含已開課）。
--            路由會多做兩件事：開課時自動不同意（expire_leave_requests）、第二次提醒
--            （leave_requests_due_reminder）。
--            平常這種情況原本的條件就涵蓋得到（審核中的申請一定掛在已確認、未簽到的預約上）；
--            多這一條是保險：提醒提前量日後若調到 3 小時以上，或預約先被標成未出席而申請還沒處理，
--            都不會漏。
--
-- 與程式上線的先後：不拘，可以提前執行（要在 20261203100000 之後）。
--   舊程式配新判斷：頂多多打幾次網站，舊路由自己會判斷沒事可做。
--   新程式配舊判斷：48 小時以外該取消的時段會晚處理——所以最晚要跟新版程式同一次上線。
--   兩支函式出任何錯都回「是」（照舊打網站），最壞情況等於 #46 之前的行為，不會漏發。
--
-- ★ 兩支函式仍然是「排程路由會處理什麼」的摘要。路由再多處理一種情況時要一起改：
--     src/app/api/cron/checkin-reminder/route.ts
--     src/app/api/cron/auto-cancel-group-class/route.ts
--
-- 執行後驗證（唯讀）：
--   select public.checkin_reminder_due(), public.group_auto_cancel_due();   -- 各回 true 或 false，不報錯
--   select jobname, command from cron.job where jobname in ('checkin-reminder', 'auto-cancel-group-class');
--     -- 2 筆，內容與執行前相同（這個檔不動排程）
--
-- 還原：重新執行 20261130160000_cron_gate_and_cleanup.sql 的第 1、2 段（兩支函式的原定義）。
-- ============================================================================

-- ---------- 1. 簽到提醒：這一輪有沒有東西要處理 ----------
create or replace function public.checkin_reminder_due()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_lead_hours int;
begin
  -- 原本的條件：已確認、未簽到，開課時間 ≤ 現在＋3 小時 5 分，且下課時間 ≥ 現在－30 天 5 分
  if exists (
    select 1
      from public.bookings b
      join public.availability_slots s on s.id = b.slot_id
     where b.status = 'confirmed'
       and b.checked_in_at is null
       and s.start_at <= now() + interval '3 hours 5 minutes'
       and s.end_at >= now() - interval '30 days 5 minutes'
  ) then
    return true;
  end if;

  -- 第 2 階段新增：審核中的請假申請，那堂課已進入提醒提前量之內（含已開課）
  --   已開課的 → 路由會把它改成不同意，之後就不再符合。
  --   提醒提前量取自平台設定（直接讀表，不依賴 20261203100200 的函式，所以這個檔可以比它早執行）；
  --   讀不到就回 true（照舊打網站），不用寫死的數字頂替。
  select (ps.value #>> '{}')::int into v_lead_hours
    from public.platform_settings ps
   where ps.key = 'reminder_lead_hours';
  if v_lead_hours is null then
    return true;
  end if;

  return exists (
    select 1
      from public.leave_requests lr
      join public.bookings b on b.id = lr.booking_id
      join public.availability_slots s on s.id = b.slot_id
     where lr.status = 'pending'
       and s.start_at <= now() + v_lead_hours * interval '1 hour' + interval '5 minutes'
  );
exception when others then
  return true;
end;
$$;

comment on function public.checkin_reminder_due() is
  '排程 checkin-reminder 用：這一輪有沒有東西要處理（簽到提醒、標未出席、請假申請逾時與第二次提醒）。出錯一律回 true（照舊打網站）。路由多處理一種情況時要一起改。';

revoke execute on function public.checkin_reminder_due() from public, anon, authenticated;

-- ---------- 2. 團體課自動取消：這一輪有沒有東西要處理 ----------
-- 與 auto_cancel_unformed_slots() 挑時段的條件一致（時間各放寬 5 分鐘）：
-- 未關閉、還沒成過班、團體課（開班人數 ≥ 2）、還沒開課、已過「開課時間－取消期限時數」。
create or replace function public.group_auto_cancel_due()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return exists (
    select 1
      from public.availability_slots s
      join public.services sv on sv.id = s.service_id
     where s.status <> 'cancelled'
       and s.formed_at is null
       and sv.min_attendance >= 2
       and s.start_at >= now() - interval '5 minutes'
       and s.start_at - sv.cancel_deadline_hours * interval '1 hour'
           <= now() + interval '5 minutes'
  );
exception when others then
  return true;
end;
$$;

comment on function public.group_auto_cancel_due() is
  '排程 auto-cancel-group-class 用：這一輪有沒有「到了取消期限仍未成班」的團體課時段。出錯一律回 true（照舊打網站）。路由多處理一種情況時要一起改。';

revoke execute on function public.group_auto_cancel_due() from public, anon, authenticated;
