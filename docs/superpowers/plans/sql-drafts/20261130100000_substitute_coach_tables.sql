-- ============================================================================
-- 代課（換教練上課）— 資料表
-- 【草稿，尚未執行、尚未做語法檢查；需 terry 同意後由 terry 執行】可重複執行。只新增，不動既有資料。
-- 規格：docs/superpowers/specs/2026-11-30-substitute-coach-design.md（§3、§5.2、§5.8、§9、§18）
-- 版本：第二版（2026-11-30，依 terry 對問題 8、9 的決定更新；對應規格 §18 的 #1～#6）
-- 前置：預約流程改版 v2 第 2 階段的資料表與函式已執行（代課的函式會用到它們；本檔本身只依賴第 1 階段）。
--
-- 與第 2 階段的分工（2026-11-30，terry 同意）：
--   「取消、改期、關閉時段、簽到、請假時讓等待中的代課申請失效」要在 8 支第 2 階段函式各加一行。
--   那 8 行【已併入第 2 階段的草稿】（20261127100100、20261127100200），呼叫一支空殼函式
--   void_pending_substitution(uuid, uuid, text)——第 2 階段時什麼都不做、不碰本檔的資料表。
--   所以本檔不含那 8 行，也不必排進第 2 階段的執行順序。
--   代課上線時，代課的函式檔（實作計畫才寫，不是本檔）用 create or replace 把空殼換成真的內容。
--
-- 白話說明：
--   1. 新表 substitution_requests（代課申請）。                                    〔規格 §18 #1、#4〕
--      一列＝一次「請某位教練代某一堂課」，從發起到結束。
--      一對一的課會記下是哪一筆預約（要等那位學員同意）；團體課不記預約（學員只收通知）。
--      同一個時段同時只能有一筆還在等回覆的申請。
--      只能經由資料庫函式寫入；讀取：Owner 看整個租戶、原教練與代課教練看自己的、平台管理員唯讀。
--      學員不直接讀這張表，改由函式 booking_substitution_info 提供（教練還沒同意前，學員不該看到）。
--      其中兩個欄位是給「代課保留」用的：
--        hold_slot_id          代課教練同意後，替這堂課佔住他那段時間的「保留時段」。只有等學員回覆時有值。
--        hold_closed_slot_ids  佔住時先收起來的、代課教練自己的空時段。沒成立時靠它還原；結束後留著當紀錄。
--   2. 時段 availability_slots 的狀態多一個允許的值 held（代課保留）。不加欄位。       〔規格 §18 #5〕
--      保留時段是一筆真的時段，所以既有的「同一位教練同一時間只能有一個時段」限制
--      （availability_slots_no_overlap，只排除已取消的）會自動把它算進去。
--      學員看不到保留時段：既有的讀取權限只開放 available／pending 給學員。
--   3. 時段 availability_slots 加一個觸發器（新增、修改、刪除都檢查）：               〔規格 §18 #2、#5〕
--      (a) 登入者不得直接變更時段的負責成員（member_id）。只有代課成立的函式可以換
--          （函式會先在同一個交易裡留下記號 app.substitution_slot_id）。
--      (b) 登入者不得直接新增、修改、刪除保留時段，也不得把一般時段改成保留。
--          只有佔住與釋放的函式可以（函式會先在同一個交易裡留下記號 app.substitution_hold）。
--      伺服器端管理用連線（沒有登入者）不受影響。
--      背景：既有的權限政策 slots_update 沒有限制欄位，Owner 現在可以直接把時段的教練改成別人。
--   4. 平台設定新增兩筆：                                                          〔規格 §18 #3、#6〕
--        substitution_reply_lead_hours   代課回覆期限（開課前幾小時），初始值 2（terry 11/30 決議 1）
--        substitution_max_customer_asks  同一堂課最多問學員幾次，初始值 2（terry 11/30 決議 8）
--
-- 執行前先確認（時段狀態限制當初沒有自己取名，下面的名稱是依建表語法推定的）：
--   select conname, pg_get_constraintdef(oid)
--     from pg_constraint
--    where conrelid = 'public.availability_slots'::regclass and contype = 'c';
--   -- 應該看到 availability_slots_status_check：status in (available, pending, booked, cancelled)
--   -- 名稱不同、或允許的值不是這四個 → 先不要執行，回報後改草稿。
--
-- 執行後驗證：
--   select relrowsecurity from pg_class where relname = 'substitution_requests';            -- true
--   select policyname, cmd from pg_policies where tablename = 'substitution_requests';      -- 只有 1 條 SELECT
--   select indexname from pg_indexes where tablename = 'substitution_requests';             -- 含 substitution_requests_one_open
--   select pg_get_constraintdef(oid) from pg_constraint
--    where conrelid = 'public.availability_slots'::regclass
--      and conname = 'availability_slots_status_check';                                     -- 含 held
--   select tgname, tgtype from pg_trigger
--    where tgrelid = 'public.availability_slots'::regclass
--      and tgname = 'availability_slots_guard_member';                                      -- 1 列
--   select key, value from public.platform_settings
--    where key in ('substitution_reply_lead_hours', 'substitution_max_customer_asks');      -- 2 列，值都是 2
--
-- 回滾（尚無資料時；有保留時段存在時要先釋放）：
--   delete from public.platform_settings
--    where key in ('substitution_reply_lead_hours', 'substitution_max_customer_asks');
--   drop trigger if exists availability_slots_guard_member on public.availability_slots;
--   drop function if exists public.availability_slots_guard_member();
--   drop table if exists public.substitution_requests;
--   delete from public.availability_slots where status = 'held';
--   alter table public.availability_slots drop constraint if exists availability_slots_status_check;
--   alter table public.availability_slots add constraint availability_slots_status_check
--     check (status in ('available', 'pending', 'booked', 'cancelled'));
-- ============================================================================

