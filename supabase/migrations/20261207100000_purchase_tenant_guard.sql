-- ============================================================================
-- 購買與時段只能掛「自己團隊的服務」；學員自己送的購買申請只能照方案
-- 【尚未執行；terry 上線時執行】可重複執行。
-- 執行順序：排在所有現有 migration 之後（含第 2 階段第 ③ 份 20261203100200_bfv2_p2_booking_functions.sql）。
--   本檔不重新定義任何預約函式，所以與那幾份的先後其實不影響結果；照檔名順序執行即可。
--
-- 依據：2026-12-07 系統檢視（資安、權限與業務邏輯）上線前必修 ①②，司令派工，terry 看板決定是否隨 12/08 上線。
--   報告：dispatch/audits/2026-12-07-QR-系統檢視-資安權限邏輯.md
--
-- 為什麼要改（白話）：
--   ① 購買表 customer_purchases 的新增規則，對團隊成員只檢查「團隊是自己的」，服務、堂數、狀態都不限。
--      任何團隊的成員（含助教）可以從瀏覽器直接新增一筆「自己團隊、別家的服務、已核准、999 堂」的購買，
--      然後去別家預約；預約函式 book_with_purchase 只用「學員＋服務」找購買，就會扣這一筆，等於白上別家的課。
--      時段 availability_slots、重複規則 recurring_rules 也一樣，可以掛別家的服務。
--   ② 學員自己送購買申請時，資料庫只限「待審、已用 0 堂」，堂數、方案、到期日都能自己填；
--      不掛方案核准後會永不到期。審核頁不顯示價格，教練容易誤核。
--
-- 這個檔做了什麼（白話）：
--   1. 新增「寫入前」觸發器 customer_purchases_guard（購買表；新增時、改了團隊／服務／方案時、
--      或狀態「改成已核准」時才檢查；拒絕、扣堂、退堂、改到期日不檢查）：
--      a. 服務必須屬於這筆購買的團隊，否則回 SERVICE_TENANT_MISMATCH。
--      b. 有掛方案時，方案必須是同一個團隊、同一個服務，否則回 PACKAGE_MISMATCH。
--      c. 學員自己送的申請（登入者就是這位學員、狀態是待審、而且他不是這個團隊的成員）還要符合：
--         掛了方案、方案上架中、堂數等於方案堂數、已用 0 堂、來源是一般購買（origin = purchase）、
--         沒有自帶到期日、沒有自帶「補堂來源預約」。不符合回 PURCHASE_REQUEST_INVALID。
--         正常的購買申請（src/app/[tenantSlug]/packages/purchase-request-action.ts）本來就這樣寫，不受影響。
--   2. 新增「寫入前」觸發器 availability_slots_guard_service、recurring_rules_guard_service
--      （時段、重複規則；新增時，或改了團隊／服務時才檢查）：服務必須屬於同一個團隊，否則回 SERVICE_TENANT_MISMATCH。
--   有了 1a＋2，「購買的團隊＝服務的團隊＝時段的團隊」，預約函式裡「購買的服務＝時段的服務」就等於同一個團隊，
--     所以不用改 book_with_purchase、reschedule_booking_core。
--   不論誰寫都檢查 a、b（登入者、伺服器端管理用連線、資料庫函式內部都一樣）；c 只針對學員本人。
--   系統自己發的補堂（refund_class 新增的 origin = makeup 那筆）是「已核准」、團隊與服務取自原預約，不受 c 影響，a、b 也會通過。
--   不改任何資料表、欄位、讀取規則；不動既有的觸發器與函式；既有資料不會被改。
--   既有資料只在「之後新增、改到團隊／服務／方案、或被核准」時才檢查；拒絕、扣堂、退堂、改到期日照常。
--
-- 已知的 1 筆不一致舊資料（司令 2026-12-07 用唯讀連線查到；本檔不改它）：
--   customer_purchases 129bc2e9-98fd-4637-a741-5f372453d26e：待審、1 堂、0 已用，2026-06-05 建立，
--   掛的方案屬於別的團隊、服務也不同。執行本檔後，Owner 按「核准」會被擋下（資料庫回 PACKAGE_MISMATCH；畫面顯示
--   「這筆申請的方案不屬於您的團隊，或和課程對不上，所以無法核准。請按「拒絕」，再請學員從方案頁重新申請。」），
--   按「拒絕」照常可以。處理方式：請 Owner 拒絕這筆，學員要買再從方案頁重新送出。
--   錯誤代碼都是 P0001；錯誤的 detail 只給程式記錄用，不顯示給使用者。
--
-- 與程式上線的先後：前後都可以。
--   新程式（本 PR）在新增時段、建立／修改方案前，自己先檢查服務是不是本團隊的，用白話擋下；
--   資料庫這一道擋的是「不經畫面直接寫資料庫」。正常操作不會碰到這三個錯誤代碼。
--
-- 執行前先確認（唯讀；五個數字，對照下面寫的正式庫結果）：
--   select
--     (select count(*) from public.customer_purchases cp join public.services s on s.id = cp.service_id
--       where s.tenant_id <> cp.tenant_id) as purchase_mismatch,
--     (select count(*) from public.customer_purchases cp join public.service_packages p on p.id = cp.package_id
--       where p.tenant_id <> cp.tenant_id or p.service_id <> cp.service_id) as purchase_package_mismatch,
--     (select count(*) from public.availability_slots sl join public.services s on s.id = sl.service_id
--       where s.tenant_id <> sl.tenant_id) as slot_mismatch,
--     (select count(*) from public.recurring_rules r join public.services s on s.id = r.service_id
--       where s.tenant_id <> r.tenant_id) as rule_mismatch,
--     (select count(*) from public.bookings b join public.services s on s.id = b.service_id
--       where s.tenant_id <> b.tenant_id) as booking_mismatch;
--   -- booking_mismatch：退回時 refund_class 用預約上的團隊與服務發補堂，這個是 0，⑤ 與取消退回就不會被本檔擋下。
--   -- 2026-12-07 正式庫結果：前四個 0、1、0、0（purchase_package_mismatch 那 1 筆見上面「已知的 1 筆不一致舊資料」）；
--   --   booking_mismatch 預期 0（12/8 補上這一句，請司令代跑）。
--   -- 執行當天若數字比這多，先停下來回報，不要執行。
--
-- 執行後驗證（唯讀）：
--   select tgrelid::regclass, tgname from pg_trigger
--    where tgname in ('customer_purchases_guard', 'availability_slots_guard_service', 'recurring_rules_guard_service')
--    order by 2;                                                                             -- 三列
--   select to_regprocedure('public.customer_purchases_guard()') is not null,
--          to_regprocedure('public.guard_service_same_tenant()') is not null;              -- true, true
--
-- 還原（程式不用退版：新程式自己會先檢查，沒有這道也照常運作）：
-- ↓↓↓ 還原語法開始 ↓↓↓
--   drop trigger if exists customer_purchases_guard on public.customer_purchases;
--   drop trigger if exists availability_slots_guard_service on public.availability_slots;
--   drop trigger if exists recurring_rules_guard_service on public.recurring_rules;
--   drop function if exists public.customer_purchases_guard();
--   drop function if exists public.guard_service_same_tenant();
-- ↑↑↑ 還原語法結束 ↑↑↑
-- ============================================================================

