-- ============================================================================
-- 活動報名：資料表、存取規則、名額計算與送出報名的函式
--
-- 【草稿，尚未在任何正式或測試資料庫執行；需 terry 同意後由 terry 執行】
-- 語法檢查：2026-12-01 已在本機的記憶體版 Postgres（PGlite，不連任何真實資料庫）連跑兩次通過，
--   並實際呼叫過 event_signup_create 的主要路徑；前置的表與函式是用空殼代替的，
--   所以「與正式庫現有物件相容」這一點仍要以正式庫為準（細節見同資料夾 README）。
-- 可重複執行。只新增，不動任何既有的表、資料、排程。
-- （每日整理工作的修改在另一個檔：20261130200100_event_signup_daily_cleanup.sql）
--
-- 規格：docs/superpowers/specs/2026-11-30-event-signup-design.md
--       （資料表異動提案在 §19；下面每段標出對應的 #n）
-- 版本：2026-12-01 依 terry 的回覆改版；依 origin/dev c4159ed 的資料庫現況撰寫
-- 前置條件：已存在 public.tenants、public.tenant_members、public.set_updated_at()、
--           public.is_platform_admin()、public.current_user_tenant_ids()、
--           public.current_user_owner_tenant_ids()
--
-- 這個檔做了什麼（白話）：
--   1. 新增「活動」表 events                                   〔規格 §19 #1、#1a〕
--   2. 新增「題目」表 event_questions（9 種題型）               〔規格 §19 #2、#2a〕
--   3. 新增「報名」表 event_signups（含候補、報名編號、退款紀錄）〔規格 §19 #3、#3a〕
--   4. 新增「收款帳號」表 tenant_payment_settings               〔規格 §19 #4〕
--   5. 新增函式 event_seats_taken：算一場活動已佔用幾個名額      〔規格 §19 #5〕
--   6. 新增函式 event_signup_create：送出一筆報名或候補         〔規格 §19 #6〕
--   7. 四張表的存取規則：沒登入的人與學員帳號完全不能讀寫；
--      教練團隊成員（Owner、助教）可讀寫自己團隊的活動與題目、可讀報名；
--      收款帳號只有 Owner 可寫                                   〔規格 §19 #7〕
--
-- terry 已定、這一版照著寫的（規格 §18）：
--   名額保留時間每場可選（2/6/12/24/48/72 小時，預設 24）；
--   一筆最多幾人由教練每場自己填（預設 5，最少 1，不得超過該場名額上限）；
--   題型 9 種；只擋「帶活動的教練」的時段；資料表異動已同意（N1～N8，2026-12-01）；
--   候補由教練手動轉成正式報名；報名編號＝活動英文字＋流水號；
--   助教和 Owner 一樣（收款帳號除外）；退款要登記；新報名通知每場自己開關。
--
-- 這個檔「沒有」包含的：
--   - 其餘 7 支函式（介面見規格 §9.2）：event_signup_get、event_signup_find、
--     event_signup_report_transfer、event_signup_cancel_self、event_signup_set_paid、
--     event_signup_tenant_action、event_cancel
--   - 活動擋住同時間時段（規格 §13.1）：要改現有的 public_bookable_slots、
--     book_with_purchase、reschedule_booking，等影響清單過了另外起草
--
-- 執行前先確認（應該都查不到，代表名稱沒有被用掉）：
--   select tablename from pg_tables
--    where schemaname = 'public'
--      and tablename in ('events','event_questions','event_signups','tenant_payment_settings');
--   select proname from pg_proc
--    where proname in ('event_seats_taken','event_signup_create','events_assign_prefix');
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
--   select has_function_privilege('anon',
--     'public.event_signup_create(uuid,text,text,int,jsonb,text,boolean)', 'execute');          -- 預期 false
--   select has_function_privilege('authenticated',
--     'public.event_signup_create(uuid,text,text,int,jsonb,text,boolean)', 'execute');          -- 預期 false
--
-- 回滾（還沒有任何活動資料時才可以直接用；有資料時先跟 terry 確認）：
--   drop function if exists public.event_signup_create(uuid, text, text, int, jsonb, text, boolean);
--   drop function if exists public.event_seats_taken(uuid);
--   drop table if exists public.event_signups;
--   drop table if exists public.event_questions;
--   drop table if exists public.events;
--   drop function if exists public.events_assign_prefix();
--   drop table if exists public.tenant_payment_settings;
-- ============================================================================