-- ---------- 1. 時段狀態多一個值：held（代課保留） ----------
-- 只放寬允許的值，既有資料不受影響。
alter table public.availability_slots
  drop constraint if exists availability_slots_status_check;
alter table public.availability_slots
  add constraint availability_slots_status_check
  check (status in ('available', 'pending', 'booked', 'cancelled', 'held'));

comment on column public.availability_slots.status is
  'available 可預約 / pending 待確認 / booked 已預約 / cancelled 已取消（關閉） / held 代課保留（只由代課的函式建立與刪除，沒有預約）';

-- ---------- 2. 代課申請 ----------
create table if not exists public.substitution_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  slot_id uuid not null references public.availability_slots(id) on delete cascade,
  -- 一對一：需要這位學員同意的那筆預約。團體課：空值。
  booking_id uuid references public.bookings(id) on delete cascade,
  from_member_id uuid not null references public.tenant_members(id),
  to_member_id uuid not null references public.tenant_members(id),
  initiated_by uuid not null references auth.users(id),
  initiator_role text not null check (initiator_role in ('owner', 'staff')),
  -- 發起人給代課教練的一句話（選填）
  note text check (note is null or char_length(note) <= 500),
  status text not null default 'awaiting_coach'
    check (status in ('awaiting_coach', 'awaiting_customer', 'effective',
                      'coach_declined', 'customer_declined', 'expired',
                      'withdrawn', 'void')),
  -- 回覆期限：發起時算好存下來，之後不因設定變更而改變
  reply_deadline_at timestamptz not null,
  -- 代課教練回覆的時間。Owner 指定自己代課時沒有這一步，發起的當下就填。
  -- 「這筆預約問過學員幾次」＝ coach_replied_at 有值、而且狀態不是 coach_declined 的申請筆數（規格 §5.2 第 6 點）
  coach_replied_at timestamptz,
  customer_replied_at timestamptz,
  effective_at timestamptz,
  closed_at timestamptz,
  -- 逾時時卡在哪一關
  closed_stage text check (closed_stage is null or closed_stage in ('coach', 'customer')),
  -- 已失效的原因
  close_cause text check (close_cause is null or close_cause in (
    'booking_cancelled', 'booking_rescheduled', 'slot_closed', 'leave_requested',
    'checked_in', 'coach_unavailable', 'member_removed')),
  -- 代課保留：替這堂課佔住代課教練那段時間的保留時段（狀態 held）。
  -- 保留時段被管理連線刪掉時自動清空（規格 §7 的 F10 靠這個發現「保留不見了」）。
  hold_slot_id uuid references public.availability_slots(id) on delete set null,
  -- 佔住時先收起來的、代課教練自己的空時段。釋放時還原成可預約；結束後不清空，留著當紀錄。
  hold_closed_slot_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  constraint substitution_requests_members_differ
    check (from_member_id <> to_member_id),
  -- 等待中＝還沒有結束時間；其他狀態一定有結束時間
  constraint substitution_requests_closed_check
    check ((status in ('awaiting_coach', 'awaiting_customer')) = (closed_at is null)),
  -- 代課成立一定有成立時間；其他狀態沒有
  constraint substitution_requests_effective_check
    check ((status = 'effective') = (effective_at is not null)),
  -- 只有逾時才記卡在哪一關；只有已失效才記原因
  constraint substitution_requests_stage_check
    check ((status = 'expired') = (closed_stage is not null)),
  constraint substitution_requests_cause_check
    check ((status = 'void') = (close_cause is not null)),
  -- 保留時段只可能出現在「等學員回覆」：申請一離開這個狀態，函式一定先釋放（不留孤兒）
  constraint substitution_requests_hold_check
    check (hold_slot_id is null or status = 'awaiting_customer')
);

