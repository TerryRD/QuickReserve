-- ============================================================================
-- 預約流程改版 v2 / P2 — Migration 3：請假申請的資料庫函式
-- 【terry 2026-12-02 已同意內容；尚未執行，由 terry 執行】可重複執行。
-- 前置：20261203100000（leave_requests）、20261203100200（reschedule_booking_core、refund_class、
--       void_pending_substitution 等）。
--
-- 2026-11-30 併入（terry 同意只審一次）：替之後的「代課」功能預留呼叫點——
--   submit_leave_request、resolve_leave_request（同意退回）各加一行呼叫 void_pending_substitution。
--   那支函式在第 2 階段是空殼、什麼都不做，所以這兩支的行為完全不變。說明見 20261203100200。
--
-- 白話說明（設計文件 §3.7、§7.2）：
--   1. submit_leave_request   學員送出請假申請。
--        條件：預約已確認、尚未開課，而且「已過取消期限」或「團班已成班、自己取消會讓人數低於開班人數」。
--        原因必填；可附一個想改去的時段。附了時段，送出當下就用「教練同意改期時實際會做的同一套檢查」
--        （check_leave_reschedule_target，見第 0 段）先檢查一次，不能約就擋下並回具體原因的代碼。
--        同一筆預約同時只能有一筆審核中；被不同意過就不能再送；撤回後可以再送（terry 2026-11-26 決議）。
--   2. withdraw_leave_request 學員在教練處理前撤回。
--   3. resolve_leave_request  教練處理（Owner 或該時段的助教）：
--        approve_reschedule 同意改期——只能同意學員附的時段，同意當下重新檢查名額、到期日、時段是否還在。
--        approve_refund     同意退回——預約取消（類別：請假、來源：學員申請），退回。
--        reject             不同意——預約維持已確認。必填處理說明（另兩種選填）。
--   4. expire_leave_requests  系統：開課時仍審核中 → 自動不同意（給排程呼叫）。
--   5. leave_requests_due_reminder 系統：到「開課前提醒提前量」時還沒處理、而且是更早之前送出的
--        → 回傳要再提醒教練一次的申請，並寫一筆歷程避免重複提醒（給排程呼叫）。
--   6. team_pending_leave_booking_ids 回傳這個教練團隊有審核中請假申請的預約 id（2026-12-03 新增），
--        給助教在預約清單看到別的教練時段的「有請假申請」標記；只回預約 id，不透露原因與處理說明。
--        只有這個教練團隊的在職成員與平台管理員可以呼叫，其他人 NOT_ALLOWED（既有代碼，活動報名已在用）。
--
-- 新增的錯誤代碼：LEAVE_NOT_NEEDED、LEAVE_ALREADY_PENDING、LEAVE_ALREADY_REJECTED、LEAVE_SLOT_INVALID、
--   LEAVE_NO_SLOT、LEAVE_NOT_FOUND、INVALID_DECISION
--   （LEAVE_SLOT_INVALID 自 2026-12-02 起不再丟出：附的時段不合格時，改丟 reschedule_booking_core 對同一個條件的代碼，
--    即 SAME_SLOT、SLOT_NOT_FOUND、ALREADY_BOOKED、LATE_CANCEL_NO_REBOOK、SLOT_UNAVAILABLE、CROSS_TENANT、
--    SERVICE_MISMATCH、SLOT_PAST、SLOT_FULL、PURCHASE_EXPIRES_BEFORE_CLASS；活動擋時段上線後另有 SLOT_EVENT_BLOCKED）
--
-- 回滾：
--   drop function if exists public.team_pending_leave_booking_ids(uuid);
--   drop function if exists public.leave_requests_due_reminder();
--   drop function if exists public.expire_leave_requests();
--   drop function if exists public.resolve_leave_request(uuid, text, text);
--   drop function if exists public.withdraw_leave_request(uuid);
--   drop function if exists public.submit_leave_request(uuid, text, uuid);
--   drop function if exists public.check_leave_reschedule_target(uuid, uuid);
--   （resolve_leave_request 用到的 refund_class_and_disposition 在 20261203100200，由那個檔的回滾段落刪）
--
-- 修改紀錄：2026-12-02 同意退回改用 refund_class_and_disposition——堂數資料對不上、退不回去時，
--   堂數處理記「不退回」（不再標成已退回），並寫歷程 booking.refund_failed；檔頭「同一位教練」更正為「同一個教練團隊」。
-- 修改紀錄：2026-12-02 依 terry 決定，學員送出請假時附的時段，改用與教練同意改期相同的檢查
--   （新增內部函式 check_leave_reschedule_target），不能約就當場擋下並回具體原因的代碼（不再一律回 LEAVE_SLOT_INVALID）；
--   補上原本要等教練同意時才擋的到期日、已訂過該時段、被記過學員臨時取消三項；
--   另在最後檢查「想改去的時段被活動擋住」（SLOT_EVENT_BLOCKED；slot_blocked_by_event 由另一張 PR 新增，存在時才檢查）。
-- 修改紀錄：2026-12-03 依 terry 決定，新增第 6 支 team_pending_leave_booking_ids：助教看別的教練時段，
--   只看得到「有請假申請」的標記（與從預約表讀的學員名字），看不到原因與處理說明；
--   同時請假表的讀取規則收回成助教只讀自己時段的（見 20261203100000）。
-- 修改紀錄：2026-12-03 依 terry 決定（看板第 1 題做法 A、第 5 題）：請假原因只留在請假申請 leave_requests.reason，
--   resolve_leave_request 不再把它複製到預約與預約歷程——
--   同意退回：預約的取消原因 cancel_reason 與歷程 booking.cancelled 的原因都寫空白；
--   同意改期：呼叫 reschedule_booking_core 時原因傳空白，舊預約的取消原因、改出／改入兩筆歷程的原因都是空白。
--   類別（leave／rescheduled）、leave_source、堂數處理、歷程裡的 leave_request_id／via 都不變。
--   為什麼：預約表與「改入」那筆歷程，別的教練時段的助教讀得到（改期到另一位助教的時段時，那位助教也讀得到），
--   請假申請表只給 Owner、學員本人與原時段的助教。畫面上的請假原因改從請假申請讀。
-- ============================================================================

