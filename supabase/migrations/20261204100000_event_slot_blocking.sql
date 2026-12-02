-- ============================================================================
-- 活動擋住同時間的時段（規格 §13.1、§15.2；影響清單 docs/superpowers/plans/2026-12-02-event-signup-slot-blocking-impact.md 做法二）
-- 【尚未執行；上線（dev → master）時由 terry 執行，跟新程式同一次上線】可重複執行。
--
-- ★ 這個檔會動到兩個既有的東西（其餘全部是新增）：
--   1. 預約表 public.bookings 多一個「新增前」的 trigger（bookings_block_event_slots）。
--   2. 既有函式 public.public_bookable_slots 重新定義：原本的內容一字不改，只在 where 最後多一個條件
--      「and not public.slot_blocked_by_event(s.id)」（與一行說明註解）。
--      參數、回傳欄位、security definer、說明、權限都與原本相同。
--      原本的定義在 20261126110000_group_slot_visibility_functions.sql 第 57～96 行。
--   現行的預約與改期函式（book_with_purchase、reschedule_booking、第 2 階段的 reschedule_booking_core、
--   請假同意改期）一行都不改：它們建立預約最後都是「在預約表新增一筆」，由上面的 trigger 統一擋。
--
-- 白話說明：
--   規則：活動是「開放報名」或「停止報名」、而且還沒結束時，帶活動的教練名下、時間與活動有任何重疊的時段，
--   學員不可以預約、不可以改期進去。已經有人預約的不動（不取消、不通知）。
--   活動取消或結束後立刻恢復（查詢當下判斷，不改時段的資料）。
--   1. 新函式 slot_blocked_by_event(時段 id)：這個時段現在有沒有被活動擋住，只回是／否，不透露是哪一場活動。
--      條件與程式版 src/lib/events/slot-blocking.ts 的 slotBlockedByEvent 相同（改一邊要一起改另一邊）：
--        時段的教練在活動的帶活動教練名單裡、同一個教練團隊、活動狀態是開放報名或停止報名、
--        活動結束時間 > 現在（剛好等於＝已結束，不擋）、
--        時段開始 < 活動結束 而且 時段結束 > 活動開始（頭尾剛好相接不算重疊）。
--      時段不存在回「否」。沒登入的人、登入者、後端身分都可以呼叫（與 public_bookable_slots 開放範圍一致；
--      預約確認頁要用它判斷要不要顯示表單）。
--   2. events 加一個索引（帶活動的教練，只含開放報名、停止報名的活動），讓上面的查詢用得到。
--   3. 預約表的 trigger：新增一筆「待確認」或「已確認」的預約，而且那個時段被活動擋住 → 拒絕，
--      錯誤代碼 SLOT_EVENT_BLOCKED（畫面訊息：「這個時間有活動，不能預約」）。
--      不論誰寫入都檢查（含後端身分、資料庫管理連線、所有預約與改期函式）。
--      只擋「待確認、已確認」：這兩種是會讓學員實際去上課、會佔名額的狀態（slot_active_count 也只算這兩種）。
--      已取消的不擋；已上課（completed）、未出席（no_show）是課後的結果，只有補資料時才會直接新增，不擋。
--      只在新增時檢查：目前沒有任何函式會把既有預約的時段改掉（改期是取消舊的、新增一筆），
--      登入者也不能直接改預約表（20261126100400_bfv2_p1_guards.sql）。
--   4. public_bookable_slots（公開頁列出可預約時段）多一個條件：被活動擋住的時段不列出。
--
-- 前置（要先執行過）：
--   20261126110000_group_slot_visibility_functions.sql（public_bookable_slots、slot_taken_count；正式庫已有）
--   20261202100000_event_signup.sql（events 表）
--   與第 2 階段（20261203100*）誰先誰後都可以：trigger 掛在預約表上，第 1、2 階段的函式都會經過它。
--
-- 與程式上線的先後：跟新程式同一次上線，不要提前執行。
--   SQL 先執行、程式還是舊版時：功能照常，只是學員被擋時舊程式不認得 SLOT_EVENT_BLOCKED，
--   會顯示通用的「操作失敗，請稍後再試」。沒有任何活動的教練團隊完全不受影響。
--   程式先上線、SQL 還沒執行時：不會壞（新程式只是多認得一個錯誤代碼、多清幾次快取）。
--
-- 執行前先確認（唯讀）：
--   select proname from pg_proc
--    where pronamespace = 'public'::regnamespace
--      and proname in ('slot_blocked_by_event', 'bookings_block_event_slots');
--   -- 預期 0 列（名稱沒被用掉）；重跑本檔時會是 2 列，也沒關係
--   select tgname from pg_trigger where tgrelid = 'public.bookings'::regclass and not tgisinternal;
--   -- 預期 bookings_set_updated_at、bookings_fill_cancel_deadline（本檔會多一個 bookings_block_event_slots）
--   select to_regclass('public.events') is not null;   -- 預期 true（活動報名主檔已執行）
--
-- 執行後驗證（唯讀）：
--   select tgname, tgenabled from pg_trigger
--    where tgrelid = 'public.bookings'::regclass and tgname = 'bookings_block_event_slots';   -- 1 列，O
--   select has_function_privilege('anon', 'public.slot_blocked_by_event(uuid)', 'execute');           -- true
--   select has_function_privilege('authenticated', 'public.bookings_block_event_slots()', 'execute'); -- false
--   select pg_get_functiondef('public.public_bookable_slots(uuid,uuid,timestamptz,timestamptz)'::regprocedure)
--     like '%slot_blocked_by_event%';                                                                -- true
--   select public.slot_blocked_by_event('00000000-0000-0000-0000-000000000000');                     -- false
--   select indexname from pg_indexes where indexname = 'events_host_members_blocking_idx';           -- 1 列
--
-- 還原（照順序整段執行；執行後被活動擋住的時段又可以預約、公開頁又會列出）：
--   程式不用退版：新程式認得的錯誤代碼不會再出現，多清快取也無害。
-- ↓↓↓ 還原語法開始 ↓↓↓
--   drop trigger if exists bookings_block_event_slots on public.bookings;
--   drop function if exists public.bookings_block_event_slots();
--
--   create or replace function public.public_bookable_slots(
--     p_tenant_id uuid,
--     p_service_id uuid,
--     p_from timestamptz,
--     p_to timestamptz
--   )
--   returns table (
--     id uuid,
--     start_at timestamptz,
--     end_at timestamptz,
--     max_capacity int,
--     taken int
--   )
--   language sql
--   stable
--   security definer
--   set search_path = public
--   as $$
--     select s.id, s.start_at, s.end_at, sv.max_capacity, public.slot_taken_count(s.id) as taken
--       from public.availability_slots s
--       join public.services sv on sv.id = s.service_id
--       join public.tenants t on t.id = s.tenant_id
--      where s.tenant_id = p_tenant_id
--        and s.service_id = p_service_id
--        and t.status = 'active'
--        and s.status in ('available', 'pending')
--        and s.start_at >= p_from
--        -- 一次最多查 62 天（月曆格 42 天），避免被拿來整批撈資料
--        and s.start_at < least(p_to, p_from + interval '62 days')
--        and s.start_at > now()
--        and public.slot_taken_count(s.id) < sv.max_capacity
--      order by s.start_at;
--   $$;
--
--   comment on function public.public_bookable_slots(uuid, uuid, timestamptz, timestamptz) is
--     '公開頁用：某教練某服務在一段時間內還能預約的時段與已佔名額。不回傳任何學員資料。';
--
--   revoke execute on function public.public_bookable_slots(uuid, uuid, timestamptz, timestamptz) from public;
--   grant execute on function public.public_bookable_slots(uuid, uuid, timestamptz, timestamptz)
--     to anon, authenticated;
--
--   drop function if exists public.slot_blocked_by_event(uuid);
--   drop index if exists public.events_host_members_blocking_idx;
-- ↑↑↑ 還原語法結束 ↑↑↑
-- ============================================================================


