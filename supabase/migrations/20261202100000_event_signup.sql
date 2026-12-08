-- ============================================================================
-- 活動報名：資料表、存取規則、名額計算、報名與教練動作的函式、防線、每日整理函式
--
-- 【尚未執行；terry 同意後由 terry 執行】
-- 可以在程式上線前先執行：本檔全部是新增，不修改任何既有的表、函式、排程；
--   舊程式不會讀寫這些物件。
-- 可重複執行。
-- 排程的修改（每日工作多呼叫 event_daily_cleanup）在另一個檔：
--   20261202100100_event_signup_cron.sql（上線時才執行，要在本檔之後）
--
-- 2026-12-02 第二版（執行前的修改；與第一版的差別）：
--   1. event_signups 多兩欄：promoted_by（誰按的轉成正式報名）、cancelled_by_user_id（哪位教練取消的），
--      名單才能照示意圖顯示「王教練 12/18 取消」「由候補轉入（王教練）」。
--   2. event_signup_set_paid 多一個參數 p_force：逾期的報名按已收款會超過名額上限時，先回 OVER_CAPACITY。
--   3. event_signup_get：多回 refund_marked_at（結果頁顯示退款日期）；
--      收款帳號只在「待付款、逾期釋出」回傳，已填末 5 碼與已收款不再回傳。
--
-- 2026-12-07 第三版（執行前的修改；terry 12/7 看板第 2 題「全部照建議」，系統檢視 E3）：
--   同一來源的頻率限制放寬（司令 12/7 定數字）：
--     event_signup_create（送出報名）：10 分鐘 5 筆 → 30 筆、一天 20 筆 → 120 筆。
--     event_signup_find（查詢我的報名）：10 分鐘 5 次 → 30 次（原本就沒有一天的上限）。
--   原因：同一個場地 Wi-Fi 的人連線位址相同，第 6 個人就報不了名、查不了。
--   門檻只寫在兩支函式開頭的常數；程式端不寫數字。
--   另外：拿不到連線位址時，網站改傳 null（不限制），不再讓所有人共用一個 'unknown' 額度（只改程式）。
--
-- 語法與行為檢查：2026-12-02 在本機的記憶體版 Postgres（PGlite，不連任何真實資料庫）
--   連跑兩次通過，並逐一呼叫每支函式的每個分支、每條防線；前置的表與函式是用空殼代替的，
--   所以「與正式庫現有物件相容」這一點仍要以正式庫為準。
--
-- 規格：docs/superpowers/specs/2026-11-30-event-signup-design.md
--       （資料表異動提案在 §19；函式介面在 §9.2；錯誤代碼在 §9.3）
-- 前置條件：已存在 public.tenants、public.tenant_members、public.set_updated_at()、
--           public.is_platform_admin()、public.current_user_tenant_ids()、
--           public.current_user_owner_tenant_ids()、auth.uid()
--
-- 這個檔做了什麼（白話）：
--   1. 新增「活動」表 events                                    〔規格 §19 #1、#1a〕
--   2. 新增「題目」表 event_questions（9 種題型）                〔規格 §19 #2、#2a〕
--   3. 新增「報名」表 event_signups（含候補、報名編號、退款紀錄） 〔規格 §19 #3、#3a〕
--   4. 新增「收款帳號」表 tenant_payment_settings                〔規格 §19 #4〕
--   5. 內部小函式：保留期限、報名編號、是否佔名額、電話是否已有有效報名、是否為教練團隊成員
--   6. 新增函式 event_seats_taken：算一場活動已佔用幾個名額       〔規格 §19 #5〕
--   7. 新增函式 event_signup_create：送出一筆報名或候補          〔規格 §19 #6〕
--   8. 給網站伺服器（後端身分）呼叫的 4 支函式：
--        event_signup_get           打開報名連結
--        event_signup_find          查詢我的報名（手機＋姓名）
--        event_signup_report_transfer 填末 5 碼
--        event_signup_cancel_self   報名者自己取消
--   9. 給登入的教練團隊成員（Owner、助教）呼叫的 4 支函式：
--        event_signups_refresh      打開名單或匯出前，把過期的待付款改成逾期釋出
--        event_signup_set_paid      已收款／取消已收款
--        event_signup_tenant_action 請他重填、轉成正式報名、恢復報名、取消報名、登記退款
--        event_cancel               取消活動
--  10. 防線（教練是直接寫 events、event_questions，規格 §5.10 的限制用 trigger 守住）：
--        有人報名後不可改費用、付款方式、幾天內不退費；名額上限不可低於已佔用；
--        活動狀態只能照規定轉換；取消活動只能經 event_cancel；
--        帶活動的教練必須是同一個教練團隊的啟用中成員；
--        有人報名後題目不可改題型、不可刪除、選項不可刪或改文字（可加選項、調整順序）；
--        每場題目最多 30 題
--  11. 每日整理函式 event_daily_cleanup()（本檔只建立函式；排進每日工作在另一個檔）
--  12. 四張表的存取規則：沒登入的人與學員帳號完全不能讀寫；
--      教練團隊成員（Owner、助教）可讀寫自己團隊的活動與題目、可讀報名；
--      收款帳號只有 Owner 可寫                                      〔規格 §19 #7〕
--  13. ★【terry 2026-12-02 已同意】
--      「查詢我的報名」的次數限制：第五張表 event_lookup_attempts（只記活動、來源雜湊、時間），
--      event_signup_find 換成多一個來源參數的版本（同一來源同一場 10 分鐘最多 30 次；12/7 從 5 放寬）。
--      第 13 段整段拿掉時：event_signup_find 留在第 8 段的三個參數版本（找不到丟 SIGNUP_NOT_FOUND、
--      沒有次數限制）；event_daily_cleanup 會自動略過查詢紀錄（先確認這張表存在才清）。
--
-- 錯誤的丟法：raise exception '<代碼>'，找不到＝errcode P0002；權限不符＝42501；
--   其他（狀態不符、格式不對等）＝P0001。畫面依代碼對照規格 §9.3 的訊息。
--
-- 這個檔「沒有」包含的：
--   - 活動擋住同時間時段（規格 §13.1）：要改現有的 public_bookable_slots、
--     book_with_purchase、reschedule_booking，等影響清單過了另外起草
--   - 每日工作 cleanup-cron-history 的修改：在 20261202100100_event_signup_cron.sql
--
-- 與既有物件的接觸點（全部是「新物件指向既有物件」，既有物件本身不改）：
--   外鍵指向既有表：tenants(id)（五張新表的 tenant_id，on delete cascade）、
--     auth.users(id)（events.created_by、event_signups.paid_by、event_signups.promoted_by、
--       event_signups.cancelled_by_user_id、event_signups.refund_marked_by、
--     tenant_payment_settings.updated_by，on delete set null）
--   用到的既有函式：set_updated_at()、is_platform_admin()、current_user_tenant_ids()、
--     current_user_owner_tenant_ids()、auth.uid()
--   讀到的既有表：tenant_members（檢查帶活動的教練）、tenants（分辨是否因刪教練團隊而連帶刪除）
--   對既有表加 trigger、policy、grant：沒有
--
-- 執行前先確認（應該都查不到，代表名稱沒有被用掉）：
--   select tablename from pg_tables
--    where schemaname = 'public'
--      and tablename in ('events','event_questions','event_signups','tenant_payment_settings');
--   select proname from pg_proc
--    where pronamespace = 'public'::regnamespace
--      and (proname like 'event%' or proname = 'events_assign_prefix');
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
--   select tgname from pg_trigger
--    where tgrelid in ('public.events'::regclass, 'public.event_questions'::regclass)
--      and tgname in ('events_guard', 'event_questions_guard');
--   -- 預期 2 列
--   select has_table_privilege('anon', 'public.event_signups', 'select');            -- 預期 false
--   select has_table_privilege('anon', 'public.tenant_payment_settings', 'select');  -- 預期 false
--   select has_function_privilege('anon',
--     'public.event_signup_create(uuid,text,text,int,jsonb,text,boolean)', 'execute');   -- 預期 false
--   select has_function_privilege('authenticated',
--     'public.event_signup_get(text)', 'execute');                                     -- 預期 false
--   select has_function_privilege('service_role',
--     'public.event_signup_get(text)', 'execute');                                     -- 預期 true
--   select has_function_privilege('anon',
--     'public.event_signup_set_paid(uuid,boolean,boolean)', 'execute');                         -- 預期 false
--   select has_function_privilege('authenticated',
--     'public.event_signup_set_paid(uuid,boolean,boolean)', 'execute');                         -- 預期 true
--   select has_function_privilege('authenticated',
--     'public.event_daily_cleanup()', 'execute');                                       -- 預期 false
--   -- 第 13 段（terry 2026-12-02 已同意）有執行時：
--   select rowsecurity from pg_tables where schemaname = 'public' and tablename = 'event_lookup_attempts';  -- true
--   select count(*) from pg_policies where tablename = 'event_lookup_attempts';                           -- 0
--   select has_table_privilege('authenticated', 'public.event_lookup_attempts', 'select');                -- false
--   select has_function_privilege('service_role',
--     'public.event_signup_find(uuid,text,text,text)', 'execute');                       -- 預期 true
--
-- 回滾（還沒有任何活動資料時才可以直接用；有資料時先跟 terry 確認）：
--   先退掉掛在本檔之上的檔（有執行過才需要），順序：
--     1. 20261204100000_event_slot_blocking.sql 的「還原」——它的預約表檢查會讀活動表，
--        活動表先刪掉的話，之後每一筆預約都會失敗（資料庫不會擋這個刪除）。
--     2. 20261204100100_event_signup_followups.sql 的「還原」。
--     3. 20261202100100_event_signup_cron.sql 的「還原」，把每日工作改回去。
--   drop function if exists public.event_daily_cleanup();
--   drop function if exists public.event_cancel(uuid, text);
--   drop function if exists public.event_signup_tenant_action(uuid, text, text, boolean);
--   drop function if exists public.event_signup_set_paid(uuid, boolean, boolean);
--   drop function if exists public.event_signups_refresh(uuid);
--   drop function if exists public.event_signup_cancel_self(text);
--   drop function if exists public.event_signup_report_transfer(text, text);
--   drop function if exists public.event_signup_find(uuid, text, text);
--   drop function if exists public.event_signup_find(uuid, text, text, text);
--   drop table if exists public.event_lookup_attempts;
--   drop function if exists public.event_signup_get(text);
--   drop function if exists public.event_signup_create(uuid, text, text, int, jsonb, text, boolean);
--   drop function if exists public.event_seats_taken(uuid);
--   drop table if exists public.event_signups;
--   drop table if exists public.event_questions;
--   drop table if exists public.events;
--   drop table if exists public.tenant_payment_settings;
--   drop function if exists public.events_assign_prefix();
--   drop function if exists public.events_guard();
--   drop function if exists public.event_questions_guard();
--   drop function if exists public.event_require_tenant_member(uuid);
--   drop function if exists public.event_signup_phone_taken(uuid, text, uuid);
--   drop function if exists public.event_signup_occupies(text, timestamptz);
--   drop function if exists public.event_signup_code(text, int);
--   drop function if exists public.event_hold_deadline(timestamptz, int);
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
  -- 刪除使用者帳號時改成空白，不擋現有的刪帳號流程
  created_by          uuid references auth.users(id) on delete set null,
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
  -- 取消原因 1～200 字（由 event_cancel 寫入）
  constraint events_cancel_reason_check check (
    cancel_reason is null or char_length(cancel_reason) between 1 and 200
  ),
  -- 個資刪除時間與刪除前的統計同時有或同時沒有
  constraint events_purged_check check ((signups_purged_at is null) = (purge_summary is null))
);

