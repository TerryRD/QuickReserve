-- ============================================================================
-- 活動報名：資料表、存取規則、名額計算與送出報名的函式
--
-- 【草稿，尚未執行、尚未做語法檢查；需 terry 同意後由 terry 執行】
-- 可重複執行。只新增，不動任何既有的表、資料、排程。
--
-- 規格：docs/superpowers/specs/2026-11-30-event-signup-design.md
--       （資料表異動提案在 §19；下面每段標出對應的 #n）
-- 版本：依 origin/dev 845a4af 的資料庫現況撰寫
-- 前置條件：已存在 public.tenants、public.set_updated_at()、
--           public.is_platform_admin()、public.current_user_tenant_ids()、
--           public.current_user_owner_tenant_ids()
--
-- 這個檔做了什麼（白話）：
--   1. 新增「活動」表 events                                   〔規格 §19 #1〕
--   2. 新增「題目」表 event_questions                           〔規格 §19 #2〕
--   3. 新增「報名」表 event_signups                             〔規格 §19 #3〕
--   4. 新增「收款帳號」表 tenant_payment_settings               〔規格 §19 #4〕
--   5. 新增函式 event_seats_taken：算一場活動已佔用幾個名額      〔規格 §19 #5〕
--   6. 新增函式 event_signup_create：送出一筆報名               〔規格 §19 #6〕
--   7. 四張表的存取規則：沒登入的人與學員帳號完全不能讀寫；
--      教練團隊成員可讀自己團隊的；寫入限 Owner                 〔規格 §19 #7〕
--
-- 還沒決定、會影響這個檔的題目（規格 §18）：
--   Q1  轉帳期限：這裡先用「每場可設定，預設 24 小時，1～168」
--   Q5  一次報多人：這裡先放了 headcount 欄位（預設 1、上限 5）；不採用就永遠是 1
--   Q12 助教權限：這裡先寫成「助教可讀、只有 Owner 可寫」；terry 選別的要改第 7 段
--   Q15 個資保留：若要自動刪除，需另一個檔修改現有的每日清理工作，這裡沒有
--
-- 這個檔「沒有」包含的函式（介面見規格 §9.2，等題目定案後在實作計畫起草）：
--   event_signup_get、event_signup_find、event_signup_report_transfer、
--   event_signup_cancel_self、event_signup_set_paid、event_signup_tenant_action
--
-- 執行前先確認（應該都查不到，代表名稱沒有被用掉）：
--   select tablename from pg_tables
--    where schemaname = 'public'
--      and tablename in ('events','event_questions','event_signups','tenant_payment_settings');
--   select proname from pg_proc
--    where proname in ('event_seats_taken','event_signup_create');
--
-- 執行後驗證：
--   select tablename, rowsecurity from pg_tables
--    where schemaname = 'public'
--      and tablename in ('events','event_questions','event_signups','tenant_payment_settings');
--   -- 預期 4 列，rowsecurity 都是 true
--   select count(*) from pg_policies
--    where schemaname = 'public'
--      and tablename in ('events','event_questions','event_signups','tenant_payment_settings');
--   -- 預期 9
--   select has_table_privilege('anon', 'public.event_signups', 'select');            -- 預期 false
--   select has_table_privilege('anon', 'public.tenant_payment_settings', 'select');  -- 預期 false
--   select has_function_privilege('anon', 'public.event_signup_create(uuid,text,text,int,jsonb,text)', 'execute');
--   -- 預期 false
--   select has_function_privilege('authenticated', 'public.event_signup_create(uuid,text,text,int,jsonb,text)', 'execute');
--   -- 預期 false
--
-- 回滾（還沒有任何活動資料時才可以直接用；有資料時先跟 terry 確認）：
--   drop function if exists public.event_signup_create(uuid, text, text, int, jsonb, text);
--   drop function if exists public.event_seats_taken(uuid);
--   drop table if exists public.event_signups;
--   drop table if exists public.event_questions;
--   drop table if exists public.events;
--   drop table if exists public.tenant_payment_settings;
-- ============================================================================