-- ============================================================================
-- 0. 內部：這筆預約能不能改到新時段（只讀：不加鎖、不改資料；不能就丟錯誤代碼）
--    給 submit_leave_request 在送出當下先檢查學員附的時段。
--    【條件、錯誤代碼、先後順序必須與 20261203100200 的 reschedule_booking_core 對新時段的檢查一致，
--     改那邊要一起改這邊】tests/db/bfv2-p2-leave.test.ts 逐條比對：同一個情境，送出請假被擋的代碼＝教練同意改期被擋的代碼。
--    只對齊「同意請假改期」那條路（resolve_leave_request 呼叫 core 時 p_customer_rules = false）：
--    學員自己改期才套用的取消期限、團班門檻、被教練封鎖，這裡不檢查。
--    原預約的狀態（已確認）與開課時間由呼叫端自己檢查（core 也是先檢查這兩項，代碼相同：INVALID_STATE、SLOT_STARTED）。
--    教練同意改期時 core 仍會在鎖定後再檢查一次（情況可能已經變了）。
--    最後另加「被活動擋住」（SLOT_EVENT_BLOCKED）：core 本身不檢查，而是 core 新增預約時由預約表的 trigger 擋；
--    這裡在 slot_blocked_by_event 存在時才檢查（見函式最後一段）。
-- ============================================================================
create or replace function public.check_leave_reschedule_target(
  p_booking_id uuid,
  p_new_slot_id uuid
)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_old record;
  v_new_slot record;
  v_prev record;
  v_max_capacity int;
  v_p_expires timestamptz;
  v_event_blocked boolean;
