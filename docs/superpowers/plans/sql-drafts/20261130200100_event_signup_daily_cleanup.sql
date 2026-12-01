-- ============================================================================
-- 活動報名：每日整理（逾期釋出改狀態＋活動結束 90 天刪除報名個資）
--
-- 【草稿，尚未在任何正式或測試資料庫執行；需 terry 同意後由 terry 執行】
-- 語法檢查：2026-12-01 已在本機的記憶體版 Postgres（PGlite，不連任何真實資料庫）連跑兩次通過，
--   並實際呼叫過 event_daily_cleanup()（逾期改狀態、滿 90 天刪除並留統計）。
--   pg_cron 在那個環境沒有，cron.schedule 是用空殼代替的——「一個工作放兩句指令」仍然沒有實測。
-- 可重複執行。要先執行 20261130200000_event_signup_tables.sql。
--
-- 規格：docs/superpowers/specs/2026-11-30-event-signup-design.md §3.3、§12.1、§19 #8、#9
--
-- 這個檔做了什麼（白話）：
--   1. 新增函式 event_daily_cleanup()，做兩件事：
--      a. 把全部活動裡「待付款而且保留期限已過」的報名改成「逾期釋出」。
--         （terry 2026-12-01 問的「資料庫的資料還是要更新吧」——平常由報名、打開報名連結、
--           教練開名單時順手改；這裡是保底，整天沒人碰的活動最晚隔天也會改好。
--           名額本身不靠這一步，算名額時過期的本來就不算。）
--      b. 活動結束滿 90 天（已取消的從取消時間起算）：先把統計存到 events.purge_summary，
--         再刪除那場活動全部的報名資料（姓名、電話、回答、末 5 碼、報名連結）。
--   2. ★ 動到既有的東西：把現有的每日工作 cleanup-cron-history 同名重排一次，
--      清完排程紀錄後多呼叫 event_daily_cleanup()。
--      時間（每天台北 11:17）與頻率都不變；排程數量維持 3 個，不會多一個。
--
-- 為什麼掛在這個工作：terry 指定不增加排程；這個工作本來就是每天一次的資料庫內清理，
--   不打網站。函式內部出任何錯都只記警告、不往外丟，所以不會連累原本的清排程紀錄。
--
-- 要請 terry 留意：
--   - b 會「真的刪除資料」，刪了救不回來。教練要留存請在期限前匯出（名單頁會在前 14 天提醒）。
--   - pg_cron 的一個工作裡放兩句指令（用分號隔開）的寫法，我沒有在這個專案實際跑過，
--     執行後請用下面的驗證確認。
--
-- 與程式上線的先後：不拘。還沒有任何活動時，這個函式什麼都不做。
--
-- 執行前先確認：
--   select jobname, schedule, command from cron.job order by jobid;
--   -- 預期 3 筆，其中 cleanup-cron-history 的 command 只有一句 delete
--
-- 執行後驗證：
--   select jobname, schedule, command from cron.job order by jobid;
--   -- 仍然 3 筆；cleanup-cron-history 的 schedule 仍是 17 3 * * *，command 多了 event_daily_cleanup()
--   select public.event_daily_cleanup();   -- 手動跑一次，不報錯；回傳 { expired: n, purged_events: n }
--   -- 隔天確認這個工作有成功：
--   select status, return_message, start_time from cron.job_run_details
--    where jobid = (select jobid from cron.job where jobname = 'cleanup-cron-history')
--    order by start_time desc limit 3;
--
-- 還原：
--   select cron.schedule(
--     'cleanup-cron-history', '17 3 * * *',
--     $$delete from cron.job_run_details where coalesce(end_time, start_time) < now() - interval '7 days'$$
--   );
--   drop function if exists public.event_daily_cleanup();
-- ============================================================================


-- ---------- 1. 每日整理 ----------

create or replace function public.event_daily_cleanup()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expired int := 0;
  v_purged  int := 0;
  v_event   record;
begin
  -- a. 過期的待付款 → 逾期釋出
  update public.event_signups
     set status = 'expired'
   where status = 'awaiting_transfer'
     and hold_expires_at <= now();
  get diagnostics v_expired = row_count;

  -- b. 活動結束（或取消）滿 90 天：留統計、刪報名
  for v_event in
    select id
      from public.events
     where signups_purged_at is null
       and status <> 'draft'
       and (case when status = 'cancelled' then cancelled_at else end_at end)
           < now() - interval '90 days'
     for update skip locked
  loop
    update public.events e
       set signups_purged_at = now(),
           purge_summary = (
             select jsonb_build_object(
               'signups_active',  count(*) filter (where s.status in ('registered', 'transfer_reported', 'paid', 'awaiting_transfer')),
               'people_active',   coalesce(sum(s.headcount) filter (where s.status in ('registered', 'transfer_reported', 'paid', 'awaiting_transfer')), 0),
               'paid_count',      count(*) filter (where s.status = 'paid'),
               'paid_amount',     coalesce(sum(s.amount) filter (where s.status = 'paid'), 0),
               'waitlisted',      count(*) filter (where s.status = 'waitlisted'),
               'expired',         count(*) filter (where s.status = 'expired'),
               'cancelled',       count(*) filter (where s.status = 'cancelled'),
               'refunded',        count(*) filter (where s.refund_state = 'refunded'),
               'not_refunded',    count(*) filter (where s.refund_state = 'not_refunded'),
               'refund_pending',  count(*) filter (where s.refund_state = 'pending')
             )
               from public.event_signups s
              where s.event_id = e.id
           )
     where e.id = v_event.id;

    delete from public.event_signups where event_id = v_event.id;
    v_purged := v_purged + 1;
  end loop;

  return jsonb_build_object('expired', v_expired, 'purged_events', v_purged);
exception when others then
  -- 不往外丟：同一個每日工作裡原本的清排程紀錄不能被這裡連累
  raise warning 'event_daily_cleanup failed: %', sqlerrm;
  return jsonb_build_object('error', true);
end;
$$;

comment on function public.event_daily_cleanup() is
  '活動報名的每日整理：過期的待付款改成逾期釋出；活動結束滿 90 天刪除報名個資並留下統計。由每日工作 cleanup-cron-history 呼叫。';

revoke execute on function public.event_daily_cleanup() from public, anon, authenticated;


-- ---------- 2. 既有的每日工作多做一件事（同名再排一次＝更新，不會多一個） ----------

select cron.schedule(
  'cleanup-cron-history',
  '17 3 * * *',
  $$
  delete from cron.job_run_details where coalesce(end_time, start_time) < now() - interval '7 days';
  select public.event_daily_cleanup();
  $$
);