-- ---------- 1. 活動 ----------

create table if not exists public.events (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants(id) on delete cascade,
  code                text not null default substr(replace(gen_random_uuid()::text, '-', ''), 1, 10),
  title               text not null,
  description         text not null default '',
  location            text not null default '',
  start_at            timestamptz not null,
  end_at              timestamptz not null,
  capacity            int not null default 10,
  fee                 numeric(10, 2) not null default 0,
  payment_method      text not null default 'free',
  transfer_hold_hours int not null default 24,
  signup_close_at     timestamptz,
  status              text not null default 'draft',
  cancel_reason       text,
  cancelled_at        timestamptz,
  created_by          uuid references auth.users(id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint events_code_unique unique (tenant_id, code),
  constraint events_title_check check (char_length(btrim(title)) between 1 and 60),
  constraint events_description_check check (char_length(description) <= 2000),
  constraint events_location_check check (char_length(location) <= 100),
  constraint events_time_check check (end_at > start_at),
  constraint events_capacity_check check (capacity between 1 and 500),
  constraint events_fee_check check (fee >= 0 and fee <= 999999 and fee = trunc(fee)),
  constraint events_payment_method_check check (payment_method in ('free', 'transfer', 'onsite')),
  -- 免費＝費用 0；有費用就一定是轉帳或現場付款
  constraint events_fee_payment_check check ((fee = 0) = (payment_method = 'free')),
  constraint events_hold_hours_check check (transfer_hold_hours between 1 and 168),
  constraint events_signup_close_check check (signup_close_at is null or signup_close_at <= start_at),
  constraint events_status_check check (status in ('draft', 'open', 'closed', 'cancelled')),
  -- 已取消一定有原因與時間；其他狀態都沒有
  constraint events_cancelled_check check (
    (status = 'cancelled') = (cancelled_at is not null and cancel_reason is not null)
  )
);

comment on table public.events is '活動：教練辦的一次性團體活動。不扣堂數、與服務和時段無關。';
comment on column public.events.code is '活動頁網址用的代碼，同一個教練團隊內不重複';
comment on column public.events.fee is '每人費用（元，整數）。0＝免費';
comment on column public.events.payment_method is 'free 免費／transfer 報名後轉帳／onsite 現場付款';
comment on column public.events.transfer_hold_hours is '轉帳的報名，名額保留幾小時（規格 §18 Q1）';
comment on column public.events.signup_close_at is '報名截止時間；空白＝活動開始時間';
comment on column public.events.status is 'draft 草稿／open 開放報名／closed 停止報名／cancelled 已取消';

create index if not exists events_tenant_start_idx on public.events (tenant_id, start_at);

drop trigger if exists events_set_updated_at on public.events;
create trigger events_set_updated_at
  before update on public.events
  for each row execute function public.set_updated_at();


-- ---------- 2. 題目 ----------

create table if not exists public.event_questions (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null references public.events(id) on delete cascade,
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  display_order int not null default 0,
  label         text not null,
  kind          text not null,
  is_required   boolean not null default false,
  options       jsonb not null default '[]'::jsonb,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  constraint event_questions_label_check check (char_length(btrim(label)) between 1 and 100),
  constraint event_questions_kind_check check (kind in ('single', 'multi', 'text', 'number')),
  constraint event_questions_options_array_check check (jsonb_typeof(options) = 'array'),
  -- 單選、多選要有 2～10 個選項；文字、數字不可以有選項
  constraint event_questions_options_count_check check (
    (kind in ('single', 'multi') and jsonb_array_length(options) between 2 and 10)
    or (kind in ('text', 'number') and jsonb_array_length(options) = 0)
  )
);

comment on table public.event_questions is '活動報名表單上教練自訂的題目。姓名、電話是固定欄位，不在這裡。';
comment on column public.event_questions.kind is 'single 單選／multi 多選／text 文字／number 數字';
comment on column public.event_questions.options is '選項文字的陣列，例：["葷","素"]';
comment on column public.event_questions.is_active is 'false＝已停用：不再出現在表單上，舊的回答仍保留';

create index if not exists event_questions_event_idx on public.event_questions (event_id, display_order);

drop trigger if exists event_questions_set_updated_at on public.event_questions;
create trigger event_questions_set_updated_at
  before update on public.event_questions
  for each row execute function public.set_updated_at();


-- ---------- 3. 報名 ----------

create table if not exists public.event_signups (
  id                   uuid primary key default gen_random_uuid(),
  event_id             uuid not null references public.events(id) on delete restrict,
  tenant_id            uuid not null references public.tenants(id) on delete cascade,
  name                 text not null,
  phone                text not null,
  headcount            int not null default 1,
  answers              jsonb not null default '{}'::jsonb,
  status               text not null,
  payment_method       text not null,
  amount               numeric(10, 2) not null,
  transfer_last5       text,
  transfer_reported_at timestamptz,
  hold_expires_at      timestamptz,
  status_before_paid   text,
  paid_at              timestamptz,
  paid_by              uuid references auth.users(id),
  cancelled_at         timestamptz,
  cancelled_by         text,
  cancel_reason        text,
  access_token         text not null default replace(gen_random_uuid()::text, '-', ''),
  source_hash          text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),

  constraint event_signups_token_unique unique (access_token),
  constraint event_signups_name_check check (char_length(btrim(name)) between 1 and 30),
  constraint event_signups_phone_check check (phone ~ '^09[0-9]{8}$'),
  constraint event_signups_headcount_check check (headcount between 1 and 5),
  constraint event_signups_answers_check check (jsonb_typeof(answers) = 'object'),
  constraint event_signups_status_check check (
    status in ('awaiting_transfer', 'transfer_reported', 'registered', 'paid', 'expired', 'cancelled')
  ),
  constraint event_signups_payment_method_check check (payment_method in ('free', 'transfer', 'onsite')),
  constraint event_signups_amount_check check (amount >= 0),
  constraint event_signups_last5_check check (transfer_last5 is null or transfer_last5 ~ '^[0-9]{5}$'),
  -- 待付款一定有保留期限
  constraint event_signups_hold_check check (status <> 'awaiting_transfer' or hold_expires_at is not null),
  -- 待核對一定有末 5 碼
  constraint event_signups_reported_check check (status <> 'transfer_reported' or transfer_last5 is not null),
  -- 已收款一定有時間
  constraint event_signups_paid_check check (status <> 'paid' or paid_at is not null),
  constraint event_signups_cancelled_by_check check (
    cancelled_by is null or cancelled_by in ('self', 'tenant', 'event')
  ),
  constraint event_signups_cancelled_check check ((status = 'cancelled') = (cancelled_at is not null))
);