comment on table public.substitution_requests is
  '代課申請（規格 2026-11-30-substitute-coach-design.md）。只由 security definer 函式寫入。';
comment on column public.substitution_requests.status is
  'awaiting_coach 等代課教練回覆 / awaiting_customer 等學員回覆 / effective 代課成立 / coach_declined 代課教練不同意 / customer_declined 學員不同意 / expired 逾時未回覆 / withdrawn 已撤回 / void 已失效';
comment on column public.substitution_requests.booking_id is
  '一對一：要等這筆預約的學員同意。團體課：空值（學員只收通知）。';
comment on column public.substitution_requests.hold_slot_id is
  '代課保留的時段（availability_slots.status = held）。只有 awaiting_customer 時有值。';
comment on column public.substitution_requests.hold_closed_slot_ids is
  '佔住時收起的代課教練空時段；沒成立時還原，結束後留作紀錄。';

-- 同一個時段同時只能有一筆等待中的申請
create unique index if not exists substitution_requests_one_open
  on public.substitution_requests (slot_id)
  where status in ('awaiting_coach', 'awaiting_customer');

-- 一個保留時段只屬於一筆申請
create unique index if not exists substitution_requests_hold_slot
  on public.substitution_requests (hold_slot_id)
  where hold_slot_id is not null;

create index if not exists idx_substitution_requests_slot
  on public.substitution_requests (slot_id, created_at);
-- 也用來數「這筆預約問過學員幾次」
create index if not exists idx_substitution_requests_booking
  on public.substitution_requests (booking_id)
  where booking_id is not null;
create index if not exists idx_substitution_requests_tenant_status
  on public.substitution_requests (tenant_id, status);
create index if not exists idx_substitution_requests_to_member
  on public.substitution_requests (to_member_id, status);
create index if not exists idx_substitution_requests_from_member
  on public.substitution_requests (from_member_id, status);
create index if not exists idx_substitution_requests_initiated_by
  on public.substitution_requests (initiated_by);
-- 排程掃逾時與提醒用
create index if not exists idx_substitution_requests_open_deadline
  on public.substitution_requests (reply_deadline_at)
  where status in ('awaiting_coach', 'awaiting_customer');

alter table public.substitution_requests enable row level security;

drop policy if exists substitution_requests_select on public.substitution_requests;
create policy substitution_requests_select on public.substitution_requests
  for select to authenticated
  using (
    is_platform_admin()
    -- Owner：整個租戶
    or tenant_id in (select current_user_owner_tenant_ids())
    -- 原教練、代課教練：自己的
    or from_member_id in (
      select m.id from public.tenant_members m
       where m.user_id = (select auth.uid()) and m.status = 'active'
    )
    or to_member_id in (
      select m.id from public.tenant_members m
       where m.user_id = (select auth.uid()) and m.status = 'active'
    )
  );

revoke all on public.substitution_requests from anon;
revoke insert, update, delete, truncate on public.substitution_requests from authenticated;

-- ---------- 3. 時段：負責成員與保留時段不可由登入者直接變更 ----------
create or replace function public.availability_slots_guard_member()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_hold_allowed boolean := current_setting('app.substitution_hold', true) = 'on';
begin
  -- 沒有登入者（service role、資料庫管理連線）不擋
  if auth.uid() is null then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  -- (b) 保留時段：只有佔住與釋放的函式可以新增、修改、刪除
  if tg_op = 'INSERT' then
    if new.status = 'held' and not v_hold_allowed then
      raise exception 'SLOT_HELD' using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.status = 'held' and not v_hold_allowed then
      raise exception 'SLOT_HELD' using errcode = '42501';
    end if;
    return old;
  end if;

  -- 以下是 UPDATE
  if (old.status = 'held' or new.status = 'held') and not v_hold_allowed then
    raise exception 'SLOT_HELD' using errcode = '42501';
  end if;

  -- (a) 負責成員：只有代課成立的函式可以換
  if new.member_id is distinct from old.member_id
     and current_setting('app.substitution_slot_id', true) is distinct from old.id::text then
    raise exception 'SLOT_MEMBER_LOCKED' using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke execute on function public.availability_slots_guard_member() from public, anon, authenticated;

drop trigger if exists availability_slots_guard_member on public.availability_slots;
create trigger availability_slots_guard_member
  before insert or update or delete on public.availability_slots
  for each row execute function public.availability_slots_guard_member();

-- ---------- 4. 平台設定 ----------
-- 已經有這兩筆設定時不覆蓋。
insert into public.platform_settings (key, value) values
  -- 代課回覆期限：開課前幾小時（terry 11/30 決議 1）
  ('substitution_reply_lead_hours', '2'::jsonb),
  -- 同一堂課最多問學員幾次（terry 11/30 決議 8）
  ('substitution_max_customer_asks', '2'::jsonb)
on conflict (key) do nothing;
