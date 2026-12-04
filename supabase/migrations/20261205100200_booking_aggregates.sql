-- ============================================================================
-- 學員頁與每週摘要改由資料庫加總（不再把整個團隊／全平台的預約讀回程式裡數）
-- 【尚未執行；terry 同意後由 terry 執行】可重複執行。
-- 可以在新程式之前任何時候執行（不能比程式晚；理由見下面「與程式上線的先後」）。
-- 只新增 4 支唯讀函式：不加資料表、不加欄位、不加索引、不改資料、不動既有函式、排程與讀取規則。
-- 前置：沒有（只用到 bookings、availability_slots、services、tenant_members
--       與既有的 current_user_tenant_ids()、is_platform_admin()），跟第 2 階段的其他 SQL 沒有先後關係。
--
-- 依據：terry 2026-12-03 看板 3-1（同意 QR-C 的資料庫加總設計，dispatch audits/2026-12-03-QR-預約分頁與加總設計.md 第二節）
--       與 2-2（每週摘要「下週時段數」只算在職成員）。
--
-- 背景：資料庫一次最多回 1000 筆（supabase/config.toml max_rows），超過時不報錯、只回前 1000 筆。
--   學員頁把整個團隊的預約讀回程式數、每週摘要把全平台下週的預約與時段讀回程式數，筆數一多就靜默少算。
--   改成資料庫直接加總，回傳「一人一列」，筆數從「所有預約」降成「有預約的人數」。
--
-- 這個檔做了什麼（白話）：
--   1. tenant_customer_booking_stats(團隊)：學員頁每位學員的「預約數」與「最後上課時間」。
--        預約數＝這位學員在這個團隊的所有預約（待確認、已確認、已完成、已取消、未出席全算）。
--        最後上課時間＝所有預約裡最晚的上課時間（含未來、含已取消）；讀不到時段時用預約建立時間。
--        （與 2026-12-03 src/app/(tenant)/customers/page.tsx 的算法完全相同）
--   2. tenant_customer_recent_bookings(團隊, 筆數, 學員＝可不傳)：每位學員最近 N 筆預約（含已取消），
--        依上課時間新到舊（讀不到時段用建立時間），同值依建立時間、再依預約 id。給學員頁抽屜的「近期預約」。
--   3. weekly_summary_customer_counts(下週一 00:00)：每位學員下週（7×24 小時）待確認＋已確認的預約數。
--   4. weekly_summary_member_counts(下週一 00:00)：每位教練（以登入帳號算）下週沒取消的時段數，含沒人約的時段；
--        只算在職成員（已移除、邀請中的不算；terry 2026-12-03 看板 2-2）。
--   1、2 只有這個團隊的在職成員（Owner、在職助教）與平台管理員可以呼叫，其他人 NOT_ALLOWED（42501）；
--     照呼叫者自己的讀取規則讀資料（security invoker），看得到的不會比直接讀表更多。
--   3、4 只給伺服器的後端身分（service_role）呼叫。
--   參數不合法（筆數小於 1、下週一沒傳）→ INVALID_ARGUMENT（P0001，新代碼，只有程式會碰到，不顯示給使用者）。
--
-- 與程式上線的先後：要在新程式合併之前執行（可以比程式早，不能比程式晚）。
--   舊程式不呼叫這 4 支函式，提早執行沒有任何影響。
--   新程式的學員頁與每週摘要會呼叫它們，讀不到就顯示讀取失敗（排程回錯誤、不發摘要），不會當成 0。
--
-- 執行前先確認（唯讀）：
--   select to_regprocedure('public.current_user_tenant_ids()') is not null,
--          to_regprocedure('public.is_platform_admin()') is not null;          -- 預期 true, true
--   select proname from pg_proc
--    where pronamespace = 'public'::regnamespace
--      and proname in ('tenant_customer_booking_stats', 'tenant_customer_recent_bookings',
--                      'weekly_summary_customer_counts', 'weekly_summary_member_counts');
--   -- 預期 0 列；重跑本檔時會是 4 列，也沒關係
--
-- 執行後驗證（唯讀）：
--   select proname, prosecdef from pg_proc
--    where pronamespace = 'public'::regnamespace
--      and proname in ('tenant_customer_booking_stats', 'tenant_customer_recent_bookings',
--                      'weekly_summary_customer_counts', 'weekly_summary_member_counts')
--    order by proname;
--   -- 預期 4 列：tenant_customer_* 兩支 false（invoker）、weekly_summary_* 兩支 true（definer）
--   select has_function_privilege('authenticated', 'public.tenant_customer_booking_stats(uuid)', 'execute');              -- true
--   select has_function_privilege('anon',          'public.tenant_customer_booking_stats(uuid)', 'execute');              -- false
--   select has_function_privilege('authenticated', 'public.tenant_customer_recent_bookings(uuid, int, uuid)', 'execute'); -- true
--   select has_function_privilege('anon',          'public.tenant_customer_recent_bookings(uuid, int, uuid)', 'execute'); -- false
--   select has_function_privilege('authenticated', 'public.weekly_summary_customer_counts(timestamptz)', 'execute');      -- false
--   select has_function_privilege('service_role',  'public.weekly_summary_customer_counts(timestamptz)', 'execute');      -- true
--   select has_function_privilege('authenticated', 'public.weekly_summary_member_counts(timestamptz)', 'execute');        -- false
--   select has_function_privilege('service_role',  'public.weekly_summary_member_counts(timestamptz)', 'execute');        -- true
--   數字對帳（begin … rollback，不改資料）見上線檢查表（dispatch audits/2026-12-02-QR-上線檢查表.md）Ⓕ。
--
-- 重跑注意：回傳欄位若之後要改，create or replace 會失敗，要先執行下面的還原再重跑。
--
-- 還原（照順序整段執行；還沒有程式呼叫時直接還原即可，新程式已上線則要先退版程式，
--   否則學員頁與每週摘要會顯示讀取失敗）：
-- ↓↓↓ 還原語法開始 ↓↓↓
--   drop function if exists public.weekly_summary_member_counts(timestamptz);
--   drop function if exists public.weekly_summary_customer_counts(timestamptz);
--   drop function if exists public.tenant_customer_recent_bookings(uuid, int, uuid);
--   drop function if exists public.tenant_customer_booking_stats(uuid);
-- ↑↑↑ 還原語法結束 ↑↑↑
-- ============================================================================