comment on table public.event_signups is '活動報名。報名者沒有帳號，所以姓名電話直接存在這裡。只由 security definer 函式寫入。';
comment on column public.event_signups.phone is '只存數字的台灣手機號碼（09 開頭共 10 碼）';
comment on column public.event_signups.headcount is '這筆報名佔幾個名額（規格 §18 Q5）';
comment on column public.event_signups.answers is '題目的回答：{ "<題目 id>": 值 }。單選＝字串、多選＝字串陣列、文字＝字串、數字＝數字';
comment on column public.event_signups.status is
  'awaiting_transfer 待付款／transfer_reported 待核對／registered 已報名（現場付款或免費）／paid 已收款／expired 逾期釋出／cancelled 已取消';
comment on column public.event_signups.payment_method is '報名當時活動的付款方式（活動之後不可改，仍存一份）';
comment on column public.event_signups.amount is '報名當時應付的金額＝每人費用 × 人數';
comment on column public.event_signups.hold_expires_at is '名額保留到什麼時候；只對待付款有意義';
comment on column public.event_signups.status_before_paid is '按「已收款」之前的狀態，取消已收款時用來還原';
comment on column public.event_signups.cancelled_by is 'self 報名者自己／tenant 教練／event 活動取消';
comment on column public.event_signups.access_token is '報名連結用的隨機字串（32 個十六進位字元）。等同這筆報名的鑰匙，不可出現在任何清單或紀錄檔';
comment on column public.event_signups.source_hash is '連線來源做不可還原雜湊後的值，只用來限制送出頻率';