-- ---------- 1. 活動 ----------

create table if not exists public.events (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants(id) on delete cascade,
  code                text not null default substr(replace(gen_random_uuid()::text, '-', ''), 1, 10),
  signup_prefix       text not null default '',
  title               text not null,
  description         text not null default '',
  location            text not null default '',
  start_at            timestamptz not null,
  end_at              timestamptz not null,
  time_changed_at     timestamptz,
  host_member_ids     uuid[] not null default '{}',
  capacity            int not null default 10,
  max_per_signup      int not null default 5,
  waitlist_enabled    boolean not null default true,
  fee                 numeric(10, 2) not null default 0,
  payment_method      text not null default 'free',
  transfer_hold_hours int not null default 24,
  no_refund_days      int not null default 3,
  refund_note         text not null default '',
  signup_close_at     timestamptz,
  notify_new_signup   boolean not null default false,
  status              text not null default 'draft',
  cancel_reason       text,
  cancelled_at        timestamptz,
  signups_purged_at   timestamptz,
  purge_summary       jsonb,
  created_by          uuid references auth.users(id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint events_code_unique unique (tenant_id, code),
  constraint events_prefix_unique unique (tenant_id, signup_prefix),
  constraint events_prefix_check check (signup_prefix ~ '^[A-Z]{1,2}$'),
  constraint events_title_check check (char_length(btrim(title)) between 1 and 60),
  constraint events_description_check check (char_length(description) <= 2000),
  constraint events_location_check check (char_length(location) <= 100),
  constraint events_time_check check (end_at > start_at),
  constraint events_capacity_check check (capacity between 1 and 500),
  constraint events_max_per_signup_check check (max_per_signup >= 1 and max_per_signup <= capacity),
  constraint events_fee_check check (fee >= 0 and fee <= 999999 and fee = trunc(fee)),
  constraint events_payment_method_check check (payment_method in ('free', 'transfer', 'onsite')),
  -- 免費＝費用 0；有費用就一定是轉帳或現場付款
  constraint events_fee_payment_check check ((fee = 0) = (payment_method = 'free')),
  constraint events_hold_hours_check check (transfer_hold_hours in (2, 6, 12, 24, 48, 72)),
  constraint events_no_refund_days_check check (no_refund_days between 0 and 30),
  constraint events_refund_note_check check (char_length(refund_note) <= 500),
  constraint events_signup_close_check check (signup_close_at is null or signup_close_at <= start_at),
  constraint events_status_check check (status in ('draft', 'open', 'closed', 'cancelled')),
  -- 已取消一定有原因與時間；其他狀態都沒有
  constraint events_cancelled_check check (
    (status = 'cancelled') = (cancelled_at is not null and cancel_reason is not null)
  ),
  -- 個資刪除時間與刪除前的統計同時有或同時沒有
  constraint events_purged_check check ((signups_purged_at is null) = (purge_summary is null))
);

comment on table public.events is '活動：教練辦的一次性團體活動。不扣堂數、與服務和時段無關。';
comment on column public.events.code is '活動頁網址用的代碼，同一個教練團隊內不重複';
comment on column public.events.signup_prefix is '報名編號開頭的英文字（A、B…Z、AA…），新增時由 trigger 自動給，同一個教練團隊內不重複';
comment on column public.events.time_changed_at is '有人報名後最後一次改活動時間的時間；報名結果頁用來顯示「活動時間已更改」';
comment on column public.events.host_member_ids is '帶活動的教練（tenant_members.id）。用於擋住他們同時間的時段、決定通知給誰。由應用程式檢查都屬於同一個教練團隊';
comment on column public.events.max_per_signup is '一筆報名最多幾人，教練每場自己填（1＝不能幫別人報）；不得超過名額上限 capacity';
comment on column public.events.waitlist_enabled is '額滿後是否接受候補';
comment on column public.events.fee is '每人費用（元，整數）。0＝免費';
comment on column public.events.payment_method is 'free 免費／transfer 報名後轉帳／onsite 現場付款';
comment on column public.events.transfer_hold_hours is '轉帳的報名，名額保留幾小時';
comment on column public.events.no_refund_days is '活動開始前幾天內取消不退費；0＝報名後不退費。只用來顯示說明，系統不自動判定退不退';
comment on column public.events.refund_note is '取消與退費說明的補充文字（教練可編輯）';
comment on column public.events.signup_close_at is '報名截止時間；空白＝活動開始時間';
comment on column public.events.notify_new_signup is '每有一筆新報名是否通知教練';
comment on column public.events.status is 'draft 草稿／open 開放報名／closed 停止報名／cancelled 已取消';
comment on column public.events.signups_purged_at is '這場活動的報名個資被自動刪除的時間（活動結束滿 90 天）';
comment on column public.events.purge_summary is '刪除個資前留下的統計：各狀態的筆數、人數、已收金額';

create index if not exists events_tenant_start_idx on public.events (tenant_id, start_at);

drop trigger if exists events_set_updated_at on public.events;
create trigger events_set_updated_at
  before update on public.events
  for each row execute function public.set_updated_at();

-- 新增活動時自動給報名編號的英文字：這個教練團隊還沒用過的下一個（A…Z、AA…ZZ，共 702 個）
create or replace function public.events_assign_prefix()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n      int := 1;
  v_prefix text;
begin
  if new.signup_prefix <> '' then
    return new;
  end if;
  -- 同一個教練團隊同時新增兩場活動時排隊，不會拿到同一個字
  perform pg_advisory_xact_lock(hashtext('events_prefix:' || new.tenant_id::text));
  loop
    v_prefix := case
      when v_n <= 26 then chr(64 + v_n)
      else chr(65 + (v_n - 27) / 26) || chr(65 + (v_n - 27) % 26)
    end;
    exit when not exists (
      select 1 from public.events where tenant_id = new.tenant_id and signup_prefix = v_prefix
    );
    v_n := v_n + 1;
    if v_n > 702 then
      raise exception 'EVENT_PREFIX_EXHAUSTED';
    end if;
  end loop;
  new.signup_prefix := v_prefix;
  return new;
end;
$$;

revoke execute on function public.events_assign_prefix() from public, anon, authenticated;

drop trigger if exists events_assign_prefix on public.events;
create trigger events_assign_prefix
  before insert on public.events
  for each row execute function public.events_assign_prefix();


-- ---------- 2. 題目 ----------

create table if not exists public.event_questions (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null references public.events(id) on delete cascade,
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  display_order int not null default 0,
  label         text not null,
  help_text     text not null default '',
  kind          text not null,
  is_required   boolean not null default false,
  options       jsonb not null default '[]'::jsonb,
  allow_other   boolean not null default false,
  settings      jsonb not null default '{}'::jsonb,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  constraint event_questions_label_check check (char_length(btrim(label)) between 1 and 100),
  constraint event_questions_help_check check (char_length(help_text) <= 200),
  constraint event_questions_kind_check check (
    kind in ('short_text', 'paragraph', 'single', 'multi', 'dropdown', 'scale', 'date', 'time', 'number')
  ),
  constraint event_questions_options_array_check check (jsonb_typeof(options) = 'array'),
  -- 單選、多選 2～20 個選項；下拉選單 2～50 個；其他題型不可以有選項
  constraint event_questions_options_count_check check (
    (kind in ('single', 'multi') and jsonb_array_length(options) between 2 and 20)
    or (kind = 'dropdown' and jsonb_array_length(options) between 2 and 50)
    or (kind not in ('single', 'multi', 'dropdown') and jsonb_array_length(options) = 0)
  ),
  -- 只有單選、多選可以開「其他」
  constraint event_questions_other_check check (not allow_other or kind in ('single', 'multi')),
  constraint event_questions_settings_check check (jsonb_typeof(settings) = 'object'),
  -- 線性刻度一定要有最小（0 或 1）與最大（2～10）
  constraint event_questions_scale_check check (
    kind <> 'scale'
    or (
      (settings ->> 'min') in ('0', '1')
      and (settings ->> 'max') in ('2', '3', '4', '5', '6', '7', '8', '9', '10')
    )
  )
);

comment on table public.event_questions is '活動報名表單上教練自訂的題目。姓名、電話、人數是固定欄位，不在這裡。';
comment on column public.event_questions.help_text is '題目下方的說明文字（選填）';
comment on column public.event_questions.kind is
  'short_text 簡答／paragraph 段落／single 單選／multi 多選／dropdown 下拉選單／scale 線性刻度／date 日期／time 時間／number 數字';
comment on column public.event_questions.options is '選項文字的陣列，例：["葷","素"]。同一題內不可重複（由應用程式檢查）';
comment on column public.event_questions.allow_other is '單選、多選是否多一個「其他」讓報名者自己填';
comment on column public.event_questions.settings is '線性刻度用：{ "min": 1, "max": 5, "min_label": "很輕鬆", "max_label": "很累" }';
comment on column public.event_questions.is_active is 'false＝已停用：不再出現在表單上，舊的回答仍保留、仍會匯出';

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
  signup_no            int not null,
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
  promoted_at          timestamptz,
  status_before_paid   text,
  paid_at              timestamptz,
  paid_by              uuid references auth.users(id),
  cancelled_at         timestamptz,
  cancelled_by         text,
  cancel_reason        text,
  refund_state         text,
  refund_marked_at     timestamptz,
  refund_marked_by     uuid references auth.users(id),
  access_token         text not null default replace(gen_random_uuid()::text, '-', ''),
  source_hash          text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),

  constraint event_signups_token_unique unique (access_token),
  constraint event_signups_no_unique unique (event_id, signup_no),
  constraint event_signups_name_check check (char_length(btrim(name)) between 1 and 30),
  constraint event_signups_phone_check check (phone ~ '^09[0-9]{8}$'),
  constraint event_signups_headcount_check check (headcount between 1 and 500),
  constraint event_signups_answers_check check (jsonb_typeof(answers) = 'object'),
  constraint event_signups_status_check check (
    status in ('waitlisted', 'awaiting_transfer', 'transfer_reported', 'registered', 'paid', 'expired', 'cancelled')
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
  constraint event_signups_cancelled_check check ((status = 'cancelled') = (cancelled_at is not null)),
  -- 退款紀錄只會出現在已取消的報名上
  constraint event_signups_refund_check check (
    refund_state is null
    or (status = 'cancelled' and refund_state in ('pending', 'refunded', 'not_refunded'))
  )
);