-- ---------- 1. 判斷函式：這個時段現在有沒有被活動擋住 ----------
create or replace function public.slot_blocked_by_event(p_slot_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select exists (
      select 1
        from public.events e
       where e.tenant_id = s.tenant_id
         -- 寫成 @> 才用得到 events_host_members_blocking_idx
         and e.host_member_ids @> array[s.member_id]
         and e.status in ('open', 'closed')
         -- 結束時間剛好等於現在＝已經結束，不擋
         and e.end_at > now()
         -- 頭尾剛好相接不算重疊
         and s.start_at < e.end_at
         and s.end_at > e.start_at
    )
      from public.availability_slots s
     where s.id = p_slot_id
  ), false);
$$;

comment on function public.slot_blocked_by_event(uuid) is
  '這個時段現在有沒有被活動擋住（規格 §13.1）：時段的教練帶的、開放報名或停止報名、還沒結束、時間重疊的活動。只回是／否，不透露是哪一場。時段不存在回 false。規則與 src/lib/events/slot-blocking.ts 相同。';

-- 公開頁（沒登入）、預約確認頁（登入學員）、伺服器（後端身分）都會問
revoke execute on function public.slot_blocked_by_event(uuid) from public;
grant execute on function public.slot_blocked_by_event(uuid) to anon, authenticated, service_role;