create index if not exists event_signups_event_status_idx on public.event_signups (event_id, status);
create index if not exists event_signups_source_idx on public.event_signups (event_id, source_hash, created_at);

-- 同一場活動、同一支電話只能有一筆有效的報名
create unique index if not exists event_signups_active_phone_unique
  on public.event_signups (event_id, phone)
  where status not in ('cancelled', 'expired');

drop trigger if exists event_signups_set_updated_at on public.event_signups;
create trigger event_signups_set_updated_at
  before update on public.event_signups
  for each row execute function public.set_updated_at();


-- ---------- 4. 收款帳號 ----------

create table if not exists public.tenant_payment_settings (
  tenant_id      uuid primary key references public.tenants(id) on delete cascade,
  bank_name      text not null,
  bank_code      text not null,
  account_number text not null,
  account_name   text not null,
  updated_by     uuid references auth.users(id),
  updated_at     timestamptz not null default now(),

  constraint tenant_payment_bank_name_check check (char_length(btrim(bank_name)) between 1 and 30),
  constraint tenant_payment_bank_code_check check (bank_code ~ '^[0-9]{3}$'),
  constraint tenant_payment_account_number_check check (account_number ~ '^[0-9]{6,16}$'),
  constraint tenant_payment_account_name_check check (char_length(btrim(account_name)) between 1 and 30)
);

comment on table public.tenant_payment_settings is
  '教練團隊收轉帳用的銀行帳號。刻意不放在 tenants：tenants 沒登入的人就讀得到。';
comment on column public.tenant_payment_settings.bank_code is '銀行代碼 3 碼';
comment on column public.tenant_payment_settings.account_number is '帳號，只存數字';


-- ---------- 5. 名額計算 ----------

create or replace function public.event_seats_taken(p_event_id uuid)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(s.headcount), 0)::int
    from public.event_signups s
   where s.event_id = p_event_id
     and (
       s.status in ('registered', 'transfer_reported', 'paid')
       -- 待付款：保留期限還沒到才算佔用。過期的不用等任何程式去改狀態，這裡就不算了
       or (s.status = 'awaiting_transfer' and s.hold_expires_at > now())
     );
$$;

comment on function public.event_seats_taken(uuid) is
  '一場活動已佔用的名額數。名額的算法只寫在這裡，所有入口共用。';

revoke execute on function public.event_seats_taken(uuid) from public, anon, authenticated;
grant execute on function public.event_seats_taken(uuid) to service_role;


-- ---------- 6. 送出報名 ----------
-- 規格 §6。由網站伺服器以後端身分呼叫；沒登入的人與學員帳號不能直接呼叫。
-- 失敗時丟出例外，訊息是規格 §9.3 的代碼（實作時要對齊現有預約函式的寫法與錯誤對照）。