comment on table public.event_signups is '活動報名。報名者沒有帳號，所以姓名電話直接存在這裡。只由 security definer 函式寫入。';
comment on column public.event_signups.signup_no is '這場活動的第幾筆（依送出順序，不重複使用）。報名編號＝events.signup_prefix＋補零到兩位的這個數字，例 B07';
comment on column public.event_signups.phone is '只存數字的台灣手機號碼（09 開頭共 10 碼）';
comment on column public.event_signups.headcount is '這筆報名幾個人；名額與金額都照這個數字算。上限是那場活動的 max_per_signup（由 event_signup_create 檢查），這裡的 500 只是對齊名額上限的保底';
comment on column public.event_signups.answers is
  '題目的回答：{ "<題目 id>": 值 }。簡答、段落、單選、下拉、日期（YYYY-MM-DD）、時間（HH:MM）＝字串；多選＝字串陣列；刻度、數字＝數字。選「其他」時存成「其他：〈他填的文字〉」';
comment on column public.event_signups.status is
  'waitlisted 候補／awaiting_transfer 待付款／transfer_reported 待核對／registered 已報名（現場付款或免費）／paid 已收款／expired 逾期釋出／cancelled 已取消';
comment on column public.event_signups.payment_method is '報名當時活動的付款方式（活動之後不可改，仍存一份）';
comment on column public.event_signups.amount is '報名當時應付的金額＝每人費用 × 人數';
comment on column public.event_signups.hold_expires_at is '名額保留到什麼時候；只對待付款有意義';
comment on column public.event_signups.promoted_at is '從候補轉成正式報名的時間';
comment on column public.event_signups.status_before_paid is '按「已收款」之前的狀態，取消已收款時用來還原';
comment on column public.event_signups.cancelled_by is 'self 報名者自己／tenant 教練／event 活動取消';
comment on column public.event_signups.cancel_reason is '教練取消時填的原因；報名者在結果頁看得到';
comment on column public.event_signups.refund_state is
  '退款紀錄：pending 待處理退款／refunded 已退款／not_refunded 不退款；空＝取消時還沒付過錢。由教練登記，系統不經手錢';
