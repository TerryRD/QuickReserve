-- ============================================================================
-- 排程：沒有要處理的就不打網站＋每日清排程紀錄
-- 可重複執行。不加資料表、不加欄位、不改資料。整份可一次貼進 SQL Editor（沒有不能放在交易裡的語句）。
-- 做法說明：dispatch/audits/2026-11-30-QR-W42-排程優化做法.md
--
-- 白話說明：
--   1. 新增兩個只回「是／否」的函式，回答「這一輪有沒有東西要處理」。
--   2. 兩個既有排程（頻率不變）改成：函式回「是」才打網站。
--      函式內部出任何錯都回「是」（照舊打網站），所以最壞情況等於原本的行為，不會漏發。
--      時間邊界都比路由多抓 5 分鐘，吸收資料庫與網站主機的時鐘差與請求延遲。
--   3. 每日清排程紀錄（cron.job_run_details 只留 7 天）。
--      terry 2026-11-30 15:05 已手動建立這個排程（當時的條件只看 end_time）。
--      這裡把它寫進版控，並把條件改成 coalesce(end_time, start_time)：
--      沒有結束時間的失敗紀錄（例如啟動逾時）改看開始時間，一樣清得到。
--
-- ★ 兩個函式是「排程路由會處理什麼」的摘要。路由多處理一種情況時要一起改，否則會漏打：
--     src/app/api/cron/checkin-reminder/route.ts
--     src/app/api/cron/auto-cancel-group-class/route.ts
--
-- 與程式上線的先後：不拘。舊程式配新排程、新程式配舊排程都正常（兩邊互不依賴）。
--
-- 執行後驗證（唯讀）：
--   select jobname, schedule, command from cron.job order by jobid;
--     -- 3 筆；前兩筆的 command 結尾有 where public.…_due()，第三筆含 coalesce(end_time, start_time)
--   select public.checkin_reminder_due(), public.group_auto_cancel_due();   -- 各回 true 或 false，不報錯
--
-- 還原：
--   用 20260613100200_checkin_reminder_cron.sql 與 20261125100000_booking_guard_fixes.sql（第 3 段）
--   的原語句，同名再排一次（就是拿掉 where 那一行），然後：
--   drop function if exists public.checkin_reminder_due();
--   drop function if exists public.group_auto_cancel_due();
-- ============================================================================

-- ---------- 1. 簽到提醒：這一輪有沒有東西要處理 ----------
-- 涵蓋路由的全部工作：
--   課前「記得簽到」      開課前最多 180 分鐘（tenants.checkin_reminder_minutes 上限）
--   開課後「尚未簽到」    開課後 120 分鐘內（學員、教練、Owner）
--   課後標「未出席」      下課時間在 30 天內（mark_no_show_bookings 的預設回溯）
-- 條件比路由寬：已確認、未簽到，開課時間 ≤ 現在＋3 小時 5 分，且下課時間 ≥ 現在－30 天 5 分。
-- 預約簽到或被標成未出席後就不再符合，不會一直回 true。
create or replace function public.checkin_reminder_due()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return exists (
    select 1
      from public.bookings b
      join public.availability_slots s on s.id = b.slot_id
     where b.status = 'confirmed'
       and b.checked_in_at is null
       and s.start_at <= now() + interval '3 hours 5 minutes'
       and s.end_at >= now() - interval '30 days 5 minutes'
  );
exception when others then
  return true;
end;
$$;

comment on function public.checkin_reminder_due() is
  '排程 checkin-reminder 用：這一輪有沒有東西要處理。出錯一律回 true（照舊打網站）。路由多處理一種情況時要一起改。';

revoke execute on function public.checkin_reminder_due() from public, anon, authenticated;

-- ---------- 2. 團體課自動取消：這一輪有沒有東西要處理 ----------
-- 與路由相同的條件（各放寬 5 分鐘）：未取消的時段、團體課（最低開班人數 > 1）、
-- 48 小時內開課、已過取消期限。「人數是否不足」仍由路由判斷，這裡不重複那條規則。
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
       and sv.min_attendance > 1
       and s.start_at >= now() - interval '5 minutes'
       and s.start_at < now() + interval '48 hours 5 minutes'
       and s.start_at - sv.cancel_deadline_hours * interval '1 hour'
           <= now() + interval '5 minutes'
  );
exception when others then
  return true;
end;
$$;

comment on function public.group_auto_cancel_due() is
  '排程 auto-cancel-group-class 用：這一輪有沒有東西要處理。出錯一律回 true（照舊打網站）。路由多處理一種情況時要一起改。';

revoke execute on function public.group_auto_cancel_due() from public, anon, authenticated;

-- ---------- 3. 排程：有東西要處理才打網站（頻率不變） ----------
-- 同名再排一次＝更新既有排程，不會多一個。
select cron.schedule(
  'checkin-reminder',
  '* * * * *',
  $$
  select net.http_get(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_base_url')
           || '/api/cron/checkin-reminder',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    timeout_milliseconds := 5000
  )
  where public.checkin_reminder_due();
  $$
);

select cron.schedule(
  'auto-cancel-group-class',
  '*/5 * * * *',
  $$
  select net.http_get(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_base_url')
           || '/api/cron/auto-cancel-group-class',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    timeout_milliseconds := 10000
  )
  where public.group_auto_cancel_due();
  $$
);

-- ---------- 4. 每日清排程紀錄（每天台北 11:17；只留 7 天） ----------
select cron.schedule(
  'cleanup-cron-history',
  '17 3 * * *',
  $$delete from cron.job_run_details where coalesce(end_time, start_time) < now() - interval '7 days'$$
);