create or replace function public.event_signup_create(
  p_event_id    uuid,
  p_name        text,
  p_phone       text,
  p_headcount   int,
  p_answers     jsonb,
  p_source_hash text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event    public.events%rowtype;
  v_name     text := btrim(coalesce(p_name, ''));
  v_phone    text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_count    int := coalesce(p_headcount, 1);
  v_answers  jsonb := coalesce(p_answers, '{}'::jsonb);
  v_q        record;
  v_value    jsonb;
  v_status   text;
  v_hold     timestamptz;
  v_token    text;
begin
  -- 1. 鎖住這場活動，同時搶最後一個名額時只有一筆會成功
  select * into v_event from public.events where id = p_event_id for update;
  if not found or v_event.status = 'draft' then
    raise exception 'EVENT_NOT_FOUND';
  end if;
  if v_event.status <> 'open' then
    raise exception 'EVENT_NOT_OPEN';
  end if;
  if now() >= coalesce(v_event.signup_close_at, v_event.start_at) then
    raise exception 'SIGNUP_CLOSED';
  end if;

  -- 2. 順手把保留期限已過的待付款改成逾期釋出（名額正確與否不依賴這一步）
  update public.event_signups
     set status = 'expired'
   where event_id = p_event_id
     and status = 'awaiting_transfer'
     and hold_expires_at <= now();

  -- 3. 基本欄位
  if char_length(v_name) not between 1 and 30 then
    raise exception 'NAME_INVALID';
  end if;
  if v_phone !~ '^09[0-9]{8}$' then
    raise exception 'PHONE_INVALID';
  end if;
  if v_count not between 1 and 5 then
    raise exception 'HEADCOUNT_INVALID';
  end if;
  if jsonb_typeof(v_answers) <> 'object' then
    raise exception 'ANSWER_INVALID';
  end if;

  -- 4. 同一個來源的頻率：10 分鐘 5 筆、一天 20 筆（含被取消與逾期的）
  if p_source_hash is not null then
    if (select count(*) from public.event_signups
         where event_id = p_event_id and source_hash = p_source_hash
           and created_at > now() - interval '10 minutes') >= 5
       or (select count(*) from public.event_signups
            where event_id = p_event_id and source_hash = p_source_hash
              and created_at > now() - interval '1 day') >= 20 then
      raise exception 'TOO_MANY_ATTEMPTS';
    end if;
  end if;

  -- 5. 同一支電話只能一筆有效報名
  if exists (
    select 1 from public.event_signups
     where event_id = p_event_id and phone = v_phone
       and status not in ('cancelled', 'expired')
  ) then
    raise exception 'PHONE_ALREADY_SIGNED';
  end if;

  -- 6. 名額
  if public.event_seats_taken(p_event_id) + v_count > v_event.capacity then
    raise exception 'EVENT_FULL';
  end if;

  -- 7. 逐題檢查（只看啟用中的題目）
  for v_q in
    select id, kind, is_required, options
      from public.event_questions
     where event_id = p_event_id and is_active
  loop
    v_value := v_answers -> v_q.id::text;

    if v_value is null or v_value = 'null'::jsonb
       or (jsonb_typeof(v_value) = 'string' and btrim(v_value #>> '{}') = '')
       or (jsonb_typeof(v_value) = 'array' and jsonb_array_length(v_value) = 0) then
      if v_q.is_required then
        raise exception 'ANSWER_REQUIRED';
      end if;
      continue;
    end if;

    if v_q.kind = 'single' then
      if jsonb_typeof(v_value) <> 'string' or not (v_q.options @> jsonb_build_array(v_value)) then
        raise exception 'ANSWER_INVALID';
      end if;
    elsif v_q.kind = 'multi' then
      if jsonb_typeof(v_value) <> 'array' or not (v_q.options @> v_value) then
        raise exception 'ANSWER_INVALID';
      end if;
    elsif v_q.kind = 'text' then
      if jsonb_typeof(v_value) <> 'string' or char_length(v_value #>> '{}') > 500 then
        raise exception 'ANSWER_INVALID';
      end if;
    elsif v_q.kind = 'number' then
      if jsonb_typeof(v_value) <> 'number'
         or (v_value #>> '{}')::numeric <> trunc((v_value #>> '{}')::numeric)
         or (v_value #>> '{}')::numeric not between 0 and 9999 then
        raise exception 'ANSWER_INVALID';
      end if;
    end if;
  end loop;

  -- 8. 寫入
  if v_event.payment_method = 'transfer' then
    v_status := 'awaiting_transfer';
    v_hold := least(now() + make_interval(hours => v_event.transfer_hold_hours), v_event.start_at);
  else
    v_status := 'registered';
    v_hold := null;
  end if;

  insert into public.event_signups (
    event_id, tenant_id, name, phone, headcount, answers,
    status, payment_method, amount, hold_expires_at, source_hash
  ) values (
    p_event_id, v_event.tenant_id, v_name, v_phone, v_count, v_answers,
    v_status, v_event.payment_method, v_event.fee * v_count, v_hold, p_source_hash
  )
  returning access_token into v_token;

  return v_token;
end;
$$;

comment on function public.event_signup_create(uuid, text, text, int, jsonb, text) is
  '送出一筆活動報名（規格 §6）。回傳報名連結用的隨機字串。只給後端身分呼叫。';

revoke execute on function public.event_signup_create(uuid, text, text, int, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.event_signup_create(uuid, text, text, int, jsonb, text) to service_role;


-- ---------- 7. 存取規則 ----------
-- 沒登入的人（anon）：四張表完全不能讀寫。
-- 學員帳號：不是任何教練團隊的成員，policy 條件都不成立，讀不到。
-- 助教：可讀自己團隊的活動、題目、報名、收款帳號；不可寫（規格 §18 Q12 的建議選項，terry 選別的要改這裡）。
-- Owner：可寫活動、題目、收款帳號。報名一律經函式寫入，不開放直接寫。

alter table public.events enable row level security;
alter table public.event_questions enable row level security;
alter table public.event_signups enable row level security;
alter table public.tenant_payment_settings enable row level security;

revoke all on public.events from anon;
revoke all on public.event_questions from anon;
revoke all on public.event_signups from anon;
revoke all on public.tenant_payment_settings from anon;

-- 報名只由 security definer 函式寫入
revoke insert, update, delete, truncate on public.event_signups from authenticated;
revoke truncate on public.events, public.event_questions, public.tenant_payment_settings from authenticated;

-- events
drop policy if exists events_select on public.events;
create policy events_select on public.events
  for select to authenticated
  using (
    (select public.is_platform_admin())
    or tenant_id in (select public.current_user_tenant_ids())
  );

drop policy if exists events_write on public.events;
create policy events_write on public.events
  for all to authenticated
  using (tenant_id in (select public.current_user_owner_tenant_ids()))
  with check (tenant_id in (select public.current_user_owner_tenant_ids()));

-- event_questions
drop policy if exists event_questions_select on public.event_questions;
create policy event_questions_select on public.event_questions
  for select to authenticated
  using (
    (select public.is_platform_admin())
    or tenant_id in (select public.current_user_tenant_ids())
  );

drop policy if exists event_questions_write on public.event_questions;
create policy event_questions_write on public.event_questions
  for all to authenticated
  using (tenant_id in (select public.current_user_owner_tenant_ids()))
  with check (tenant_id in (select public.current_user_owner_tenant_ids()));

-- event_signups（只有讀）
drop policy if exists event_signups_select on public.event_signups;
create policy event_signups_select on public.event_signups
  for select to authenticated
  using (
    (select public.is_platform_admin())
    or tenant_id in (select public.current_user_tenant_ids())
  );

-- tenant_payment_settings
drop policy if exists tenant_payment_settings_select on public.tenant_payment_settings;
create policy tenant_payment_settings_select on public.tenant_payment_settings
  for select to authenticated
  using (
    (select public.is_platform_admin())
    or tenant_id in (select public.current_user_tenant_ids())
  );

drop policy if exists tenant_payment_settings_insert on public.tenant_payment_settings;
create policy tenant_payment_settings_insert on public.tenant_payment_settings
  for insert to authenticated
  with check (tenant_id in (select public.current_user_owner_tenant_ids()));

drop policy if exists tenant_payment_settings_update on public.tenant_payment_settings;
create policy tenant_payment_settings_update on public.tenant_payment_settings
  for update to authenticated
  using (tenant_id in (select public.current_user_owner_tenant_ids()))
  with check (tenant_id in (select public.current_user_owner_tenant_ids()));

drop policy if exists tenant_payment_settings_delete on public.tenant_payment_settings;
create policy tenant_payment_settings_delete on public.tenant_payment_settings
  for delete to authenticated
  using (tenant_id in (select public.current_user_owner_tenant_ids()));
