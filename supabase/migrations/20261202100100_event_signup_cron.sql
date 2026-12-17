-- ============================================================================
-- 活動報名：既有的每日工作 cleanup-cron-history 多做一件事（呼叫 event_daily_cleanup）
--
-- 【尚未執行；上線（dev → master）時由 terry 執行】
-- ★ 這是活動報名唯一動到既有東西的地方：把現有的每日工作 cleanup-cron-history 同名重排一次，
--   清完排程紀錄後多呼叫 public.event_daily_cleanup()。
--   時間（每天台北 11:17，也就是 17 3 * * * UTC）與頻率都不變；排程數量維持 3 個，不會多一個。
-- 要在 20261202100000_event_signup.sql 之後執行（那個檔建立 event_daily_cleanup）。
-- 可重複執行（同名重排＝更新，不會多一個工作）。
--
-- 規格：docs/superpowers/specs/2026-11-30-event-signup-design.md §3.3、§10.3、§12.1、§19 #9
--
-- 為什麼掛在這個工作：terry 指定不增加排程；這個工作本來就是每天一次的資料庫內清理，不打網站。
--   event_daily_cleanup 內部出任何錯都只記警告、不往外丟，所以不會連累原本的清排程紀錄。
--
-- 要請 terry 留意：
--   - event_daily_cleanup 會把活動結束滿 90 天的報名資料「真的刪除」，刪了救不回來。
--   - pg_cron 一個工作放兩句指令（用分號隔開）的寫法沒有實測過（本機驗證環境沒有 pg_cron，
--     cron.schedule 是用空殼代替的）。執行後請用下面的驗證查詢確認。
--
-- 執行前先確認：
--   select jobname, schedule, command from cron.job order by jobid;
--   -- 預期 3 筆，其中 cleanup-cron-history 的 command 只有一句 delete
--   select proname from pg_proc
--    where pronamespace = 'public'::regnamespace and proname = 'event_daily_cleanup';
--   -- 預期 1 列（20261202100000_event_signup.sql 已執行）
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
-- 還原（改回只清排程紀錄）：
--   select cron.schedule(
--     'cleanup-cron-history', '17 3 * * *',
--     $$delete from cron.job_run_details where coalesce(end_time, start_time) < now() - interval '7 days'$$
--   );
-- ============================================================================

select cron.schedule(
  'cleanup-cron-history',
  '17 3 * * *',
  $$
  delete from cron.job_run_details where coalesce(end_time, start_time) < now() - interval '7 days';
  select public.event_daily_cleanup();
  $$
);
