-- ============================================================================
-- 代課（換教練上課）— 資料表
-- 【草稿，尚未執行、尚未做語法檢查；需 terry 同意後由 terry 執行】可重複執行。只新增，不動既有資料。
-- 規格：docs/superpowers/specs/2026-11-30-substitute-coach-design.md（§3、§9、§18）
-- 前置：預約流程改版 v2 第 2 階段的資料表與函式已執行（代課的函式會用到它們；本檔本身只依賴第 1 階段）。
--
-- 白話說明：
--   1. 新表 substitution_requests（代課申請）。
--      一列＝一次「請某位教練代某一堂課」，從發起到結束。
--      一對一的課會記下是哪一筆預約（要等那位學員同意）；團體課不記預約（學員只收通知）。
--      同一個時段同時只能有一筆還在等回覆的申請。
--      只能經由資料庫函式寫入；讀取：Owner 看整個租戶、原教練與代課教練看自己的、平台管理員唯讀。
--      學員不直接讀這張表，改由函式 booking_substitution_info 提供（教練還沒同意前，學員不該看到）。
--   2. 時段 availability_slots 不加欄位，只加一個觸發器：
--      登入者不得直接變更時段的負責成員（member_id）。只有代課成立的函式可以換
--      （函式會先在同一個交易裡留下記號 app.substitution_slot_id）。
--      伺服器端管理用連線（沒有登入者）不受影響。
--      背景：既有的權限政策 slots_update 沒有限制欄位，Owner 現在可以直接把時段的教練改成別人。
--   3. 平台設定新增一筆：代課回覆期限（開課前幾小時）。
--      ★ 數值等 terry 回覆規格的「問題 1」後再填，下面先放建議值 2，執行前請確認。
--
-- 執行後驗證：
--   select relrowsecurity from pg_class where relname = 'substitution_requests';            -- true
--   select policyname, cmd from pg_policies where tablename = 'substitution_requests';      -- 只有 1 條 SELECT
--   select indexname from pg_indexes where tablename = 'substitution_requests';             -- 含 substitution_requests_one_open
--   select tgname from pg_trigger
--    where tgrelid = 'public.availability_slots'::regclass
--      and tgname = 'availability_slots_guard_member';                                      -- 1 列
--   select key, value from public.platform_settings where key = 'substitution_reply_lead_hours';
--
-- 回滾（尚無資料時）：
--   delete from public.platform_settings where key = 'substitution_reply_lead_hours';
--   drop trigger if exists availability_slots_guard_member on public.availability_slots;
--   drop function if exists public.availability_slots_guard_member();
--   drop table if exists public.substitution_requests;
-- ============================================================================

-- ---------- 1. 代課申請 ----------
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
    check ((status = 'void') = (close_cause is not null))
);

comment on table public.substitution_requests is
  '代課申請（規格 2026-11-30-substitute-coach-design.md）。只由 security definer 函式寫入。';
comment on column public.substitution_requests.status is
  'awaiting_coach 等代課教練回覆 / awaiting_customer 等學員回覆 / effective 代課成立 / coach_declined 代課教練不同意 / customer_declined 學員不同意 / expired 逾時未回覆 / withdrawn 已撤回 / void 已失效';
comment on column public.substitution_requests.booking_id is
  '一對一：要等這筆預約的學員同意。團體課：空值（學員只收通知）。';

-- 同一個時段同時只能有一筆等待中的申請
create unique index if not exists substitution_requests_one_open
  on public.substitution_requests (slot_id)
  where status in ('awaiting_coach', 'awaiting_customer');

create index if not exists idx_substitution_requests_slot
  on public.substitution_requests (slot_id, created_at);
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

-- ---------- 2. 時段的負責成員不可由登入者直接變更 ----------
create or replace function public.availability_slots_guard_member()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.member_id is not distinct from old.member_id then
    return new;
  end if;
  -- 沒有登入者（service role、資料庫管理連線）不擋
  if auth.uid() is null then
    return new;
  end if;
  -- 代課成立的函式會先在同一個交易裡留下「正在換哪一個時段」的記號
  if current_setting('app.substitution_slot_id', true) = old.id::text then
    return new;
  end if;
  raise exception 'SLOT_MEMBER_LOCKED' using errcode = '42501';
end;
$$;

revoke execute on function public.availability_slots_guard_member() from public, anon, authenticated;

drop trigger if exists availability_slots_guard_member on public.availability_slots;
create trigger availability_slots_guard_member
  before update on public.availability_slots
  for each row execute function public.availability_slots_guard_member();

-- ---------- 3. 平台設定：代課回覆期限（開課前幾小時） ----------
-- ★ 數值待 terry 回覆「問題 1」。已經有這筆設定時不覆蓋。
insert into public.platform_settings (key, value) values
  ('substitution_reply_lead_hours', '2'::jsonb)
on conflict (key) do nothing;