begin
  select b.slot_id, b.tenant_id, b.service_id, b.customer_id, b.purchase_id
    into v_old
    from public.bookings b
   where b.id = p_booking_id;
  if not found then
    raise exception 'BOOKING_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- core：同一個時段
  if v_old.slot_id = p_new_slot_id then
    raise exception 'SAME_SLOT' using errcode = 'P0001';
  end if;

  -- core：新時段不存在
  select s.id, s.tenant_id, s.service_id, s.status, s.start_at
    into v_new_slot
    from public.availability_slots s
   where s.id = p_new_slot_id;
  if not found then
    raise exception 'SLOT_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- core：這位學員在新時段已有預約不可重複；被記過「學員臨時取消」不可再訂（放在時段狀態之前，與 core 相同）
  select b.status
    into v_prev
    from public.bookings b
   where b.slot_id = p_new_slot_id
     and b.customer_id = v_old.customer_id
     and (b.status <> 'cancelled' or b.cancel_category = 'late_cancel')
   order by (b.status <> 'cancelled') desc
   limit 1;
  if found then
    if v_prev.status <> 'cancelled' then
      raise exception 'ALREADY_BOOKED' using errcode = 'P0001';
    end if;
    raise exception 'LATE_CANCEL_NO_REBOOK' using errcode = 'P0001';
  end if;

  if v_new_slot.status not in ('available', 'pending') then
    raise exception 'SLOT_UNAVAILABLE' using errcode = 'P0001';
  end if;
  if v_new_slot.tenant_id <> v_old.tenant_id then
    raise exception 'CROSS_TENANT' using errcode = 'P0001';
  end if;
  if v_new_slot.service_id <> v_old.service_id then
    raise exception 'SERVICE_MISMATCH' using errcode = 'P0001';
  end if;
  if v_new_slot.start_at <= now() then
    raise exception 'SLOT_PAST' using errcode = 'P0001';
  end if;

  select sv.max_capacity into v_max_capacity
    from public.services sv
   where sv.id = v_new_slot.service_id;
  if public.slot_taken_count(p_new_slot_id) >= v_max_capacity then
    raise exception 'SLOT_FULL' using errcode = 'P0001';
  end if;

  -- core：新時段的上課時間不可晚於這筆預約用的那筆購買的到期日
  if v_old.purchase_id is not null then
    select cp.expires_at into v_p_expires
      from public.customer_purchases cp
     where cp.id = v_old.purchase_id;
    if v_p_expires is not null and v_p_expires < v_new_slot.start_at then
      raise exception 'PURCHASE_EXPIRES_BEFORE_CLASS' using errcode = 'P0001';
    end if;
  end if;

  -- 活動擋住同時間的時段（放在最後：實際上是 core 全部檢查通過、要新增預約時，預約表的 trigger 才丟 SLOT_EVENT_BLOCKED）。
  -- slot_blocked_by_event 由另一張 PR（活動擋時段）新增；兩個檔的執行順序不保證，這支函式可能還不存在，
  -- 所以先用 to_regprocedure 確認存在才呼叫，並用動態 SQL（直接寫呼叫的話，函式不存在時這支會執行失敗）。
  -- 不存在就略過，行為與沒有活動擋時段時相同。
  if to_regprocedure('public.slot_blocked_by_event(uuid)') is not null then
    execute 'select public.slot_blocked_by_event($1)' into v_event_blocked using p_new_slot_id;
    if v_event_blocked then
      raise exception 'SLOT_EVENT_BLOCKED' using errcode = 'P0001';
    end if;
  end if;
end;
$$;

revoke execute on function public.check_leave_reschedule_target(uuid, uuid) from public, anon, authenticated;

-- ============================================================================
-- 1. 學員送出請假申請
-- ============================================================================
create or replace function public.submit_leave_request(
  p_booking_id uuid,
  p_reason text,
  p_requested_slot_id uuid default null
)
returns public.leave_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.bookings%rowtype;
  v_slot record;
  v_slot_id uuid;
  v_reason text := nullif(regexp_replace(coalesce(p_reason, ''), '^[\s　]+|[\s　]+$', '', 'g'), '');
  v_deadline timestamptz;
  v_past_deadline boolean;
  v_group_locked boolean;
  v_request public.leave_requests%rowtype;