-- ---------- 1. 購買 ----------
-- security definer：檢查時要讀服務與方案，不受登入者的讀取規則影響（例如已下架的方案學員讀不到）。
create or replace function public.customer_purchases_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_service_tenant uuid;
  v_pkg record;
begin
  -- 修改時：只有改到團隊／服務／方案，或「改成已核准」才檢查。
  -- 拒絕、扣堂、退堂、改到期日都不檢查，所以不一致的舊資料仍然可以被拒絕。
  if tg_op = 'UPDATE'
     and new.tenant_id is not distinct from old.tenant_id
     and new.service_id is not distinct from old.service_id
     and new.package_id is not distinct from old.package_id
     and not (new.approval_status = 'confirmed'
              and old.approval_status is distinct from 'confirmed') then
    return new;
  end if;

  -- a. 服務必須屬於這筆購買的團隊
  select s.tenant_id into v_service_tenant
    from public.services s
   where s.id = new.service_id;
  if v_service_tenant is distinct from new.tenant_id then
    raise exception 'SERVICE_TENANT_MISMATCH'
      using errcode = 'P0001',
            detail = format('table=customer_purchases, service_id=%s', new.service_id);
  end if;

  -- b. 有掛方案：方案必須同團隊、同服務
  if new.package_id is not null then
    select p.tenant_id, p.service_id, p.class_count, p.is_active
      into v_pkg
      from public.service_packages p
     where p.id = new.package_id;
    if not found
       or v_pkg.tenant_id is distinct from new.tenant_id
       or v_pkg.service_id is distinct from new.service_id then
      raise exception 'PACKAGE_MISMATCH'
        using errcode = 'P0001',
              detail = format('package_id=%s', new.package_id);
    end if;
  end if;

  -- c. 學員自己送的申請：只能照方案
  if tg_op = 'INSERT'
     and auth.uid() is not null
     and new.customer_id = auth.uid()
     and new.approval_status = 'pending_review'
     and new.tenant_id not in (select public.current_user_tenant_ids())
     and not public.is_platform_admin() then
    if new.package_id is null
       or not v_pkg.is_active
       or new.classes_total <> v_pkg.class_count
       or new.classes_used <> 0
       or new.origin is distinct from 'purchase'
       or new.expires_at is not null
       or new.source_booking_id is not null then
      raise exception 'PURCHASE_REQUEST_INVALID'
        using errcode = 'P0001',
              detail = format('package_id=%s', new.package_id);
    end if;
  end if;

  return new;
