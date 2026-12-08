-- ============================================================================
-- 活動報名的兩個補強：收款帳號自動記下誰改的、教練端讀名額用資料庫同一份算法
-- 【尚未執行；terry 同意後由 terry 執行】可重複執行。
-- 要在 20261202100000_event_signup.sql 之後、新程式上線之前執行（可以比程式早，不能比程式晚）：
--   全部掛在活動報名的新表與新函式上，不動任何既有的表、函式、排程、存取規則。
--
-- 規格：docs/superpowers/specs/2026-11-30-event-signup-design.md §8（收款帳號每次修改記下誰、什麼時候）
--
-- 這個檔做了什麼（白話）：
--   1. 收款帳號表 tenant_payment_settings 加一個「新增或修改前」的 trigger：
--        有登入者寫入時，一律把「最後修改的人」記成登入者自己、「最後修改時間」記成現在——
--        不管程式傳什麼（傳別人的 id 或空白都會被蓋掉）。原本只靠程式自己寫，寫錯或漏寫就記錯。
--        沒有登入者寫入時（伺服器的後端身分、資料庫管理連線）：只把修改時間記成現在，
--        「最後修改的人」照寫入的內容，不動（例如帳號刪除時資料庫自動清空這一欄）。
--      誰可以寫不變：仍然只有 Owner（存取規則在活動報名主檔，本檔不動）。
--   2. 新函式 event_seats_taken_for_member(活動 id)：給登入的教練團隊成員（Owner、助教）
--        讀一場活動已佔幾個名額，直接回傳 event_seats_taken（名額算法只寫在那裡，
--        待付款過了保留期限的不算、候補不算）。教練端之後改用它，就不必在程式另外加總一份。
--        不是這場活動所屬教練團隊的在職成員 → NOT_ALLOWED（42501）；活動不存在 → EVENT_NOT_FOUND（P0002）。
--        沒登入的人不能呼叫。
--
-- 與程式上線的先後：這個檔要在新程式上線之前執行（可以比程式早，不能比程式晚）。
--   收款帳號的 trigger：可以比程式早。舊程式配這個檔，收款帳號照舊寫入，
--     只是「最後修改的人／時間」改由資料庫決定（舊程式本來就寫登入者自己）。
--   event_seats_taken_for_member：新程式的活動名單頁、編輯活動頁、儲存活動會呼叫它
--     （讀不到就顯示讀取失敗、不讓儲存，不會當成 0）。所以新程式上線時這支函式一定要已經存在；
--     舊程式不呼叫它，提早執行沒有影響。
--
-- 執行前先確認（唯讀）：
--   select to_regclass('public.tenant_payment_settings') is not null;   -- 預期 true（活動報名主檔已執行）
--   select proname from pg_proc
--    where pronamespace = 'public'::regnamespace
--      and proname in ('tenant_payment_settings_stamp', 'event_seats_taken_for_member');
--   -- 預期 0 列；重跑本檔時會是 2 列，也沒關係
--
-- 執行後驗證（唯讀）：
--   select tgname from pg_trigger
--    where tgrelid = 'public.tenant_payment_settings'::regclass and tgname = 'tenant_payment_settings_stamp';  -- 1 列
--   select has_function_privilege('authenticated', 'public.event_seats_taken_for_member(uuid)', 'execute');  -- true
--   select has_function_privilege('anon', 'public.event_seats_taken_for_member(uuid)', 'execute');           -- false
--   select has_function_privilege('authenticated', 'public.tenant_payment_settings_stamp()', 'execute');     -- false
--
-- 還原（照順序整段執行）：只能在新程式上線之前用。新程式上線後，活動名單頁、編輯活動頁、
--   儲存活動都會呼叫 event_seats_taken_for_member，刪掉它會讓這些頁面讀取失敗、不能儲存；
--   那時要還原，得先把程式退回不呼叫它的版本。
-- ↓↓↓ 還原語法開始 ↓↓↓
--   drop trigger if exists tenant_payment_settings_stamp on public.tenant_payment_settings;
--   drop function if exists public.tenant_payment_settings_stamp();
--   drop function if exists public.event_seats_taken_for_member(uuid);
-- ↑↑↑ 還原語法結束 ↑↑↑
-- ============================================================================


-- ---------- 1. 收款帳號：自動記下誰、什麼時候改的 ----------
create or replace function public.tenant_payment_settings_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- 有登入者：一律記成登入者自己（不採用程式傳來的值）
  if auth.uid() is not null then
    new.updated_by := auth.uid();
  end if;
  -- 不論誰寫入，修改時間都是現在
  new.updated_at := now();
  return new;
end;
$$;

comment on function public.tenant_payment_settings_stamp() is
  '收款帳號新增或修改前：有登入者時 updated_by＝登入者、updated_at＝現在；沒有登入者時只補 updated_at（規格 §8）。';

revoke execute on function public.tenant_payment_settings_stamp() from public, anon, authenticated;

drop trigger if exists tenant_payment_settings_stamp on public.tenant_payment_settings;
create trigger tenant_payment_settings_stamp
  before insert or update on public.tenant_payment_settings
  for each row execute function public.tenant_payment_settings_stamp();


-- ---------- 2. 教練端讀一場活動已佔幾個名額 ----------
create or replace function public.event_seats_taken_for_member(p_event_id uuid)
returns int
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
begin
  select tenant_id into v_tenant_id from public.events where id = p_event_id;
  if not found then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- 呼叫者必須是這場活動所屬教練團隊的在職成員（Owner 或助教）；平台管理者不是成員也不行
  perform public.event_require_tenant_member(v_tenant_id);
  return public.event_seats_taken(p_event_id);
end;
$$;

comment on function public.event_seats_taken_for_member(uuid) is
  '教練端用：一場活動已佔用的名額數，等於 event_seats_taken（名額算法只寫在那裡）。只有這場活動所屬教練團隊的在職成員可以呼叫。';

revoke execute on function public.event_seats_taken_for_member(uuid) from public, anon;
grant execute on function public.event_seats_taken_for_member(uuid) to authenticated;