begin
  select b.slot_id into v_slot_id from public.bookings b where b.id = p_booking_id;
  if not found then
    raise exception 'BOOKING_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- 鎖定順序：時段 → 預約
  select s.id, s.start_at, s.formed_at, sv.cancel_deadline_hours, sv.min_attendance
    into v_slot
    from public.availability_slots s
    join public.services sv on sv.id = s.service_id
   where s.id = v_slot_id
     for update of s;

  select * into v_booking from public.bookings where id = p_booking_id for update;

  -- 只有學員本人
  if auth.uid() is null or v_booking.customer_id <> auth.uid() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if v_booking.status <> 'confirmed' then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  if now() >= v_slot.start_at then
    raise exception 'SLOT_STARTED' using errcode = 'P0001';
  end if;

  -- 可送出的條件：已過取消期限，或被團班門檻擋下（§7.2）
  v_deadline := coalesce(
    v_booking.cancel_deadline_at,
    v_slot.start_at - v_slot.cancel_deadline_hours * interval '1 hour'
  );
  v_past_deadline := now() > v_deadline;
  v_group_locked := v_slot.min_attendance >= 2
    and v_slot.formed_at is not null
    and public.slot_active_count(v_slot_id) - 1 < v_slot.min_attendance;
  if not v_past_deadline and not v_group_locked then
    -- 還可以自己取消或改期，不需要請假申請
    raise exception 'LEAVE_NOT_NEEDED' using errcode = 'P0001';
  end if;

  if v_reason is null then
    raise exception 'REASON_REQUIRED' using errcode = 'P0001';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'REASON_TOO_LONG' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.leave_requests lr
     where lr.booking_id = p_booking_id and lr.status = 'pending'
  ) then
    raise exception 'LEAVE_ALREADY_PENDING' using errcode = 'P0001';
  end if;
  -- 被不同意過（含開課時系統自動不同意）就不能再送
  if exists (
    select 1 from public.leave_requests lr
     where lr.booking_id = p_booking_id and lr.status = 'rejected'
  ) then
    raise exception 'LEAVE_ALREADY_REJECTED' using errcode = 'P0001';
  end if;

  -- 想改去的時段（可不附）：送出當下就做「教練同意改期時實際會做的同一套檢查」，
  -- 不能約就擋下並回具體原因的代碼（2026-12-02 terry 決定；見第 0 段 check_leave_reschedule_target）
  if p_requested_slot_id is not null then
    perform public.check_leave_reschedule_target(p_booking_id, p_requested_slot_id);
  end if;

  insert into public.leave_requests (
    tenant_id, booking_id, customer_id, reason, requested_slot_id
  ) values (
    v_booking.tenant_id, p_booking_id, v_booking.customer_id, v_reason, p_requested_slot_id
  )
  returning * into v_request;

  -- 代課的預留呼叫點（第 2 階段是空殼，什麼都不做；見 20261203100200 的 void_pending_substitution）
  perform public.void_pending_substitution(v_slot_id, p_booking_id, 'leave_requested');

  perform public.log_activity(
    v_booking.tenant_id, 'leave_request', v_request.id, p_booking_id, v_booking.customer_id,
    'leave_request.submitted', auth.uid(), 'customer', v_reason,
    jsonb_build_object(
      'requested_slot_id', p_requested_slot_id,
      'past_deadline', v_past_deadline,
      'group_locked', v_group_locked
    )
  );

  return v_request;
end;
$$;

revoke execute on function public.submit_leave_request(uuid, text, uuid) from public, anon;
grant execute on function public.submit_leave_request(uuid, text, uuid) to authenticated;