end;
$$;

comment on function public.customer_purchases_guard() is
  '購買寫入前檢查：服務與方案必須屬於同一個團隊；學員自己送的申請只能照上架中的方案（20261207100000）。';

drop trigger if exists customer_purchases_guard on public.customer_purchases;
create trigger customer_purchases_guard
  before insert or update of tenant_id, service_id, package_id, approval_status on public.customer_purchases
  for each row execute function public.customer_purchases_guard();

-- ---------- 2. 時段、重複規則 ----------
create or replace function public.guard_service_same_tenant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_service_tenant uuid;
begin
  select s.tenant_id into v_service_tenant
    from public.services s
   where s.id = new.service_id;
  if v_service_tenant is distinct from new.tenant_id then
    raise exception 'SERVICE_TENANT_MISMATCH'
      using errcode = 'P0001',
            detail = format('table=%s, service_id=%s', tg_table_name, new.service_id);
  end if;
  return new;
end;
$$;

comment on function public.guard_service_same_tenant() is
  '時段、重複規則寫入前檢查：服務必須屬於同一個團隊（20261207100000）。';

drop trigger if exists availability_slots_guard_service on public.availability_slots;
create trigger availability_slots_guard_service
  before insert or update of tenant_id, service_id on public.availability_slots
  for each row execute function public.guard_service_same_tenant();

drop trigger if exists recurring_rules_guard_service on public.recurring_rules;
create trigger recurring_rules_guard_service
  before insert or update of tenant_id, service_id on public.recurring_rules
  for each row execute function public.guard_service_same_tenant();

-- 觸發器函式不給任何人直接呼叫
revoke all on function public.customer_purchases_guard() from public, anon, authenticated;
revoke all on function public.guard_service_same_tenant() from public, anon, authenticated;