-- ---------- 2. events 的索引：找「帶活動的教練包含某人、會擋時段」的活動 ----------
create index if not exists events_host_members_blocking_idx
  on public.events using gin (host_member_ids)
  where status in ('open', 'closed');


-- ---------- 3. 預約表：新增前檢查（不論誰寫入） ----------
create or replace function public.bookings_block_event_slots()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- 只擋會讓學員實際去上課的狀態；已取消（以及課後才有的已上課、未出席）不擋
  if new.status in ('pending', 'confirmed') and public.slot_blocked_by_event(new.slot_id) then
    raise exception 'SLOT_EVENT_BLOCKED' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

comment on function public.bookings_block_event_slots() is
  '預約表新增前的檢查：時段被活動擋住時，不可新增待確認或已確認的預約（SLOT_EVENT_BLOCKED）。';

revoke execute on function public.bookings_block_event_slots() from public, anon, authenticated;

drop trigger if exists bookings_block_event_slots on public.bookings;
create trigger bookings_block_event_slots
  before insert on public.bookings
  for each row execute function public.bookings_block_event_slots();


-- ---------- 4. 公開頁查詢：被活動擋住的時段不列出 ----------
-- 原定義：20261126110000_group_slot_visibility_functions.sql 第 57～96 行。只多最後一個條件，其餘一字不改。
create or replace function public.public_bookable_slots(
  p_tenant_id uuid,
  p_service_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
returns table (
  id uuid,
  start_at timestamptz,
  end_at timestamptz,
  max_capacity int,
  taken int
)
language sql
stable
security definer
set search_path = public
as $$
  select s.id, s.start_at, s.end_at, sv.max_capacity, public.slot_taken_count(s.id) as taken
    from public.availability_slots s
    join public.services sv on sv.id = s.service_id
    join public.tenants t on t.id = s.tenant_id
   where s.tenant_id = p_tenant_id
     and s.service_id = p_service_id
     and t.status = 'active'
     and s.status in ('available', 'pending')
     and s.start_at >= p_from
     -- 一次最多查 62 天（月曆格 42 天），避免被拿來整批撈資料
     and s.start_at < least(p_to, p_from + interval '62 days')
     and s.start_at > now()
     and public.slot_taken_count(s.id) < sv.max_capacity
     -- 活動擋住的時段不列出（20261204100000_event_slot_blocking.sql）
     and not public.slot_blocked_by_event(s.id)
   order by s.start_at;
$$;

comment on function public.public_bookable_slots(uuid, uuid, timestamptz, timestamptz) is
  '公開頁用：某教練某服務在一段時間內還能預約的時段與已佔名額。不回傳任何學員資料。';

revoke execute on function public.public_bookable_slots(uuid, uuid, timestamptz, timestamptz) from public;
grant execute on function public.public_bookable_slots(uuid, uuid, timestamptz, timestamptz)
  to anon, authenticated;