-- ============================================================================
-- 2. 學員撤回（教練處理前）
-- ============================================================================
create or replace function public.withdraw_leave_request(p_request_id uuid)
returns public.leave_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.leave_requests%rowtype;
begin
  select * into v_request from public.leave_requests where id = p_request_id for update;
  if not found then
    raise exception 'LEAVE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if auth.uid() is null or v_request.customer_id <> auth.uid() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;

  update public.leave_requests
     set status = 'withdrawn',
         handled_at = now(),
         handled_by = auth.uid()
   where id = p_request_id
  returning * into v_request;

  perform public.log_activity(
    v_request.tenant_id, 'leave_request', v_request.id, v_request.booking_id, v_request.customer_id,
    'leave_request.withdrawn', auth.uid(), 'customer', null, '{}'::jsonb
  );

  return v_request;
end;
$$;

revoke execute on function public.withdraw_leave_request(uuid) from public, anon;
grant execute on function public.withdraw_leave_request(uuid) to authenticated;

-- ============================================================================
-- 3. 教練處理
--    p_decision：'approve_reschedule' | 'approve_refund' | 'reject'
--    p_note：處理說明（不同意時必填；其餘選填；上限 500 字）
-- ============================================================================
create or replace function public.resolve_leave_request(
  p_request_id uuid,
  p_decision text,
  p_note text default null
)
returns public.leave_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_peek record;
  v_request public.leave_requests%rowtype;
  v_booking public.bookings%rowtype;
  v_slot record;
  v_actor_role text;
  v_note text := nullif(regexp_replace(coalesce(p_note, ''), '^[\s　]+|[\s　]+$', '', 'g'), '');
  v_new_booking public.bookings%rowtype;
  v_refund text;
  v_disposition text;
  v_new_status text;
  v_event text;