-- ---------- 1. 學員頁：每位學員的預約數、最後上課時間 ----------
create or replace function public.tenant_customer_booking_stats(p_tenant_id uuid)
returns table (customer_id uuid, total_bookings int, last_seen_at timestamptz)
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  -- 與 team_pending_leave_booking_ids 相同：在職成員（current_user_tenant_ids）或平台管理員；
  -- 用 exists 而不是 in：p_tenant_id 傳空值時 in 會得到空值、不會擋，exists 得到 false 一樣擋下。
  if not (
    exists (select 1 from current_user_tenant_ids() t where t = p_tenant_id)
    or is_platform_admin()
  ) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;

  -- security invoker：底下的讀取照呼叫者自己的讀取規則（bookings_select、slots_select），
  -- 讀不到的預約不會被算進來，讀不到的時段就用預約建立時間（與程式嵌入查詢讀到 null 時相同）。
  return query
    select b.customer_id,
           count(*)::int,
           max(coalesce(s.start_at, b.created_at))
      from public.bookings b
      left join public.availability_slots s on s.id = b.slot_id
     where b.tenant_id = p_tenant_id
     group by b.customer_id;
end;
$$;

comment on function public.tenant_customer_booking_stats(uuid) is
  '學員頁用：這個教練團隊每位學員的預約數（所有狀態，含已取消）與最後上課時間（所有預約裡最晚的上課時間，讀不到時段用建立時間）。只有這個團隊的在職成員與平台管理員可以呼叫；照呼叫者自己的讀取規則讀資料。';

revoke execute on function public.tenant_customer_booking_stats(uuid) from public, anon;
grant execute on function public.tenant_customer_booking_stats(uuid) to authenticated;