comment on column public.event_signups.access_token is '報名連結用的隨機字串（32 個十六進位字元）。等同這筆報名的鑰匙，不可出現在任何清單、匯出檔或紀錄檔';
comment on column public.event_signups.source_hash is '連線來源做不可還原雜湊後的值，只用來限制送出頻率';

create index if not exists event_signups_event_status_idx on public.event_signups (event_id, status);
create index if not exists event_signups_source_idx on public.event_signups (event_id, source_hash, created_at);
-- 每日整理找過期的待付款用
create index if not exists event_signups_hold_idx
  on public.event_signups (hold_expires_at)
  where status = 'awaiting_transfer';

-- 同一場活動、同一支電話只能有一筆有效的報名（候補也算）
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
       -- 待付款：保留期限還沒到才算佔用。過期的不用等任何程式去改狀態，這裡就不算了。
       -- 候補不佔名額。
       or (s.status = 'awaiting_transfer' and s.hold_expires_at > now())
     );
$$;

comment on function public.event_seats_taken(uuid) is
  '一場活動已佔用的名額數（照人數加總）。名額的算法只寫在這裡，所有入口共用。';

revoke execute on function public.event_seats_taken(uuid) from public, anon, authenticated;
grant execute on function public.event_seats_taken(uuid) to service_role;