comment on table public.events is '活動：教練辦的一次性團體活動。不扣堂數、與服務和時段無關。';
comment on column public.events.code is '活動頁網址用的代碼，同一個教練團隊內不重複';
comment on column public.events.signup_prefix is '報名編號開頭的英文字（A、B…Z、AA…），新增時由 trigger 自動給，同一個教練團隊內不重複';
comment on column public.events.time_changed_at is '有人報名後最後一次改活動時間的時間（由 events_guard 自動填）；報名結果頁用來顯示「活動時間已更改」';
comment on column public.events.host_member_ids is '帶活動的教練（tenant_members.id）。用於擋住他們同時間的時段、決定通知給誰。由 events_guard 檢查：至少一位、都是同一個教練團隊的啟用中成員';
comment on column public.events.max_per_signup is '一筆報名最多幾人，教練每場自己填（1＝不能幫別人報）；不得超過名額上限 capacity';
comment on column public.events.waitlist_enabled is '額滿後是否接受候補';
comment on column public.events.fee is '每人費用（元，整數）。0＝免費';
comment on column public.events.payment_method is 'free 免費／transfer 報名後轉帳／onsite 現場付款';
comment on column public.events.transfer_hold_hours is '轉帳的報名，名額保留幾小時';
comment on column public.events.no_refund_days is '活動開始前幾天內取消不退費；0＝報名後不退費。只用來顯示說明，系統不自動判定退不退';
comment on column public.events.refund_note is '取消與退費說明的補充文字（教練可編輯）';
comment on column public.events.signup_close_at is '報名截止時間；空白＝活動開始時間';
comment on column public.events.notify_new_signup is '每有一筆新報名是否通知教練';
comment on column public.events.status is 'draft 草稿／open 開放報名／closed 停止報名／cancelled 已取消（只能經 event_cancel）';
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
      raise exception 'EVENT_PREFIX_EXHAUSTED' using errcode = 'P0001';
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

comment on table public.event_questions is '活動報名表單上教練自訂的題目。姓名、電話、人數是固定欄位，不在這裡。每場最多 30 題（含停用，由 event_questions_guard 檢查）';
comment on column public.event_questions.help_text is '題目下方的說明文字（選填）';
comment on column public.event_questions.kind is
  'short_text 簡答／paragraph 段落／single 單選／multi 多選／dropdown 下拉選單／scale 線性刻度／date 日期／time 時間／number 數字';
comment on column public.event_questions.options is '選項文字的陣列，例：["葷","素"]。同一題內不可重複（由應用程式檢查）';
comment on column public.event_questions.allow_other is '單選、多選是否多一個「其他」讓報名者自己填';
comment on column public.event_questions.settings is '線性刻度用：{ "min": 1, "max": 5, "min_label": "很輕鬆", "max_label": "很累" }';
comment on column public.event_questions.is_active is 'false＝已停用：不再出現在表單上，舊的回答仍保留、仍會匯出。有人報名後要刪題目只能停用';

create index if not exists event_questions_event_idx on public.event_questions (event_id, display_order);

drop trigger if exists event_questions_set_updated_at on public.event_questions;
create trigger event_questions_set_updated_at
  before update on public.event_questions
  for each row execute function public.set_updated_at();


-- ---------- 3. 報名 ----------

create table if not exists public.event_signups (
  id                   uuid primary key default gen_random_uuid(),
  -- 不寫 on delete（預設 NO ACTION：整句結束時才檢查）。
  --   刪除教練團隊時 tenants 會連帶刪 events 與 event_signups，兩者都刪完才檢查，不會被擋。
  --   單獨刪一場有報名的活動仍然會被擋（events_guard 也會先擋下登入者）。
  event_id             uuid not null references public.events(id),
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
  promoted_by          uuid references auth.users(id) on delete set null,
  status_before_paid   text,
  paid_at              timestamptz,
  paid_by              uuid references auth.users(id) on delete set null,
  cancelled_at         timestamptz,
  cancelled_by         text,
  cancelled_by_user_id uuid references auth.users(id) on delete set null,
  cancel_reason        text,
  refund_state         text,
  refund_marked_at     timestamptz,
  refund_marked_by     uuid references auth.users(id) on delete set null,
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
  -- 按「已收款」之前的狀態只會是這四種（取消已收款時用來還原）
  constraint event_signups_before_paid_check check (
    status_before_paid is null
    or status_before_paid in ('awaiting_transfer', 'transfer_reported', 'registered', 'expired')
  ),
  constraint event_signups_cancelled_by_check check (
    cancelled_by is null or cancelled_by in ('self', 'tenant', 'event')
  ),
  constraint event_signups_cancelled_check check ((status = 'cancelled') = (cancelled_at is not null)),
  -- 教練取消時填的原因 1～200 字
  constraint event_signups_cancel_reason_check check (
    cancel_reason is null or char_length(cancel_reason) between 1 and 200
  ),
  -- 退款紀錄只會出現在已取消的報名上
  constraint event_signups_refund_check check (
    refund_state is null
    or (status = 'cancelled' and refund_state in ('pending', 'refunded', 'not_refunded'))
  )
);