begin
  if p_decision is null or p_decision not in ('approve_reschedule', 'approve_refund', 'reject') then
    raise exception 'INVALID_DECISION' using errcode = 'P0001';
  end if;

  -- 先不加鎖讀出要鎖的對象
  select lr.booking_id, lr.requested_slot_id, b.slot_id
    into v_peek
    from public.leave_requests lr
    join public.bookings b on b.id = lr.booking_id
   where lr.id = p_request_id;
  if not found then
    raise exception 'LEAVE_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- 鎖定順序：時段（依 id）→ 預約 → 請假申請。與改期函式一致，避免互相卡死。
  perform 1
     from public.availability_slots s
    where s.id in (v_peek.slot_id, v_peek.requested_slot_id)
    order by s.id
      for update;

  select s.id, s.member_id, s.start_at
    into v_slot
    from public.availability_slots s
   where s.id = v_peek.slot_id;

  select * into v_booking from public.bookings where id = v_peek.booking_id for update;
  select * into v_request from public.leave_requests where id = p_request_id for update;

  -- Owner 或該時段的助教（權限以原時段為準）
  v_actor_role := public.tenant_actor_role(v_booking.tenant_id, v_slot.member_id);
  if v_actor_role is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if v_request.status <> 'pending' or v_booking.status <> 'confirmed' then
    raise exception 'INVALID_STATE' using errcode = 'P0001';
  end if;
  -- 開課後不能再處理（排程會自動改成不同意）
  if now() >= v_slot.start_at then
    raise exception 'SLOT_STARTED' using errcode = 'P0001';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'REASON_TOO_LONG' using errcode = 'P0001';
  end if;
  -- 不同意必填處理說明；同意改期、同意退回選填（terry 2026-11-26 決議）
  if p_decision = 'reject' and v_note is null then
    raise exception 'REASON_REQUIRED' using errcode = 'P0001';
  end if;
  if p_decision = 'approve_reschedule' and v_request.requested_slot_id is null then
    raise exception 'LEAVE_NO_SLOT' using errcode = 'P0001';
  end if;

  v_new_status := case p_decision
    when 'approve_reschedule' then 'approved_reschedule'
    when 'approve_refund' then 'approved_refund'
    else 'rejected'
  end;
  v_event := 'leave_request.' || v_new_status;

  -- 先把申請改成已處理，後面的取消／改期就不會把它當成「審核中」而改成失效
  update public.leave_requests
     set status = v_new_status,
         handled_at = now(),
         handled_by = auth.uid(),
         handle_note = v_note
   where id = p_request_id
  returning * into v_request;

  if p_decision = 'approve_reschedule' then
    -- 只能同意學員附的時段；名額、到期日、時段是否還在，都在這裡重新檢查（不過就整筆退回原狀）
    -- 原因傳空白：學員的請假原因只留在請假申請（2026-12-03 terry 決定，見檔頭修改紀錄）
    v_new_booking := public.reschedule_booking_core(
      v_booking.id, v_request.requested_slot_id, v_actor_role, null,
      false,            -- 不套用學員自己改期的限制
      'leave_request'
    );
  elsif p_decision = 'approve_refund' then
    -- 堂數資料對不上、退不回去時記「不退回」並留失敗歷程（見 20261203100200 的 refund_class_and_disposition）
    select r.disposition, r.refund_result
      into v_disposition, v_refund
      from public.refund_class_and_disposition(
        v_booking.id, 'cancel_refund', auth.uid(), v_actor_role, 'resolve_leave_request'
      ) r;

    update public.bookings
       set status = 'cancelled',
           cancelled_at = now(),
           cancelled_by = auth.uid(),
           cancel_category = 'leave',
           cancel_reason = null,   -- 請假原因只留在請假申請（2026-12-03 terry 決定）
           cancel_actor_role = v_actor_role,
           class_disposition = v_disposition,
           leave_source = 'request'
     where id = v_booking.id;

    -- 代課的預留呼叫點（第 2 階段是空殼，什麼都不做）。同意改期那條路由 reschedule_booking_core 負責。
    perform public.void_pending_substitution(v_booking.slot_id, v_booking.id, 'booking_cancelled');
    perform public.refresh_slot_status(v_booking.slot_id);

    perform public.log_activity(
      v_booking.tenant_id, 'booking', v_booking.id, v_booking.id, v_booking.customer_id,
      'booking.cancelled', auth.uid(), v_actor_role, null,
      jsonb_build_object(
        'category', 'leave',
        'leave_source', 'request',
        'disposition', v_disposition,
        'previous_status', 'confirmed',
        'class_returned', v_refund = 'returned',
        'refund_result', v_refund,
        'leave_request_id', v_request.id
      )
    );
  end if;

  perform public.log_activity(
    v_request.tenant_id, 'leave_request', v_request.id, v_request.booking_id, v_request.customer_id,
    v_event, auth.uid(), v_actor_role, v_note,
    jsonb_build_object(
      'requested_slot_id', v_request.requested_slot_id,
      'new_booking_id', v_new_booking.id
    )
  );

  return v_request;
end;
$$;

revoke execute on function public.resolve_leave_request(uuid, text, text) from public, anon;
grant execute on function public.resolve_leave_request(uuid, text, text) to authenticated;