-- ---------- 6. 送出報名 ----------
-- 規格 §6。由網站伺服器以後端身分呼叫；沒登入的人與學員帳號不能直接呼叫。
-- 失敗時丟出例外，訊息是規格 §9.3 的代碼（實作時要對齊現有預約函式的寫法與錯誤對照）。
-- p_allow_waitlist：報名者按「送出報名」時傳 false——這時才發現額滿會回
--   EVENT_FULL_CAN_WAITLIST，由畫面問他要不要排候補；他按「排候補」才傳 true。

create or replace function public.event_signup_create(
  p_event_id       uuid,
  p_name           text,
  p_phone          text,
  p_headcount      int,
  p_answers        jsonb,
  p_source_hash    text,
  p_allow_waitlist boolean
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
  v_text     text;
  v_item     text;
  v_others   int;
  v_status   text;
  v_hold     timestamptz;
  v_no       int;
  v_token    text;
begin
  -- 1. 鎖住這場活動，同時搶最後一個名額時只有一筆會成功；報名編號也靠這把鎖不重複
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

  -- 2. 把保留期限已過的待付款改成逾期釋出（規格 §3.3 的第一個時機；名額正確與否不依賴這一步）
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
  if v_count not between 1 and v_event.max_per_signup then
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

  -- 5. 同一支電話只能一筆有效報名（候補也算）
  if exists (
    select 1 from public.event_signups
     where event_id = p_event_id and phone = v_phone
       and status not in ('cancelled', 'expired')
  ) then
    raise exception 'PHONE_ALREADY_SIGNED';
  end if;

  -- 6. 逐題檢查（只看啟用中的題目）
  for v_q in
    select id, kind, is_required, options, allow_other, settings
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

    v_text := v_value #>> '{}';

    if v_q.kind = 'short_text' then
      if jsonb_typeof(v_value) <> 'string' or char_length(v_text) > 100 then
        raise exception 'ANSWER_INVALID';
      end if;

    elsif v_q.kind = 'paragraph' then
      if jsonb_typeof(v_value) <> 'string' or char_length(v_text) > 1000 then
        raise exception 'ANSWER_INVALID';
      end if;

    elsif v_q.kind in ('single', 'dropdown') then
      if jsonb_typeof(v_value) <> 'string' then
        raise exception 'ANSWER_INVALID';
      end if;
      if not (v_q.options @> jsonb_build_array(v_value)) then
        -- 不是選項：只有開了「其他」而且有填文字才接受（「其他：」後面 1～100 字）
        if not v_q.allow_other
           or v_text !~ '^其他：'
           or char_length(btrim(substr(v_text, 4))) not between 1 and 100 then
          raise exception 'ANSWER_INVALID';
        end if;
      end if;

    elsif v_q.kind = 'multi' then
      if jsonb_typeof(v_value) <> 'array' then
        raise exception 'ANSWER_INVALID';
      end if;
      v_others := 0;
      for v_item in select jsonb_array_elements_text(v_value)
      loop
        if not (v_q.options @> jsonb_build_array(v_item)) then
          if not v_q.allow_other
             or v_item !~ '^其他：'
             or char_length(btrim(substr(v_item, 4))) not between 1 and 100 then
            raise exception 'ANSWER_INVALID';
          end if;
          v_others := v_others + 1;
        end if;
      end loop;
      if v_others > 1 then
        raise exception 'ANSWER_INVALID';
      end if;

    elsif v_q.kind = 'scale' then
      if jsonb_typeof(v_value) <> 'number'
         or v_text::numeric <> trunc(v_text::numeric)
         or v_text::numeric not between (v_q.settings ->> 'min')::numeric and (v_q.settings ->> 'max')::numeric then
        raise exception 'ANSWER_INVALID';
      end if;

    elsif v_q.kind = 'number' then
      if jsonb_typeof(v_value) <> 'number'
         or v_text::numeric <> trunc(v_text::numeric)
         or v_text::numeric not between 0 and 99999 then
        raise exception 'ANSWER_INVALID';
      end if;

    elsif v_q.kind = 'date' then
      if jsonb_typeof(v_value) <> 'string' or v_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise exception 'ANSWER_INVALID';
      end if;
      begin
        perform v_text::date;   -- 擋 2026-02-30 這種不存在的日期
      exception when others then
        raise exception 'ANSWER_INVALID';
      end;

    elsif v_q.kind = 'time' then
      if jsonb_typeof(v_value) <> 'string' or v_text !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
        raise exception 'ANSWER_INVALID';
      end if;
    end if;
  end loop;

  -- 7. 正式報名還是候補（規格 §5.5）
  --    名額不夠這筆的人數，或已經有人在候補（空出的名額留給排在前面的人）→ 候補
  if public.event_seats_taken(p_event_id) + v_count > v_event.capacity
     or exists (select 1 from public.event_signups
                 where event_id = p_event_id and status = 'waitlisted') then
    if not v_event.waitlist_enabled
       or (select count(*) from public.event_signups
            where event_id = p_event_id and status = 'waitlisted') >= 50 then
      raise exception 'EVENT_FULL';
    end if;
    if not coalesce(p_allow_waitlist, false) then
      raise exception 'EVENT_FULL_CAN_WAITLIST';
    end if;
    v_status := 'waitlisted';
    v_hold := null;
  elsif v_event.payment_method = 'transfer' then
    v_status := 'awaiting_transfer';
    v_hold := least(now() + make_interval(hours => v_event.transfer_hold_hours), v_event.start_at);
  else
    v_status := 'registered';
    v_hold := null;
  end if;

  -- 8. 寫入。報名編號＝這場活動目前最大的號碼＋1（活動已被鎖住，不會重複；取消的號碼不重用）
  select coalesce(max(signup_no), 0) + 1 into v_no
    from public.event_signups
   where event_id = p_event_id;

  insert into public.event_signups (
    event_id, tenant_id, signup_no, name, phone, headcount, answers,
    status, payment_method, amount, hold_expires_at, source_hash
  ) values (
    p_event_id, v_event.tenant_id, v_no, v_name, v_phone, v_count, v_answers,
    v_status, v_event.payment_method, v_event.fee * v_count, v_hold, p_source_hash
  )
  returning access_token into v_token;

  return v_token;
end;
$$;

comment on function public.event_signup_create(uuid, text, text, int, jsonb, text, boolean) is
  '送出一筆活動報名或候補（規格 §6）。回傳報名連結用的隨機字串。只給後端身分呼叫。';

revoke execute on function public.event_signup_create(uuid, text, text, int, jsonb, text, boolean)
  from public, anon, authenticated;
grant execute on function public.event_signup_create(uuid, text, text, int, jsonb, text, boolean)
  to service_role;


-- ---------- 7. 存取規則 ----------
-- 沒登入的人（anon）：四張表完全不能讀寫。
-- 學員帳號：不是任何教練團隊的成員，policy 條件都不成立，讀不到。
-- 教練團隊成員（Owner 與助教，terry Q12）：可讀寫自己團隊的活動與題目；可讀報名與收款帳號。
-- 報名一律經函式寫入，不開放直接寫。收款帳號只有 Owner 可寫。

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
  using (tenant_id in (select public.current_user_tenant_ids()))
  with check (tenant_id in (select public.current_user_tenant_ids()));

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
  using (tenant_id in (select public.current_user_tenant_ids()))
  with check (tenant_id in (select public.current_user_tenant_ids()));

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