comment on table public.event_signups is '活動報名。報名者沒有帳號，所以姓名電話直接存在這裡。只由 security definer 函式寫入。';
comment on column public.event_signups.signup_no is '這場活動的第幾筆（依送出順序，不重複使用）。報名編號＝events.signup_prefix＋至少兩位數的這個數字，例 B07、B123（見 event_signup_code）';
comment on column public.event_signups.phone is '只存數字的台灣手機號碼（09 開頭共 10 碼）';
comment on column public.event_signups.headcount is '這筆報名幾個人；名額與金額都照這個數字算。上限是那場活動的 max_per_signup（由 event_signup_create 檢查），這裡的 500 只是對齊名額上限的保底';
comment on column public.event_signups.answers is
  '題目的回答：{ "<題目 id>": 值 }。簡答、段落、單選、下拉、日期（YYYY-MM-DD）、時間（HH:MM）＝字串；多選＝字串陣列；刻度、數字＝數字。選「其他」時存成「其他：〈他填的文字〉」';
comment on column public.event_signups.status is
  'waitlisted 候補／awaiting_transfer 待付款／transfer_reported 待核對／registered 已報名（現場付款或免費）／paid 已收款／expired 逾期釋出／cancelled 已取消';
comment on column public.event_signups.payment_method is '報名當時活動的付款方式（活動之後不可改，仍存一份）';
comment on column public.event_signups.amount is '報名當時應付的金額＝每人費用 × 人數';
comment on column public.event_signups.hold_expires_at is '名額保留到什麼時候；只對待付款有意義（算法見 event_hold_deadline）';
comment on column public.event_signups.promoted_at is '從候補轉成正式報名的時間';
comment on column public.event_signups.promoted_by is '按「轉成正式報名」的教練（名單上顯示是誰轉的）；帳號刪除後清空';
comment on column public.event_signups.status_before_paid is '按「已收款」之前的狀態，取消已收款時用來還原';
comment on column public.event_signups.cancelled_by is 'self 報名者自己／tenant 教練／event 活動取消';
comment on column public.event_signups.cancelled_by_user_id is '教練取消報名、或取消整場活動時，按下去的那位教練（名單上顯示是誰取消的）；報名者自己取消時是空的；帳號刪除後清空';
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
  updated_by     uuid references auth.users(id) on delete set null,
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


-- ---------- 5. 內部小函式（不開放任何登入者或後端身分直接呼叫） ----------

-- 保留期限（規格 §3.4）：min(現在 + 保留時數, 活動開始時間)。
-- 活動已經開始時（只有教練在活動開始後手動恢復、轉正、請他重填才會遇到）改成「現在 + 保留時數」，
-- 否則期限會落在過去、一建立就過期。
create or replace function public.event_hold_deadline(p_start_at timestamptz, p_hours int)
returns timestamptz
language sql
stable
set search_path = public
as $$
  select case
    when p_start_at <= now() then now() + make_interval(hours => p_hours)
    else least(now() + make_interval(hours => p_hours), p_start_at)
  end;
$$;

comment on function public.event_hold_deadline(timestamptz, int) is
  '轉帳報名的名額保留期限。算法只寫在這裡，送出報名、轉成正式報名、恢復、請他重填、取消已收款共用。';

revoke execute on function public.event_hold_deadline(timestamptz, int) from public, anon, authenticated;

-- 報名編號＝活動英文字＋至少兩位數的流水號（B07、B12、B123）。
-- 不用 lpad(…, 2, '0')：lpad 遇到三位數會截掉尾巴（123 → 12）。
create or replace function public.event_signup_code(p_prefix text, p_no int)
returns text
language sql
immutable
set search_path = public
as $$
  select p_prefix || case when p_no < 10 then '0' || p_no::text else p_no::text end;
$$;

revoke execute on function public.event_signup_code(text, int) from public, anon, authenticated;

-- 這一筆現在有沒有佔名額（與 event_seats_taken 的條件相同）
create or replace function public.event_signup_occupies(p_status text, p_hold_expires_at timestamptz)
returns boolean
language sql
stable
set search_path = public
as $$
  select p_status in ('registered', 'transfer_reported', 'paid')
      or (p_status = 'awaiting_transfer' and p_hold_expires_at > now());
$$;

revoke execute on function public.event_signup_occupies(text, timestamptz) from public, anon, authenticated;

-- 同一場活動裡，除了 p_except 這一筆以外，這支電話是否已有有效報名。
-- 逾期釋出的報名要變回有效（補填末 5 碼、恢復報名、按已收款）前要先查，
-- 否則同一支電話在逾期後又報了一筆時，會撞到 event_signups_active_phone_unique。
create or replace function public.event_signup_phone_taken(p_event_id uuid, p_phone text, p_except uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.event_signups
     where event_id = p_event_id and phone = p_phone and id <> p_except
       and status not in ('cancelled', 'expired')
  );
$$;

revoke execute on function public.event_signup_phone_taken(uuid, text, uuid) from public, anon, authenticated;

