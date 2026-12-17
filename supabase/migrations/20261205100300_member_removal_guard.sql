-- ============================================================================
-- 移除成員前擋下：還有未來時段、啟用中的重複規則、尚未結束的活動就不能移除
-- 【尚未執行；terry 上線時執行】可重複執行。
-- 可以在新程式之前或之後任何時候執行（理由見下面「與程式上線的先後」）。
--
-- 依據：terry 2026-12-04 看板第 2 題選「移除前擋下」；看板第 7 題（7-1）同意本檔，並加「活動主持人也一起擋」。
--   程式那一道在 removeStaffAction（PR #118 與本 PR），本檔是資料庫這一道。
--
-- 這個檔做了什麼（白話）：
--   在成員表 tenant_members 加一個「更新前」觸發器 tenant_members_guard_removal：
--   成員的狀態要改成「已移除」（removed）時，若這位成員還有下面任何一樣，就拒絕，回 MEMBER_HAS_FUTURE_SLOTS（P0001）：
--     1. 未來的時段：availability_slots 開始時間在現在之後、狀態不是已取消（含沒人約的空時段）。
--     2. 啟用中的重複規則：recurring_rules.is_active = true。
--     3. 尚未結束的活動：events 中他在「帶活動的教練」（host_member_ids）裡、狀態不是已取消、結束時間在現在之後
--        （草稿也算：草稿日後開放報名時不會再檢查帶活動的教練）。「已結束」的判斷與活動頁相同
--        （src/lib/events/event-status.ts：結束時間 ≤ 現在＝已結束；已取消另計）。
--   錯誤的 detail 帶三個數字（slots=…, rules=…, events=…），只給程式記錄用，不顯示給使用者。
--   不論誰改都擋（Owner 以登入身分直接改、伺服器端管理用連線都一樣），所以「程式查完、更新之前剛好有人新增時段」
--     與「Owner 不經畫面直接改成員狀態」這兩條路也擋得住。
--   不改任何資料表、欄位、讀取規則；不動既有的觸發器與函式。
--   觸發器名稱排在 tenant_members_guard_privileged_columns 之後（依名稱順序執行），沒權限改狀態的人照舊先被那一道擋下。
--   活動表 events 由 20261202100000_event_signup.sql 建立；若那份還沒執行，本檔照樣可以執行，只是不檢查活動。
--
-- 與程式上線的先後：
--   舊程式（沒有移除前檢查）：有未來時段的助教按「移除」會失敗，畫面顯示資料庫原文的錯誤（舊程式就是這樣），
--     助教不會被移除。沒有未來時段的照常移除。
--   新程式：先自己查、用白話提示擋下；萬一剛好在查完之後有人新增時段，資料庫擋下時顯示白話的通用提示。
--   所以前後都可以；建議與第 2 階段 SQL 同一次執行。
--
-- 執行前先確認（唯讀）：
--   select tgname from pg_trigger
--    where tgrelid = 'public.tenant_members'::regclass and tgname = 'tenant_members_guard_removal';
--   -- 預期沒有資料；重跑本檔時有也沒關係
--
-- 執行後驗證（唯讀）：
--   select tgname from pg_trigger
--    where tgrelid = 'public.tenant_members'::regclass and tgname = 'tenant_members_guard_removal';  -- 一列
--   select to_regprocedure('public.tenant_members_guard_removal()') is not null;                     -- true
--
-- 還原（程式不用退版：新程式自己會先查，沒有這道也照常運作）：
-- ↓↓↓ 還原語法開始 ↓↓↓
--   drop trigger if exists tenant_members_guard_removal on public.tenant_members;
--   drop function if exists public.tenant_members_guard_removal();
-- ↑↑↑ 還原語法結束 ↑↑↑
-- ============================================================================

create or replace function public.tenant_members_guard_removal()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_slots  int := 0;
  v_rules  int := 0;
  v_events int := 0;
begin
  select count(*)::int into v_slots
    from public.availability_slots s
   where s.member_id = old.id
     and s.status <> 'cancelled'
     and s.start_at > now();

  select count(*)::int into v_rules
    from public.recurring_rules r
   where r.member_id = old.id
     and r.is_active;

  -- 活動表還沒建立（20261202100000 尚未執行）時不檢查活動
  if to_regclass('public.events') is not null then
    select count(*)::int into v_events
      from public.events e
     where e.tenant_id = old.tenant_id
       and e.host_member_ids @> array[old.id]
       and e.status <> 'cancelled'
       and e.end_at > now();
  end if;

  if v_slots > 0 or v_rules > 0 or v_events > 0 then
    raise exception 'MEMBER_HAS_FUTURE_SLOTS'
      using errcode = 'P0001',
            detail = format('slots=%s, rules=%s, events=%s', v_slots, v_rules, v_events);
  end if;

  return new;
end;
$$;

comment on function public.tenant_members_guard_removal() is
  '成員改成已移除前檢查：還有未來時段、啟用中的重複規則、尚未結束的活動（帶活動的教練）就回 MEMBER_HAS_FUTURE_SLOTS。不論誰改都擋。';

revoke execute on function public.tenant_members_guard_removal() from public, anon, authenticated;

drop trigger if exists tenant_members_guard_removal on public.tenant_members;
create trigger tenant_members_guard_removal
  before update of status on public.tenant_members
  for each row
  when (new.status = 'removed' and old.status is distinct from 'removed')
  execute function public.tenant_members_guard_removal();