-- ============================================================================
-- 4. 系統：開課時仍審核中 → 自動不同意（排程呼叫）
-- ============================================================================
create or replace function public.expire_leave_requests()
returns table (
  request_id uuid,
  request_booking_id uuid,
  request_customer_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r record;
begin
  for v_r in
    select lr.id, lr.tenant_id, lr.booking_id, lr.customer_id
      from public.leave_requests lr
      join public.bookings b on b.id = lr.booking_id
      join public.availability_slots s on s.id = b.slot_id
     where lr.status = 'pending'
       and s.start_at <= now()
     order by lr.id
       for update of lr
  loop
    update public.leave_requests
       set status = 'rejected',
           handled_at = now(),
           handled_by = null,
           handled_by_system = true
     where id = v_r.id;

    perform public.log_activity(
      v_r.tenant_id, 'leave_request', v_r.id, v_r.booking_id, v_r.customer_id,
      'leave_request.auto_rejected', null, 'system', null, '{}'::jsonb
    );

    request_id := v_r.id;
    request_booking_id := v_r.booking_id;
    request_customer_id := v_r.customer_id;
    return next;
  end loop;
end;
$$;

revoke execute on function public.expire_leave_requests() from public, anon, authenticated;
grant execute on function public.expire_leave_requests() to service_role;

-- ============================================================================
-- 5. 系統：請假申請的第二次提醒（排程呼叫）
--    條件：仍審核中；現在已進入「開課前提醒提前量」之內、但還沒開課；
--          申請是在提醒時間點之前送出的（之後才送出的，送出當下已經通知過）；還沒提醒過。
--    回傳要提醒的申請，同時寫一筆歷程，下次就不會再回傳。
-- ============================================================================
create or replace function public.leave_requests_due_reminder()
returns table (
  request_id uuid,
  request_booking_id uuid,
  request_customer_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lead interval := public.platform_setting_int('reminder_lead_hours') * interval '1 hour';
  v_r record;
begin
  for v_r in
    select lr.id, lr.tenant_id, lr.booking_id, lr.customer_id
      from public.leave_requests lr
      join public.bookings b on b.id = lr.booking_id
      join public.availability_slots s on s.id = b.slot_id
     where lr.status = 'pending'
       and s.start_at > now()
       and s.start_at - v_lead <= now()
       and lr.created_at < s.start_at - v_lead
       and not exists (
         select 1 from public.activity_log al
          where al.subject_type = 'leave_request'
            and al.subject_id = lr.id
            and al.event = 'leave_request.reminded'
       )
     order by lr.id
       for update of lr
  loop
    perform public.log_activity(
      v_r.tenant_id, 'leave_request', v_r.id, v_r.booking_id, v_r.customer_id,
      'leave_request.reminded', null, 'system', null, '{}'::jsonb
    );

    request_id := v_r.id;
    request_booking_id := v_r.booking_id;
    request_customer_id := v_r.customer_id;
    return next;
  end loop;
end;
$$;

revoke execute on function public.leave_requests_due_reminder() from public, anon, authenticated;
grant execute on function public.leave_requests_due_reminder() to service_role;

-- ============================================================================
-- 6. 這個教練團隊有哪些預約有審核中的請假申請（只回預約 id；給預約清單顯示「有請假申請」標記）
--    2026-12-03 terry 決定：助教看別的教練時段的預約，只看得到「有請假申請」的標記與學員名字，
--    看不到請假原因與教練的處理說明（那兩樣只有該時段的教練與 Owner 看得到）。
--    請假表的讀取規則（leave_requests_select）助教只讀得到自己時段的，所以另做這支只回預約 id 的函式；
--    學員名字照舊從預約表讀（助教讀得到整個教練團隊的預約）。
--    呼叫者必須是這個教練團隊的在職成員（Owner 或在職助教；已移除、邀請中的不算）或平台管理員，否則 NOT_ALLOWED。
--    同一筆預約同時只有一筆審核中（leave_requests 的部分唯一索引），所以不用去重。
-- ============================================================================
create or replace function public.team_pending_leave_booking_ids(p_tenant_id uuid)
returns setof uuid
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  -- current_user_tenant_ids：tenant_members 裡 status = 'active' 的租戶（Owner 與助教都算；已移除、邀請中的不算）。
  -- 用 exists 而不是 in：p_tenant_id 傳空值時 in 會得到空值、不會擋，exists 得到 false 一樣擋下。
  if not (
    exists (select 1 from current_user_tenant_ids() t where t = p_tenant_id)
    or is_platform_admin()
  ) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;

  return query
    select lr.booking_id
      from public.leave_requests lr
     where lr.tenant_id = p_tenant_id
       and lr.status = 'pending';
end;
$$;

comment on function public.team_pending_leave_booking_ids(uuid) is
  '回傳這個教練團隊所有「審核中」請假申請的預約 id，給預約清單顯示「有請假申請」的標記。只回預約 id，不透露請假原因與處理說明。只有這個教練團隊的在職成員（Owner、在職助教）與平台管理員可以呼叫。';

revoke execute on function public.team_pending_leave_booking_ids(uuid) from public, anon;
grant execute on function public.team_pending_leave_booking_ids(uuid) to authenticated;