-- 呼叫者必須是這個教練團隊的啟用中成員（Owner 或助教）。平台管理者不是成員就不行（不可代操作）。
create or replace function public.event_require_tenant_member(p_tenant_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null
     or p_tenant_id is null
     or p_tenant_id not in (select public.current_user_tenant_ids()) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
end;
$$;

revoke execute on function public.event_require_tenant_member(uuid) from public, anon, authenticated;


-- ---------- 6. 名額計算 ----------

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


-- ---------- 7. 送出報名 ----------
-- 規格 §6。由網站伺服器以後端身分呼叫；沒登入的人與學員帳號不能直接呼叫。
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
  -- 同一來源對同一場活動的頻率上限（含被取消與逾期的）。只改這裡；程式端不寫這兩個數字。
  -- 2026-12-07 從 5／20 放寬：同一個場地 Wi-Fi 的人連線位址相同（系統檢視 E3）。
  c_burst_limit constant int := 30;   -- 10 分鐘內
  c_daily_limit constant int := 120;  -- 一天內
begin
  -- 1. 鎖住這場活動，同時搶最後一個名額時只有一筆會成功；報名編號也靠這把鎖不重複
  select * into v_event from public.events where id = p_event_id for update;
  if not found or v_event.status = 'draft' then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_event.status <> 'open' then
    raise exception 'EVENT_NOT_OPEN' using errcode = 'P0001';
  end if;
  if now() >= coalesce(v_event.signup_close_at, v_event.start_at) then
    raise exception 'SIGNUP_CLOSED' using errcode = 'P0001';
  end if;

  -- 2. 把保留期限已過的待付款改成逾期釋出（規格 §3.3 的第一個時機；名額正確與否不依賴這一步）
  update public.event_signups
     set status = 'expired'
   where event_id = p_event_id
     and status = 'awaiting_transfer'
     and hold_expires_at <= now();

  -- 3. 基本欄位
  if char_length(v_name) not between 1 and 30 then
    raise exception 'NAME_INVALID' using errcode = 'P0001';
  end if;
  if v_phone !~ '^09[0-9]{8}$' then
    raise exception 'PHONE_INVALID' using errcode = 'P0001';
  end if;
  if v_count not between 1 and v_event.max_per_signup then
    raise exception 'HEADCOUNT_INVALID' using errcode = 'P0001';
  end if;
  if jsonb_typeof(v_answers) <> 'object' then
    raise exception 'ANSWER_INVALID' using errcode = 'P0001';
  end if;

  -- 4. 同一個來源的頻率：10 分鐘 c_burst_limit 筆、一天 c_daily_limit 筆（含被取消與逾期的）
  --    p_source_hash 是 null（網站拿不到連線位址）時不限制，不讓所有人共用一個額度
  if p_source_hash is not null then
    if (select count(*) from public.event_signups
         where event_id = p_event_id and source_hash = p_source_hash
           and created_at > now() - interval '10 minutes') >= c_burst_limit
       or (select count(*) from public.event_signups
            where event_id = p_event_id and source_hash = p_source_hash
              and created_at > now() - interval '1 day') >= c_daily_limit then
      raise exception 'TOO_MANY_ATTEMPTS' using errcode = 'P0001';
    end if;
  end if;

  -- 5. 同一支電話只能一筆有效報名（候補也算）
  if exists (
    select 1 from public.event_signups
     where event_id = p_event_id and phone = v_phone
       and status not in ('cancelled', 'expired')
  ) then
    raise exception 'PHONE_ALREADY_SIGNED' using errcode = 'P0001';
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
        raise exception 'ANSWER_REQUIRED' using errcode = 'P0001';
      end if;
      continue;
    end if;

    v_text := v_value #>> '{}';

    if v_q.kind = 'short_text' then
      if jsonb_typeof(v_value) <> 'string' or char_length(v_text) > 100 then
        raise exception 'ANSWER_INVALID' using errcode = 'P0001';
      end if;

    elsif v_q.kind = 'paragraph' then
      if jsonb_typeof(v_value) <> 'string' or char_length(v_text) > 1000 then
        raise exception 'ANSWER_INVALID' using errcode = 'P0001';
      end if;

    elsif v_q.kind in ('single', 'dropdown') then
      if jsonb_typeof(v_value) <> 'string' then
        raise exception 'ANSWER_INVALID' using errcode = 'P0001';
      end if;
      if not (v_q.options @> jsonb_build_array(v_value)) then
        -- 不是選項：只有開了「其他」而且有填文字才接受（「其他：」後面 1～100 字）
        if not v_q.allow_other
           or v_text !~ '^其他：'
           or char_length(btrim(substr(v_text, 4))) not between 1 and 100 then
          raise exception 'ANSWER_INVALID' using errcode = 'P0001';
        end if;
      end if;

    elsif v_q.kind = 'multi' then
      if jsonb_typeof(v_value) <> 'array' then
        raise exception 'ANSWER_INVALID' using errcode = 'P0001';
      end if;
      v_others := 0;
      for v_item in select jsonb_array_elements_text(v_value)
      loop
        if not (v_q.options @> jsonb_build_array(v_item)) then
          if not v_q.allow_other
             or v_item !~ '^其他：'
             or char_length(btrim(substr(v_item, 4))) not between 1 and 100 then
            raise exception 'ANSWER_INVALID' using errcode = 'P0001';
          end if;
          v_others := v_others + 1;
        end if;
      end loop;
      if v_others > 1 then
        raise exception 'ANSWER_INVALID' using errcode = 'P0001';
      end if;

    elsif v_q.kind = 'scale' then
      if jsonb_typeof(v_value) <> 'number'
         or v_text::numeric <> trunc(v_text::numeric)
         or v_text::numeric not between (v_q.settings ->> 'min')::numeric and (v_q.settings ->> 'max')::numeric then
        raise exception 'ANSWER_INVALID' using errcode = 'P0001';
      end if;

    elsif v_q.kind = 'number' then
      if jsonb_typeof(v_value) <> 'number'
         or v_text::numeric <> trunc(v_text::numeric)
         or v_text::numeric not between 0 and 99999 then
        raise exception 'ANSWER_INVALID' using errcode = 'P0001';
      end if;

    elsif v_q.kind = 'date' then
      if jsonb_typeof(v_value) <> 'string' or v_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise exception 'ANSWER_INVALID' using errcode = 'P0001';
      end if;
      begin
        perform v_text::date;   -- 擋 2026-02-30 這種不存在的日期
      exception when others then
        raise exception 'ANSWER_INVALID' using errcode = 'P0001';
      end;

    elsif v_q.kind = 'time' then
      if jsonb_typeof(v_value) <> 'string' or v_text !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
        raise exception 'ANSWER_INVALID' using errcode = 'P0001';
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
      raise exception 'EVENT_FULL' using errcode = 'P0001';
    end if;
    if not coalesce(p_allow_waitlist, false) then
      raise exception 'EVENT_FULL_CAN_WAITLIST' using errcode = 'P0001';
    end if;
    v_status := 'waitlisted';
    v_hold := null;
  elsif v_event.payment_method = 'transfer' then
    v_status := 'awaiting_transfer';
    v_hold := public.event_hold_deadline(v_event.start_at, v_event.transfer_hold_hours);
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


-- ---------- 8. 給後端身分呼叫的函式（報名結果頁、查詢我的報名） ----------

-- 8-1. 打開報名連結（規格 §5.6、§3.3 第二個時機）
create or replace function public.event_signup_get(p_access_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_s            public.event_signups%rowtype;
  v_e            public.events%rowtype;
  v_position     int;
  v_bank         jsonb;
  v_bank_missing boolean := false;
begin
  select * into v_s from public.event_signups where access_token = p_access_token;
  if not found then
    raise exception 'SIGNUP_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- 待付款而且期限已過 → 這一筆改成逾期釋出。只有要改的時候才鎖活動（先活動、後報名）。
  if v_s.status = 'awaiting_transfer' and v_s.hold_expires_at <= now() then
    perform 1 from public.events where id = v_s.event_id for update;
    update public.event_signups
       set status = 'expired'
     where id = v_s.id
       and status = 'awaiting_transfer'
       and hold_expires_at <= now();
    select * into v_s from public.event_signups where id = v_s.id;
    if not found then
      raise exception 'SIGNUP_NOT_FOUND' using errcode = 'P0002';
    end if;
  end if;

  select * into v_e from public.events where id = v_s.event_id;

  -- 候補順位：同一場候補中、比它早送出的筆數 + 1
  if v_s.status = 'waitlisted' then
    select count(*)::int + 1 into v_position
      from public.event_signups
     where event_id = v_s.event_id and status = 'waitlisted' and signup_no < v_s.signup_no;
  end if;

  -- 收款帳號只給「還需要轉帳」的報名：轉帳的活動，而且狀態是待付款或逾期釋出（規格 §5.6）。
  -- 已填末 5 碼、已收款的不再回傳（錢已經轉了，不需要再看帳號）；候補、已取消的也不回傳。
  if v_s.payment_method = 'transfer' and v_s.status in ('awaiting_transfer', 'expired') then
    select jsonb_build_object(
             'bank_name', p.bank_name,
             'bank_code', p.bank_code,
             'account_number', p.account_number,
             'account_name', p.account_name
           )
      into v_bank
      from public.tenant_payment_settings p
     where p.tenant_id = v_s.tenant_id;
    v_bank_missing := v_bank is null;
  end if;

  -- 不回傳 access_token、source_hash
  return jsonb_build_object(
    'signup', jsonb_build_object(
      'id', v_s.id,
      'signup_code', public.event_signup_code(v_e.signup_prefix, v_s.signup_no),
      'name', v_s.name,
      'phone', v_s.phone,
      'headcount', v_s.headcount,
      'answers', v_s.answers,
      'status', v_s.status,
      'payment_method', v_s.payment_method,
      'amount', v_s.amount,
      'transfer_last5', v_s.transfer_last5,
      'transfer_reported_at', v_s.transfer_reported_at,
      'hold_expires_at', v_s.hold_expires_at,
      'promoted_at', v_s.promoted_at,
      'paid_at', v_s.paid_at,
      'cancelled_at', v_s.cancelled_at,
      'cancelled_by', v_s.cancelled_by,
      'cancel_reason', v_s.cancel_reason,
      'refund_state', v_s.refund_state,
      'refund_marked_at', v_s.refund_marked_at,
      'created_at', v_s.created_at,
      'waitlist_position', v_position
    ),
    'event', jsonb_build_object(
      'id', v_e.id,
      'tenant_id', v_e.tenant_id,
      'code', v_e.code,
      'title', v_e.title,
      'description', v_e.description,
      'location', v_e.location,
      'start_at', v_e.start_at,
      'end_at', v_e.end_at,
      'time_changed_at', v_e.time_changed_at,
      'status', v_e.status,
      'cancel_reason', v_e.cancel_reason,
      'fee', v_e.fee,
      'payment_method', v_e.payment_method,
      'no_refund_days', v_e.no_refund_days,
      'refund_note', v_e.refund_note
    ),
    -- 全部題目（含停用的）：結果頁用來顯示回答
    'questions', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id', q.id,
                 'label', q.label,
                 'kind', q.kind,
                 'options', q.options,
                 'is_active', q.is_active,
                 'display_order', q.display_order
               )
               order by q.display_order, q.created_at
             )
        from public.event_questions q
       where q.event_id = v_e.id
    ), '[]'::jsonb),
    'bank', v_bank,
    'bank_missing', v_bank_missing
  );
end;
$$;

comment on function public.event_signup_get(text) is
  '報名結果頁：回傳這筆報名、活動、題目；符合規格 §5.6 時才帶收款帳號。順手把這一筆過期的待付款改成逾期釋出。只給後端身分呼叫。';

revoke execute on function public.event_signup_get(text) from public, anon, authenticated;
grant execute on function public.event_signup_get(text) to service_role;

