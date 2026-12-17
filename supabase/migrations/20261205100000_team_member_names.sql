-- ============================================================================
-- 同一教練團隊在職成員的名字：給助教在行事曆、預約清單、預約明細看到其他教練是誰
-- 【尚未執行；terry 同意後由 terry 執行】可重複執行。
-- 可以在新程式之前任何時候執行（不能比程式晚；理由見下面「與程式上線的先後」）。
--
-- 依據：terry 2026-12-03 看板第 7 題（助教看其他教練：另做一支查詢，只回同一教練團隊在職成員的編號與顯示名稱）。
--
-- 這個檔做了什麼（白話）：
--   新函式 tenant_team_member_names(教練團隊 id)：回傳這個教練團隊「在職」成員的
--     成員編號、登入帳號編號、身分（owner／staff）、顯示名稱。
--     顯示名稱的取法與程式的 memberDisplayName 相同：成員自己設定的姓名 → 邀請信箱 @ 前段 → 空白。
--     不回傳信箱本身、邀請連結、狀態等其他欄位。
--   只有這個教練團隊的在職成員（Owner、助教）可以呼叫；別的教練團隊、學員、已移除的成員、
--     平台管理者（不是成員）→ NOT_ALLOWED（42501）。沒登入的人不能呼叫。
--   為什麼要另做一支：成員表 tenant_members 的讀取規則只讓助教讀到自己那一列
--     （20260522040000_advisor_phase1_and_2.sql 的 tenant_members_select），
--     所以助教看別的教練的時段時，名字是空白或「—」。讀取規則本身不放寬（放寬會讓助教讀到
--     其他成員的信箱與邀請連結），改由這支函式只交出名字。
--   不動任何既有的表、欄位、讀取規則、函式。
--
-- 與程式上線的先後：
--   舊程式不呼叫這支函式，提早執行沒有影響。
--   新程式（助教看別的教練時段時顯示名字）會呼叫它；新程式讀不到這支函式時照舊只顯示自己的名字，
--   畫面不會壞，但名字會是空白。所以請在新程式上線之前執行。
--
-- 執行前先確認（唯讀）：
--   select to_regprocedure('public.tenant_team_member_names(uuid)');   -- 預期空白；重跑本檔時有值也沒關係
--
-- 執行後驗證（唯讀）：
--   select has_function_privilege('authenticated', 'public.tenant_team_member_names(uuid)', 'execute');  -- true
--   select has_function_privilege('anon', 'public.tenant_team_member_names(uuid)', 'execute');           -- false
--
-- 還原（程式不用退版：新程式讀不到這支函式時照舊只顯示自己的名字）：
-- ↓↓↓ 還原語法開始 ↓↓↓
--   drop function if exists public.tenant_team_member_names(uuid);
-- ↑↑↑ 還原語法結束 ↑↑↑
-- ============================================================================

create or replace function public.tenant_team_member_names(p_tenant_id uuid)
returns table (id uuid, user_id uuid, role text, display_name text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  -- 呼叫者必須是這個教練團隊的在職成員（Owner 或助教）；平台管理者不是成員也不行
  if auth.uid() is null
     or p_tenant_id is null
     or p_tenant_id not in (select public.current_user_tenant_ids()) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;

  return query
    select m.id,
           m.user_id,
           m.role::text,
           -- 去頭尾空白（含全形空白、換行），與程式的 trim() 一致
           coalesce(
             nullif(regexp_replace(coalesce(m.display_name, ''), '^[\s　]+|[\s　]+$', '', 'g'), ''),
             nullif(regexp_replace(split_part(coalesce(m.invited_email, ''), '@', 1), '^[\s　]+|[\s　]+$', '', 'g'), '')
           ) as display_name
      from public.tenant_members m
     where m.tenant_id = p_tenant_id
       and m.status = 'active'
     order by (m.role = 'owner') desc, m.created_at;
end;
$$;

comment on function public.tenant_team_member_names(uuid) is
  '同一教練團隊在職成員的編號、帳號編號、身分、顯示名稱（姓名 → 邀請信箱 @ 前段 → 空白）。只有這個教練團隊的在職成員可以呼叫；不回傳信箱與邀請資料。';

revoke execute on function public.tenant_team_member_names(uuid) from public, anon;
grant execute on function public.tenant_team_member_names(uuid) to authenticated;