-- ---------- 2. 學員頁：每位學員最近 N 筆預約 ----------
create or replace function public.tenant_customer_recent_bookings(
  p_tenant_id uuid,
  p_limit int,
  p_customer_id uuid default null
)
returns table (
  customer_id uuid,
  booking_id uuid,
  status text,
  service_name text,
  start_at timestamptz,
  created_at timestamptz,
  rn int
)
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  if not (
    exists (select 1 from current_user_tenant_ids() t where t = p_tenant_id)
    or is_platform_admin()
  ) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;

  if p_limit is null or p_limit < 1 then
    raise exception 'INVALID_ARGUMENT' using errcode = 'P0001';
  end if;

  -- 回傳欄位名稱與資料表欄位同名（plpgsql 會把它們當成變數），所以底下所有欄位都加表別名。
  return query
    select x.customer_id, x.booking_id, x.status, x.service_name, x.start_at, x.created_at, x.rn
      from (
        select b.customer_id,
               b.id           as booking_id,
               b.status::text as status,
               sv.name        as service_name,
               s.start_at,
               b.created_at,
               row_number() over (
                 partition by b.customer_id
                 order by coalesce(s.start_at, b.created_at) desc, b.created_at desc, b.id desc
               )::int         as rn
          from public.bookings b
          left join public.availability_slots s on s.id = b.slot_id
          left join public.services sv on sv.id = b.service_id
         where b.tenant_id = p_tenant_id
           and (p_customer_id is null or b.customer_id = p_customer_id)
      ) x
     where x.rn <= p_limit;
end;
$$;

comment on function public.tenant_customer_recent_bookings(uuid, int, uuid) is
  '學員頁用：這個教練團隊每位學員最近 N 筆預約（所有狀態，含已取消），依上課時間新到舊（讀不到時段用建立時間），同值依建立時間、再依預約 id。可只查一位學員。只有這個團隊的在職成員與平台管理員可以呼叫；照呼叫者自己的讀取規則讀資料。';

revoke execute on function public.tenant_customer_recent_bookings(uuid, int, uuid) from public, anon;
grant execute on function public.tenant_customer_recent_bookings(uuid, int, uuid) to authenticated;


-- ---------- 3. 每週摘要：每位學員下週的預約數 ----------
create or replace function public.weekly_summary_customer_counts(p_week_start timestamptz)
returns table (user_id uuid, booking_count int)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_week_start is null then
    raise exception 'INVALID_ARGUMENT' using errcode = 'P0001';
  end if;

  -- 下週＝[p_week_start, p_week_start + 168 小時)；用 hours 不用 days，不受連線時區影響。
  -- 學員的登入帳號 id 就是 bookings.customer_id（customers.id = auth.uid()）。
  return query
    select b.customer_id, count(*)::int
      from public.bookings b
      join public.availability_slots s on s.id = b.slot_id
     where b.status in ('pending', 'confirmed')
       and s.start_at >= p_week_start
       and s.start_at <  p_week_start + interval '168 hours'
     group by b.customer_id;
end;
$$;

comment on function public.weekly_summary_customer_counts(timestamptz) is
  '排程 weekly-summary 用：每位學員在 [p_week_start, p_week_start + 168 小時) 開課、待確認或已確認的預約數。只給後端身分呼叫。';

revoke execute on function public.weekly_summary_customer_counts(timestamptz) from public, anon, authenticated;
grant execute on function public.weekly_summary_customer_counts(timestamptz) to service_role;


-- ---------- 4. 每週摘要：每位教練下週的時段數 ----------
create or replace function public.weekly_summary_member_counts(p_week_start timestamptz)
returns table (user_id uuid, slot_count int)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_week_start is null then
    raise exception 'INVALID_ARGUMENT' using errcode = 'P0001';
  end if;

  -- 含沒人約的時段；同一帳號多個團隊加總。
  -- 只算在職成員（terry 2026-12-03 看板 2-2）：已移除、邀請中的成員不算；邀請中還沒綁帳號的（user_id 為空）也略過。
  return query
    select m.user_id, count(*)::int
      from public.availability_slots s
      join public.tenant_members m on m.id = s.member_id
     where s.status <> 'cancelled'
       and s.start_at >= p_week_start
       and s.start_at <  p_week_start + interval '168 hours'
       and m.status = 'active'
       and m.user_id is not null
     group by m.user_id;
end;
$$;

comment on function public.weekly_summary_member_counts(timestamptz) is
  '排程 weekly-summary 用：每位在職教練（登入帳號）在 [p_week_start, p_week_start + 168 小時) 沒取消的時段數，含沒人約的時段。只給後端身分呼叫。';

revoke execute on function public.weekly_summary_member_counts(timestamptz) from public, anon, authenticated;
grant execute on function public.weekly_summary_member_counts(timestamptz) to service_role;