-- 8-2. 查詢我的報名（規格 §4.1、§11）——沒有次數限制的版本
-- ※ 第 13 段（terry 2026-12-02 已同意）會建立有次數限制的四個參數版本，並把這個三個參數的版本刪掉。
--   第 13 段拿掉時才會用到這一支；那時伺服器端要自己擋短時間內大量查詢。
create or replace function public.event_signup_find(p_event_id uuid, p_phone text, p_name text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_name  text := btrim(coalesce(p_name, ''));
  v_token text;
begin
  -- 有效的那一筆優先；沒有有效的就回最新的一筆
  select access_token into v_token
    from public.event_signups
   where event_id = p_event_id and phone = v_phone and name = v_name
   order by (status not in ('cancelled', 'expired')) desc, signup_no desc
   limit 1;
  if v_token is null then
    -- 不透露是電話不對還是姓名不對
    raise exception 'SIGNUP_NOT_FOUND' using errcode = 'P0002';
  end if;
  return v_token;
end;
$$;

comment on function public.event_signup_find(uuid, text, text) is
  '查詢我的報名：手機（去掉非數字）與姓名（去頭尾空白）都相符才回傳報名連結用的字串。尚無頻率限制。只給後端身分呼叫。';

revoke execute on function public.event_signup_find(uuid, text, text) from public, anon, authenticated;
grant execute on function public.event_signup_find(uuid, text, text) to service_role;

-- 8-3. 填末 5 碼（規格 §5.6）
create or replace function public.event_signup_report_transfer(p_access_token text, p_last5 text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event_id uuid;
  v_e        public.events%rowtype;
  v_s        public.event_signups%rowtype;
  v_first    boolean;
begin
  if p_last5 is null or p_last5 !~ '^[0-9]{5}$' then
    raise exception 'LAST5_INVALID' using errcode = 'P0001';
  end if;

  select event_id into v_event_id from public.event_signups where access_token = p_access_token;
  if not found then
    raise exception 'SIGNUP_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- 先活動、後報名
  select * into v_e from public.events where id = v_event_id for update;
  select * into v_s from public.event_signups where access_token = p_access_token for update;
  if not found then
    raise exception 'SIGNUP_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_s.payment_method <> 'transfer' or v_s.status in ('waitlisted', 'registered', 'cancelled') then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if v_s.status = 'paid' then
    raise exception 'ALREADY_PAID' using errcode = 'P0001';
  end if;

  v_first := v_s.transfer_last5 is null;

  if v_s.status = 'expired'
     or (v_s.status = 'awaiting_transfer' and v_s.hold_expires_at <= now()) then
    -- 過了保留期限才來填：還有名額才收（這一筆目前不佔名額，event_seats_taken 不含它）
    if public.event_seats_taken(v_e.id) + v_s.headcount > v_e.capacity then
      -- 丟例外會回滾這個交易的所有修改，所以這裡不先改成逾期釋出；
      -- 資料庫那一欄由其他時機（規格 §3.3）負責改。
      raise exception 'HOLD_EXPIRED_FULL' using errcode = 'P0001';
    end if;
    if v_s.status = 'expired' and public.event_signup_phone_taken(v_e.id, v_s.phone, v_s.id) then
      raise exception 'PHONE_ALREADY_SIGNED' using errcode = 'P0001';
    end if;
  end if;

  -- awaiting_transfer（期限內或剛確認還有名額）、transfer_reported（修改）、expired（重新佔用）
  update public.event_signups
     set status = 'transfer_reported',
         transfer_last5 = p_last5,
         transfer_reported_at = now()
   where id = v_s.id;

  return jsonb_build_object(
    'status', 'transfer_reported',
    'first_report', v_first,
    'event_id', v_e.id,
    'tenant_id', v_e.tenant_id,
    'event_title', v_e.title,
    'signup_code', public.event_signup_code(v_e.signup_prefix, v_s.signup_no),
    'name', v_s.name
  );
end;
$$;

comment on function public.event_signup_report_transfer(text, text) is
  '報名者填或修改轉帳末 5 碼（規格 §5.6）。first_report＝這次是不是第一次填（伺服器用來決定要不要通知教練）。只給後端身分呼叫。';

revoke execute on function public.event_signup_report_transfer(text, text) from public, anon, authenticated;
grant execute on function public.event_signup_report_transfer(text, text) to service_role;

-- 8-4. 報名者自己取消（規格 §5.9 (a)）
create or replace function public.event_signup_cancel_self(p_access_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event_id uuid;
  v_e        public.events%rowtype;
  v_s        public.event_signups%rowtype;
  v_freed    int := 0;
  v_waiting  int;
begin
  select event_id into v_event_id from public.event_signups where access_token = p_access_token;
  if not found then
    raise exception 'SIGNUP_NOT_FOUND' using errcode = 'P0002';
  end if;
  select * into v_e from public.events where id = v_event_id for update;
  select * into v_s from public.event_signups where access_token = p_access_token for update;
  if not found then
    raise exception 'SIGNUP_NOT_FOUND' using errcode = 'P0002';
  end if;

  if v_s.status in ('transfer_reported', 'paid') then
    raise exception 'CANCEL_NEEDS_COACH' using errcode = 'P0001';
  end if;

  -- 已經取消的：不報錯，照樣回傳（重複按不出錯）
  if v_s.status <> 'cancelled' then
    -- 取消前有佔名額才算空出（候補、逾期釋出、待付款但期限已過＝0）
    if public.event_signup_occupies(v_s.status, v_s.hold_expires_at) then
      v_freed := v_s.headcount;
    end if;
    update public.event_signups
       set status = 'cancelled',
           cancelled_at = now(),
           cancelled_by = 'self',
           refund_state = null
     where id = v_s.id;
  end if;

  select count(*)::int into v_waiting
    from public.event_signups
   where event_id = v_e.id and status = 'waitlisted';

  return jsonb_build_object(
    'status', 'cancelled',
    'freed_seats', v_freed,
    'waitlist_count', v_waiting,
    'event_id', v_e.id,
    'tenant_id', v_e.tenant_id,
    'event_title', v_e.title
  );
end;
$$;

comment on function public.event_signup_cancel_self(text) is
  '報名者自己取消還沒付款的報名（規格 §5.9 (a)）。已填末 5 碼或已收款的回 CANCEL_NEEDS_COACH。只給後端身分呼叫。';

revoke execute on function public.event_signup_cancel_self(text) from public, anon, authenticated;
grant execute on function public.event_signup_cancel_self(text) to service_role;


-- ---------- 9. 給登入的教練團隊成員（Owner、助教）呼叫的函式 ----------
-- 開頭一律檢查呼叫者是這筆報名／活動所屬教練團隊的啟用中成員（event_require_tenant_member）；
-- 平台管理者不是成員就不行（不可代操作）。

-- 9-1. 教練打開名單或匯出前呼叫（規格 §3.3 第三個時機）
create or replace function public.event_signups_refresh(p_event_id uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_rows      int;
begin
  select tenant_id into v_tenant_id from public.events where id = p_event_id;
  if not found then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform public.event_require_tenant_member(v_tenant_id);

  perform 1 from public.events where id = p_event_id for update;
  update public.event_signups
     set status = 'expired'
   where event_id = p_event_id
     and status = 'awaiting_transfer'
     and hold_expires_at <= now();
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;

comment on function public.event_signups_refresh(uuid) is
  '把這場活動過期的待付款改成逾期釋出，回傳筆數。教練打開名單或匯出前呼叫。';

revoke execute on function public.event_signups_refresh(uuid) from public, anon;
grant execute on function public.event_signups_refresh(uuid) to authenticated;

-- 9-2. 已收款／取消已收款（規格 §5.8）
create or replace function public.event_signup_set_paid(
  p_signup_id uuid,
  p_paid      boolean,
  p_force     boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event_id  uuid;
  v_tenant_id uuid;
  v_e         public.events%rowtype;
  v_s         public.event_signups%rowtype;
  v_status    text;
begin
  select event_id, tenant_id into v_event_id, v_tenant_id
    from public.event_signups where id = p_signup_id;
  if not found then
    raise exception 'SIGNUP_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform public.event_require_tenant_member(v_tenant_id);

  select * into v_e from public.events where id = v_event_id for update;
  select * into v_s from public.event_signups where id = p_signup_id for update;
  if not found then
    raise exception 'SIGNUP_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_paid is null then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;

  if p_paid then
    -- 待核對、待付款（不論期限過了沒）、逾期釋出、現場付款・未收 → 已收款
    if not (
      v_s.status in ('transfer_reported', 'awaiting_transfer', 'expired')
      or (v_s.status = 'registered' and v_s.payment_method = 'onsite')
    ) then
      raise exception 'NOT_ALLOWED' using errcode = 'P0001';
    end if;
    if v_s.status = 'expired' and public.event_signup_phone_taken(v_e.id, v_s.phone, v_s.id) then
      raise exception 'PHONE_ALREADY_SIGNED' using errcode = 'P0001';
    end if;
    -- 這一筆目前不佔名額（逾期釋出、或待付款但期限已過）時，按已收款等於重新佔用名額：
    -- 會超過名額上限就先回 OVER_CAPACITY，畫面確認後帶 p_force = true 再呼叫（與轉成正式報名、恢復報名相同）。
    if not public.event_signup_occupies(v_s.status, v_s.hold_expires_at)
       and not coalesce(p_force, false)
       and public.event_seats_taken(v_e.id) + v_s.headcount > v_e.capacity then
      raise exception 'OVER_CAPACITY' using errcode = 'P0001';
    end if;
    update public.event_signups
       set status = 'paid',
           status_before_paid = v_s.status,
           paid_at = now(),
           paid_by = auth.uid()
     where id = v_s.id;
    v_status := 'paid';
  else
    -- 取消已收款：回到按之前的狀態
    if v_s.status <> 'paid' or v_s.status_before_paid is null then
      raise exception 'NOT_ALLOWED' using errcode = 'P0001';
    end if;
    if v_s.status_before_paid in ('awaiting_transfer', 'expired') then
      -- 回到待付款，保留期限從現在重新算
      v_status := 'awaiting_transfer';
      update public.event_signups
         set status = 'awaiting_transfer',
             hold_expires_at = public.event_hold_deadline(v_e.start_at, v_e.transfer_hold_hours),
             status_before_paid = null,
             paid_at = null,
             paid_by = null
       where id = v_s.id;
    else
      v_status := v_s.status_before_paid;
      update public.event_signups
         set status = v_s.status_before_paid,
             status_before_paid = null,
             paid_at = null,
             paid_by = null
       where id = v_s.id;
    end if;
  end if;

  return jsonb_build_object('status', v_status);
end;
$$;

comment on function public.event_signup_set_paid(uuid, boolean, boolean) is
  '教練按「已收款」（p_paid=true）或「取消已收款」（false）。逾期的報名按已收款會超過名額上限時回 OVER_CAPACITY，確認後帶 p_force=true。Owner 與助教都可以。';

revoke execute on function public.event_signup_set_paid(uuid, boolean, boolean) from public, anon;
grant execute on function public.event_signup_set_paid(uuid, boolean, boolean) to authenticated;

-- 9-3. 教練對一筆報名的其他動作（規格 §5.8）
--   request_refill      請他重填末 5 碼：待核對 → 待付款（期限重算、末 5 碼清空）
--   promote             轉成正式報名：候補 → 待付款（轉帳）／已報名（其他）
--   restore             恢復報名：逾期釋出、或待付款但期限已過 → 待付款（期限重算）
--   cancel              取消報名：除了已取消以外都可以；必填原因（1～200 字）
--   refund_refunded／refund_not_refunded／refund_pending  登記退款（只對已取消且有退款紀錄的）
--   promote、restore 會超過名額上限時回 OVER_CAPACITY；畫面確認後帶 p_force = true 再呼叫。
create or replace function public.event_signup_tenant_action(
  p_signup_id uuid,
  p_action    text,
  p_reason    text,
  p_force     boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event_id  uuid;
  v_tenant_id uuid;
  v_e         public.events%rowtype;
  v_s         public.event_signups%rowtype;
  -- 去頭尾空白：換行、定位字元、全形空白都算（與現有取消預約的寫法相同）
  v_reason    text := nullif(regexp_replace(coalesce(p_reason, ''), '^[\s　]+|[\s　]+$', '', 'g'), '');
  v_freed     int := 0;
  v_waiting   int;
begin
  select event_id, tenant_id into v_event_id, v_tenant_id
    from public.event_signups where id = p_signup_id;
  if not found then
    raise exception 'SIGNUP_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform public.event_require_tenant_member(v_tenant_id);

  select * into v_e from public.events where id = v_event_id for update;
  select * into v_s from public.event_signups where id = p_signup_id for update;
  if not found then
    raise exception 'SIGNUP_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_action = 'request_refill' then
    if v_s.status <> 'transfer_reported' then
      raise exception 'NOT_ALLOWED' using errcode = 'P0001';
    end if;
    update public.event_signups
       set status = 'awaiting_transfer',
           transfer_last5 = null,
           transfer_reported_at = null,
           hold_expires_at = public.event_hold_deadline(v_e.start_at, v_e.transfer_hold_hours)
     where id = v_s.id;

  elsif p_action in ('promote', 'restore') then
    if p_action = 'promote' and v_s.status <> 'waitlisted' then
      raise exception 'NOT_ALLOWED' using errcode = 'P0001';
    end if;
    if p_action = 'restore' and (
      v_s.payment_method <> 'transfer'
      or not (v_s.status = 'expired'
              or (v_s.status = 'awaiting_transfer' and v_s.hold_expires_at <= now()))
    ) then
      raise exception 'NOT_ALLOWED' using errcode = 'P0001';
    end if;
    if v_s.status = 'expired' and public.event_signup_phone_taken(v_e.id, v_s.phone, v_s.id) then
      raise exception 'PHONE_ALREADY_SIGNED' using errcode = 'P0001';
    end if;
    -- 這一筆目前不佔名額（候補、逾期），所以加上它的人數看會不會超過
    if not coalesce(p_force, false)
       and public.event_seats_taken(v_e.id) + v_s.headcount > v_e.capacity then
      raise exception 'OVER_CAPACITY' using errcode = 'P0001';
    end if;
    update public.event_signups
       set status = case when v_s.payment_method = 'transfer' then 'awaiting_transfer' else 'registered' end,
           hold_expires_at = case
             when v_s.payment_method = 'transfer'
               then public.event_hold_deadline(v_e.start_at, v_e.transfer_hold_hours)
             else null
           end,
           promoted_at = case when p_action = 'promote' then now() else promoted_at end,
           promoted_by = case when p_action = 'promote' then auth.uid() else promoted_by end
     where id = v_s.id;

  elsif p_action = 'cancel' then
    if v_s.status = 'cancelled' then
      raise exception 'NOT_ALLOWED' using errcode = 'P0001';
    end if;
    if v_reason is null or char_length(v_reason) > 200 then
      raise exception 'REASON_REQUIRED' using errcode = 'P0001';
    end if;
    if public.event_signup_occupies(v_s.status, v_s.hold_expires_at) then
      v_freed := v_s.headcount;
    end if;
    update public.event_signups
       set status = 'cancelled',
           cancelled_at = now(),
           cancelled_by = 'tenant',
           cancelled_by_user_id = auth.uid(),
           cancel_reason = v_reason,
           -- 待核對（可能已經轉帳）或已收款 → 待處理退款；其他沒付過錢 → 沒有退款紀錄
           refund_state = case when v_s.status in ('paid', 'transfer_reported') then 'pending' end
     where id = v_s.id;

  elsif p_action in ('refund_refunded', 'refund_not_refunded', 'refund_pending') then
    if v_s.status <> 'cancelled' or v_s.refund_state is null then
      raise exception 'NOT_ALLOWED' using errcode = 'P0001';
    end if;
    update public.event_signups
       set refund_state = substr(p_action, 8),
           refund_marked_at = case when p_action = 'refund_pending' then null else now() end,
           refund_marked_by = case when p_action = 'refund_pending' then null else auth.uid() end
     where id = v_s.id;

  else
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;

  select * into v_s from public.event_signups where id = p_signup_id;
  select count(*)::int into v_waiting
    from public.event_signups
   where event_id = v_e.id and status = 'waitlisted';

  return jsonb_build_object(
    'status', v_s.status,
    'refund_state', v_s.refund_state,
    'freed_seats', v_freed,
    'waitlist_count', v_waiting,
    'event_id', v_e.id,
    'tenant_id', v_e.tenant_id,
    'event_title', v_e.title,
    'signup_code', public.event_signup_code(v_e.signup_prefix, v_s.signup_no),
    'name', v_s.name
  );
end;
$$;

comment on function public.event_signup_tenant_action(uuid, text, text, boolean) is
  '教練對一筆報名的動作：request_refill、promote、restore、cancel、refund_refunded、refund_not_refunded、refund_pending（規格 §5.8）。Owner 與助教都可以。';

revoke execute on function public.event_signup_tenant_action(uuid, text, text, boolean) from public, anon;
grant execute on function public.event_signup_tenant_action(uuid, text, text, boolean) to authenticated;

-- 9-4. 取消活動（規格 §5.10）
create or replace function public.event_cancel(p_event_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_e         public.events%rowtype;
  v_reason    text := nullif(regexp_replace(coalesce(p_reason, ''), '^[\s　]+|[\s　]+$', '', 'g'), '');
  v_cancelled int;
  v_pending   int;
begin
  select * into v_e from public.events where id = p_event_id;
  if not found then
    raise exception 'EVENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  perform public.event_require_tenant_member(v_e.tenant_id);

  select * into v_e from public.events where id = p_event_id for update;
  if v_e.status not in ('open', 'closed') then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if v_reason is null or char_length(v_reason) > 200 then
    raise exception 'REASON_REQUIRED' using errcode = 'P0001';
  end if;

  -- 讓 events_guard 放行這一場的取消（只在這個交易內有效，做完立刻清掉）
  perform set_config('app.event_cancel_id', p_event_id::text, true);
  update public.events
     set status = 'cancelled',
         cancel_reason = v_reason,
         cancelled_at = now()
   where id = p_event_id;
  perform set_config('app.event_cancel_id', '', true);

  -- 所有還沒取消的報名一起取消；付過錢（已收款、待核對）的進待處理退款
  with changed as (
    update public.event_signups
       set refund_state = case when status in ('paid', 'transfer_reported') then 'pending' end,
           status = 'cancelled',
           cancelled_at = now(),
           cancelled_by = 'event',
           cancelled_by_user_id = auth.uid()
     where event_id = p_event_id
       and status <> 'cancelled'
    returning refund_state
  )
  select count(*)::int, (count(*) filter (where refund_state = 'pending'))::int
    into v_cancelled, v_pending
    from changed;

  return jsonb_build_object('cancelled_signups', v_cancelled, 'refund_pending', v_pending);
end;
$$;

comment on function public.event_cancel(uuid, text) is
  '取消活動（只限開放報名、停止報名的活動），所有報名一起取消；付過錢的進待處理退款。Owner 與助教都可以。';

revoke execute on function public.event_cancel(uuid, text) from public, anon;
grant execute on function public.event_cancel(uuid, text) to authenticated;


-- ---------- 10. 防線：活動與題目 ----------
-- 教練端是在存取規則下直接寫 events、event_questions，規格 §5.10 的限制在這裡守住。
-- 「誰可以改」的限制只擋登入者；伺服器端管理用連線（service role、資料庫管理連線，沒有登入者）不擋，
--   與 tenant_members_guard_privileged_columns 相同。
-- 「資料正確」的規則不論誰寫入都檢查：帶活動的教練、題目的教練團隊、題目上限、自動填時間更改。
-- 只能由函式做的修改（取消活動、刪除個資），由該函式在交易內設定 app.* 標記放行：
--   event_cancel      → app.event_cancel_id ＝ 那場活動的 id
--   event_daily_cleanup → app.event_purge_id ＝ 那場活動的 id
-- 登入者經由網站無法自己設定這兩個標記。

create or replace function public.events_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid         uuid := auth.uid();
  v_has_signups boolean := false;
begin
  -- 刪除：只有草稿而且沒有任何報名才可以。
  -- 因為刪除教練團隊而連帶刪除時不擋：那時所屬的 tenants 那一列已經不在了。
  if tg_op = 'DELETE' then
    if v_uid is not null
       and exists (select 1 from public.tenants where id = old.tenant_id)
       and (old.status <> 'draft'
            or exists (select 1 from public.event_signups where event_id = old.id)) then
      raise exception 'EVENT_NOT_DELETABLE' using errcode = 'P0001';
    end if;
    return old;
  end if;

  -- 帶活動的教練：至少一位、都是同一個教練團隊的啟用中成員（新增時、或有改時）
  if tg_op = 'INSERT' or new.host_member_ids is distinct from old.host_member_ids then
    if coalesce(cardinality(new.host_member_ids), 0) = 0
       or exists (
         select 1
           from unnest(new.host_member_ids) as h(member_id)
          where not exists (
            select 1 from public.tenant_members m
             where m.id = h.member_id
               and m.tenant_id = new.tenant_id
               and m.status = 'active'
          )
       ) then
      raise exception 'HOST_INVALID' using errcode = 'P0001';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    v_has_signups := exists (select 1 from public.event_signups where event_id = old.id);
    -- 有人報名後改時間：自動記下更改時間（報名結果頁顯示「活動時間已更改」）
    if v_has_signups
       and (new.start_at is distinct from old.start_at or new.end_at is distinct from old.end_at) then
      new.time_changed_at := now();
    end if;
  end if;

  -- 以下只擋登入者
  if v_uid is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- 新增時只能是草稿或直接開放報名；取消與個資刪除的欄位不可帶值
    if new.status not in ('draft', 'open')
       or new.cancel_reason is not null or new.cancelled_at is not null
       or new.signups_purged_at is not null or new.purge_summary is not null then
      raise exception 'NOT_ALLOWED' using errcode = '42501';
    end if;
    if new.status = 'open' and new.payment_method = 'transfer'
       and not exists (select 1 from public.tenant_payment_settings where tenant_id = new.tenant_id) then
      raise exception 'PAYMENT_ACCOUNT_MISSING' using errcode = 'P0001';
    end if;
    return new;
  end if;

  -- 以下是 UPDATE
  -- 不可改的欄位
  if new.tenant_id is distinct from old.tenant_id
     or new.code is distinct from old.code
     or new.signup_prefix is distinct from old.signup_prefix
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;

  -- 個資刪除的欄位：只能由 event_daily_cleanup 改
  if (new.signups_purged_at is distinct from old.signups_purged_at
      or new.purge_summary is distinct from old.purge_summary)
     and current_setting('app.event_purge_id', true) is distinct from old.id::text then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;

  -- 狀態
  if new.status is distinct from old.status
     or new.cancel_reason is distinct from old.cancel_reason
     or new.cancelled_at is distinct from old.cancelled_at then
    if old.status = 'cancelled' then
      -- 已取消的活動不可再改回其他狀態，取消原因與時間也不可改
      raise exception 'NOT_ALLOWED' using errcode = '42501';
    elsif new.status = 'cancelled'
          or new.cancel_reason is distinct from old.cancel_reason
          or new.cancelled_at is distinct from old.cancelled_at then
      -- 取消只能經 event_cancel
      if current_setting('app.event_cancel_id', true) is distinct from old.id::text then
        raise exception 'NOT_ALLOWED' using errcode = '42501';
      end if;
    elsif not (
      (old.status = 'draft' and new.status = 'open')
      or (old.status = 'open' and new.status = 'closed')
      or (old.status = 'closed' and new.status = 'open')
    ) then
      raise exception 'NOT_ALLOWED' using errcode = '42501';
    end if;
  end if;

  -- 開放報名的轉帳活動：一定要先設定收款帳號
  if new.status = 'open' and new.payment_method = 'transfer'
     and (old.status <> 'open' or old.payment_method <> 'transfer')
     and not exists (select 1 from public.tenant_payment_settings where tenant_id = new.tenant_id) then
    raise exception 'PAYMENT_ACCOUNT_MISSING' using errcode = 'P0001';
  end if;

  -- 有人報名後（不論狀態）：費用、付款方式、幾天內不退費不可改
  if v_has_signups
     and (new.fee is distinct from old.fee
          or new.payment_method is distinct from old.payment_method
          or new.no_refund_days is distinct from old.no_refund_days) then
    raise exception 'EVENT_LOCKED_FIELD' using errcode = 'P0001';
  end if;

  -- 名額上限不可低於已佔用
  if new.capacity is distinct from old.capacity
     and new.capacity < public.event_seats_taken(old.id) then
    raise exception 'CAPACITY_BELOW_TAKEN' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

revoke execute on function public.events_guard() from public, anon, authenticated;

drop trigger if exists events_guard on public.events;
create trigger events_guard
  before insert or update or delete on public.events
  for each row execute function public.events_guard();

create or replace function public.event_questions_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_tenant_id uuid;
  v_count     int;
begin
  if tg_op = 'DELETE' then
    if v_uid is null then
      return old;
    end if;
    -- 鎖住活動，與送出報名排隊（送出報名也是先鎖活動）。
    -- 活動或教練團隊已經不在＝因為刪活動或刪教練團隊而連帶刪除，不擋。
    perform 1 from public.events where id = old.event_id for update;
    if not found or not exists (select 1 from public.tenants where id = old.tenant_id) then
      return old;
    end if;
    if exists (select 1 from public.event_signups where event_id = old.event_id) then
      raise exception 'QUESTION_LOCKED' using errcode = 'P0001';
    end if;
    return old;
  end if;

  select tenant_id into v_tenant_id from public.events where id = new.event_id for update;
  -- 活動不存在時交給外鍵擋
  if found and new.tenant_id is distinct from v_tenant_id then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;

  -- 每場最多 30 題（含停用）
  if tg_op = 'INSERT' or new.event_id is distinct from old.event_id then
    select count(*)::int into v_count from public.event_questions where event_id = new.event_id;
    if v_count >= 30 then
      raise exception 'QUESTION_LIMIT' using errcode = 'P0001';
    end if;
  end if;

  if v_uid is null or tg_op = 'INSERT' then
    return new;
  end if;

  -- 以下是登入者的 UPDATE
  if new.event_id is distinct from old.event_id then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  -- 有人報名後：不可改題型；選項只能加、不能刪（改選項文字＝刪掉再加，一樣擋；調整順序可以）。
  -- 「其他」的開關不擋。
  if (new.kind is distinct from old.kind or not (new.options @> old.options))
     and exists (select 1 from public.event_signups where event_id = old.event_id) then
    raise exception 'QUESTION_LOCKED' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

revoke execute on function public.event_questions_guard() from public, anon, authenticated;

drop trigger if exists event_questions_guard on public.event_questions;
create trigger event_questions_guard
  before insert or update or delete on public.event_questions
  for each row execute function public.event_questions_guard();


-- ---------- 11. 每日整理（逾期釋出改狀態＋活動結束 90 天刪除報名個資） ----------
-- 規格 §3.3 第四個時機、§12.1。本檔只建立函式；
-- 排進現有的每日工作 cleanup-cron-history 在 20261202100100_event_signup_cron.sql。
--   a. 把全部活動裡「待付款而且保留期限已過」的報名改成「逾期釋出」。
--      （平常由報名、打開報名連結、教練開名單時順手改；這裡是保底，整天沒人碰的活動最晚隔天也會改好。
--        名額本身不靠這一步，算名額時過期的本來就不算。）
--   b. 活動結束滿 90 天（已取消的從取消時間起算）：先把統計存到 events.purge_summary，
--      再刪除那場活動全部的報名資料（姓名、電話、回答、末 5 碼、報名連結）。刪了救不回來。
--      那場活動的「查詢我的報名」次數紀錄也一起刪（第 13 段有執行時）。
--   c. 刪除一天前的「查詢我的報名」次數紀錄（第 13 段有執行時）。
-- 函式內部出任何錯都只記警告、不往外丟，所以不會連累同一個每日工作裡原本的清排程紀錄。

create or replace function public.event_daily_cleanup()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expired int := 0;
  v_purged  int := 0;
  v_lookups int := 0;
  v_event   record;
  -- 查詢紀錄表（第 13 段，待 terry 同意）存在才清；用動態 SQL，第 13 段拿掉時這支照樣能建立、能跑
  v_has_lookups boolean := to_regclass('public.event_lookup_attempts') is not null;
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
    -- 讓 events_guard 放行這一場的個資刪除欄位
    perform set_config('app.event_purge_id', v_event.id::text, true);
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
    perform set_config('app.event_purge_id', '', true);

    delete from public.event_signups where event_id = v_event.id;
    if v_has_lookups then
      execute 'delete from public.event_lookup_attempts where event_id = $1' using v_event.id;
    end if;
    v_purged := v_purged + 1;
  end loop;

  -- c. 「查詢我的報名」的次數紀錄只留一天
  if v_has_lookups then
    execute 'delete from public.event_lookup_attempts where created_at < now() - interval ''1 day''';
    get diagnostics v_lookups = row_count;
  end if;

  return jsonb_build_object(
    'expired', v_expired,
    'purged_events', v_purged,
    'lookup_attempts_deleted', v_lookups
  );
exception when others then
  -- 不往外丟：同一個每日工作裡原本的清排程紀錄不能被這裡連累
  raise warning 'event_daily_cleanup failed: %', sqlerrm;
  return jsonb_build_object('error', true);
end;
$$;

comment on function public.event_daily_cleanup() is
  '活動報名的每日整理：過期的待付款改成逾期釋出；活動結束滿 90 天刪除報名個資並留下統計。由每日工作 cleanup-cron-history 呼叫。';

revoke execute on function public.event_daily_cleanup() from public, anon, authenticated;


-- ---------- 12. 存取規則 ----------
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


-- ============================================================================
-- ---------- 13. 「查詢我的報名」的次數限制 ----------
-- 【terry 2026-12-02 已同意】
--   本段從這一行到檔尾自成一段。拿掉後：event_signup_find 留在第 8 段的三個參數版本
--   （找不到丟 SIGNUP_NOT_FOUND、沒有次數限制）；event_daily_cleanup 會自動略過查詢紀錄。
-- 規格 §11「用『查詢我的報名』撈資料：……一樣受頻率限制」。
-- ============================================================================

create table if not exists public.event_lookup_attempts (
  id          bigint generated always as identity primary key,
  event_id    uuid not null references public.events(id) on delete cascade,
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  source_hash text not null,
  created_at  timestamptz not null default now()
);

comment on table public.event_lookup_attempts is
  '「查詢我的報名」的查詢紀錄，只用來數查詢次數，不含姓名電話。只由 event_signup_find 寫入；每日整理刪除一天前的紀錄。';
comment on column public.event_lookup_attempts.source_hash is '連線來源做不可還原雜湊後的值（與 event_signups.source_hash 同一種）';

create index if not exists event_lookup_attempts_source_idx
  on public.event_lookup_attempts (event_id, source_hash, created_at);

-- 開啟列級權限、不建立任何 policy：沒登入的人與登入者都不能直接讀寫
alter table public.event_lookup_attempts enable row level security;
revoke all on public.event_lookup_attempts from anon, authenticated;

-- 換掉第 8 段沒有次數限制的版本
drop function if exists public.event_signup_find(uuid, text, text);

-- 查詢我的報名（有次數限制）
--   p_source_hash 不是 null 時：同一場活動、同一個來源 10 分鐘內已有 c_lookup_burst_limit（30）筆紀錄 → TOO_MANY_ATTEMPTS；
--   否則先寫一筆紀錄再查（不論查不查得到都算一次）。
--   ★ 查不到時「回傳 null」而不是丟例外：丟例外會把剛寫的紀錄一起回滾，查不到就不會被計數。
--     呼叫端（網站伺服器）要把 null 當成「找不到這筆報名」，畫面不可透露是電話不對還是姓名不對。
--   活動不存在時直接回 null、不寫紀錄。
--   手機去掉非數字、姓名去頭尾空白後都相符才算；有多筆時回有效的那一筆，沒有有效的回最新的一筆。
create or replace function public.event_signup_find(
  p_event_id    uuid,
  p_phone       text,
  p_name        text,
  p_source_hash text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant_id uuid;
  v_phone     text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_name      text := btrim(coalesce(p_name, ''));
  v_token     text;
  -- 同一來源對同一場活動 10 分鐘內最多查幾次。只改這裡；程式端不寫這個數字。
  -- 2026-12-07 從 5 放寬：同一個場地 Wi-Fi 的人連線位址相同（系統檢視 E3）。沒有一天的上限。
  c_lookup_burst_limit constant int := 30;
begin
  select tenant_id into v_tenant_id from public.events where id = p_event_id;
  if not found then
    return null;
  end if;

  if p_source_hash is not null then
    if (select count(*) from public.event_lookup_attempts
         where event_id = p_event_id and source_hash = p_source_hash
           and created_at > now() - interval '10 minutes') >= c_lookup_burst_limit then
      raise exception 'TOO_MANY_ATTEMPTS' using errcode = 'P0001';
    end if;
    insert into public.event_lookup_attempts (event_id, tenant_id, source_hash)
    values (p_event_id, v_tenant_id, p_source_hash);
  end if;

  select access_token into v_token
    from public.event_signups
   where event_id = p_event_id and phone = v_phone and name = v_name
   order by (status not in ('cancelled', 'expired')) desc, signup_no desc
   limit 1;

  return v_token;   -- 查不到＝null（見上方說明）
end;
$$;

comment on function public.event_signup_find(uuid, text, text, text) is
  '查詢我的報名（有次數限制：同一來源同一場 10 分鐘 30 次）。查不到回 null（不丟例外，才會計數）。只給後端身分呼叫。';

revoke execute on function public.event_signup_find(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.event_signup_find(uuid, text, text, text) to service_role;
