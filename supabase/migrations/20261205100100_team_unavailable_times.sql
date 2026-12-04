-- ============================================================================
-- 同一教練團隊其他教練的「不可用」時段：只回時間，不回原因
-- 【尚未執行；terry 同意後由 terry 執行】可重複執行。
-- 可以在新程式之前任何時候執行（不能比程式晚；理由見下面「與程式上線的先後」）。
--
-- 依據：terry 2026-12-03 看板第 8 題（助教看得到其他教練的不可用時段，只顯示「不可用」、不顯示原因），
--   看板 4-1 同意設計（dispatch audits/2026-12-03-QR-助教權限SQL設計.md）。
--
-- 這個檔做了什麼（白話）：
--   新函式 team_unavailable_times(教練團隊 id, 成員 id 清單, 起, 迄)：
--     回傳這些成員在這段時間內（有重疊就算）的不可用時段：編號、成員編號、開始、結束。
--     **不回傳原因（reason）**。
--     只回這個教練團隊「在職」成員的；清單裡別的教練團隊、已移除的成員一律不回。
--   只有這個教練團隊的在職成員（Owner、助教）可以呼叫；別的教練團隊、學員、已移除的成員、
--     平台管理者（不是成員）→ NOT_ALLOWED（42501）。沒登入的人不能呼叫。
--   為什麼要另做一支：不可用時段表 unavailable_events 的讀取規則只讓助教讀到自己的
--     （20260528152243_rls_rewrite_combine_permissive.sql 的 events_select），讀取規則是整列的，
--     放寬會連原因一起放出去。讀取規則本身不放寬，改由這支函式只交出時間。
--   不動任何既有的表、欄位、讀取規則、函式。
--
-- 與程式上線的先後：
--   舊程式不呼叫這支函式，提早執行沒有影響。
--   新程式（助教在行事曆看別的教練時顯示「不可用」）會呼叫它；新程式讀不到這支函式時照舊只顯示自己的，
--   畫面不會壞，但別的教練的不可用時段不會出現。所以請在新程式上線之前執行。
--
-- 執行前先確認（唯讀）：
--   select to_regprocedure('public.team_unavailable_times(uuid,uuid[],timestamptz,timestamptz)');
--   -- 預期空白；重跑本檔時有值也沒關係
--
-- 執行後驗證（唯讀）：
--   select has_function_privilege('authenticated', 'public.team_unavailable_times(uuid,uuid[],timestamptz,timestamptz)', 'execute');  -- true
--   select has_function_privilege('anon', 'public.team_unavailable_times(uuid,uuid[],timestamptz,timestamptz)', 'execute');           -- false
--
-- 還原（程式不用退版：新程式讀不到這支函式時照舊只顯示自己的不可用時段）：
-- ↓↓↓ 還原語法開始 ↓↓↓
--   drop function if exists public.team_unavailable_times(uuid, uuid[], timestamptz, timestamptz);
-- ↑↑↑ 還原語法結束 ↑↑↑
-- ============================================================================

create or replace function public.team_unavailable_times(
  p_tenant_id uuid,
  p_member_ids uuid[],
  p_from timestamptz,
  p_to timestamptz
)
returns table (id uuid, member_id uuid, start_at timestamptz, end_at timestamptz)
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
    select e.id, e.member_id, e.start_at, e.end_at
      from public.unavailable_events e
      join public.tenant_members m on m.id = e.member_id
     where m.tenant_id = p_tenant_id
       and m.status = 'active'
       and e.member_id = any(coalesce(p_member_ids, '{}'::uuid[]))
       and e.end_at > p_from
       and e.start_at < p_to
     order by e.start_at, e.id;
end;
$$;

comment on function public.team_unavailable_times(uuid, uuid[], timestamptz, timestamptz) is
  '同一教練團隊在職成員在某段時間內的不可用時段（編號、成員、開始、結束），不回原因。只有這個教練團隊的在職成員可以呼叫。';

revoke execute on function public.team_unavailable_times(uuid, uuid[], timestamptz, timestamptz) from public, anon;
grant execute on function public.team_unavailable_times(uuid, uuid[], timestamptz, timestamptz) to authenticated;
