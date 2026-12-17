# 預約流程改版 v2 第 2 階段（請假與改期）— 上線檢查表（給 terry 照著做）

> 本檔與司令的工作版同步（2026-12-07 QR-C）。SQL 檔、代跑查詢等不在 repo 裡的檔案，標「司令會提供」。

- **上線日：2026-12-08（週二；terry 12/7 定）。**
- 日期：2026-12-02；QR-C 整理（12/7 依 A、B 兩檔更新）。**這份文件沒有執行任何 SQL、沒有連正式資料庫。**
- 2026-12-03 QR-C 依整合分支 `feat/bfv2-p2-integration`（f32ddbb）的 SQL 檔對帳後更新：份數、④ 的驗證與還原、③ 的還原、Ⓓ 的最晚時間、① 的重跑提醒。對帳紀錄在 `2026-12-03-QR-上線檢查表對帳.md`（不在 repo 裡，司令會提供）。**SQL 一律以整合分支上的版本為準**（dev 上有兩份還是舊版）。
- 依據：`2026-12-02-bfv2-pr3-sql-review-pack.md`（SQL 審閱包）、`2026-12-02-bfv2-pr3-split.md`「上線當天的順序」、5 份 SQL 檔頭寫的驗證查詢與還原方式。
- 查詢都是從各個 SQL 檔的檔頭原樣抄過來的；兩邊不一致時**以 SQL 檔為準**，並請告訴司令修這份文件。
- 每一步都是：**你執行 → 跑驗證 → 結果符合才做下一步**。任何一步不符合就停，不要往下做，把畫面貼給司令。

## 先看這裡

> **12/08 當天照這個順序（A、B 兩檔版）**：
> 1. 「開始前確認」全部打勾（含備份、司令匯出對照資料）。
> 2. 跟司令說「要跑 A」→ 司令跑預覽、回「可以跑」→ terry 貼上 A 檔、按一次 Run → 跟司令說跑完了。
> 3. 司令驗證回「過了」→ **立刻**把上線 PR 轉 Ready、按合併（A 跑完起就是空窗期，中間不要停）。
> 4. 等 Vercel 部署成功（Node 22.x）、GitHub「E2E (Production)」綠 → 跟司令說。
> 5. 司令跑 ⑤、Ⓙ 的預覽、回「可以跑」→ terry 貼上 B 檔、按一次 Run → 跟司令說，司令回過了沒。
> 6. 「活動報名打開後的確認」「上線後的確認」。
>
> 用 A 檔時，下面「第一段」的 ① ② Ⓐ Ⓓ Ⓕ Ⓖ Ⓗ Ⓘ 不用提前分開跑，都包在 A 裡；「④ 之後確認排程」改成司令在跑 A 之前先查（代跑查詢 1-8），A 跑完再查一次。
>
> **12/7 晚起改成兩個檔執行**：`2026-12-07-QR-上線SQL-A-部署前.sql`（① ② Ⓐ Ⓘ Ⓓ Ⓕ Ⓖ Ⓗ ③ ④ Ⓑ，11 份）→ 部署 → `2026-12-07-QR-上線SQL-B-部署後.sql`（⑤ Ⓔ Ⓒ Ⓙ，4 份；共 15 份；12/8 #132 合併後補 Ⓙ），每個檔貼上整檔、按一次 Run。這兩個檔不在 repo 裡，由司令提供。
>
> 下面各步的預覽與驗證，上線當晚改由司令用唯讀連線代跑（看板第 3 題），整理在 `2026-12-07-QR-上線SQL-司令代跑查詢.md`（不在 repo 裡，司令會提供；含 A、B 合併後順序改變的處理）。下面「第一段／第二段」的步驟順序是原本一份一份跑的寫法，留著當每一步內容與還原的說明。司令那邊另有舊的拆檔與合併版，只留著對照，不要拿來執行。

1. SQL 一共 5 份，檔名的順序就是執行的順序。**前 2 份可以提前**（任何時候，舊程式不受影響），**後 3 份只能在上線當天**。
2. 上線當天真正有風險的只有一段：**執行第 3 份 → 第 4 份 → 部署完成**。這段時間線上是「新規則配舊畫面」，要連著做完、中間不要停。預估 15～20 分鐘（部署約佔一半）。
3. 第 5 份（資料轉換）**沒有一鍵還原**，要等新版程式部署成功之後才執行。
4. 還原做得到，但順序跟執行相反，而且**一定先退程式、再退 SQL**。

| 順序 | 檔（`supabase/migrations/`） | 什麼時候 | 執行後舊程式受影響嗎 |
|---|---|---|---|
| ① | `20261203100000_bfv2_p2_tables.sql` | 可提前 | 不受影響 |
| ② | `20261203100100_bfv2_p2_cron_gates.sql` | 可提前（① 之後） | 不受影響 |
| ③ | `20261203100200_bfv2_p2_booking_functions.sql` | 上線當天 | **會**（見「空窗期」） |
| ④ | `20261203100300_bfv2_p2_leave_functions.sql` | 緊接 ③ | 不受影響 |
| — | 合併 dev → master，等部署成功 | 緊接 ④ | — |
| ⑤ | `20261203100400_bfv2_p2_data_conversion.sql` | 部署成功之後 | 要配新版程式 |

## 同一次上線還有別的 SQL（不在這 5 份裡）

**terry 2026-12-02 的決定（司令轉達）：上線選平日白天；活動報名在同一次上線一起打開。** 所以這一次要執行的 SQL 一共 14 份（第 2 階段 5 份＋下面 Ⓐ～Ⓘ 9 份；12/4 QR-C 對帳更正，原寫 12 份；12/7 QR-B 加 Ⓘ）；12/7 QR-A 再加 Ⓙ，共 15 份，外加一個環境變數。**哪些已經執行過，請司令在上線前跟你對一次**（這份文件沒有查正式資料庫）；已經執行過的步驟直接打勾跳過。

| 代號 | 檔 | 內容 | 什麼時候 |
|---|---|---|---|
| Ⓐ | `20261202100000_event_signup.sql` | 活動報名的資料表與函式（全部是新增） | **可提前**，任何時候 |
| Ⓑ | `20261201100000_notification_prefs_unify.sql` | 推播偏好整合（純資料，只做一次） | 上線當天，**部署前一刻**；跑完立刻部署 |
| Ⓒ | `20261202100100_event_signup_cron.sql` | 每日整理工作多呼叫一支函式 | 上線當天，部署成功之後；要在 Ⓐ 之後 |
| Ⓓ | `20261204100100_event_signup_followups.sql` | 活動報名的兩個補強（收款帳號自動記下誰改的、教練端讀名額的函式） | **可提前**，Ⓐ 之後；**最晚要在按合併之前**（新程式的活動名單、編輯活動、儲存活動會用到它，沒有就顯示讀取失敗） |
| Ⓔ | `20261204100000_event_slot_blocking.sql` | 活動擋住同時間的時段（預約表多一個檢查、公開頁列時段多一個條件） | 上線當天，**部署成功之後**；要在 Ⓐ 之後。不要提前 |
| Ⓕ | `20261205100000_team_member_names.sql` | 助教看得到同一教練團隊其他在職教練的名字（新增一支只回名字的函式，不動成員表的讀取規則） | **可提前**，任何時候；最晚在按合併之前（沒有它，助教看別人時段時教練名字是空白，畫面不會壞） |
| Ⓗ | `20261205100100_team_unavailable_times.sql` | 助教看得到同一教練團隊其他教練的不可用時間、看不到原因（新增一支只回時間的函式，不動不可用時段表的讀取規則） | **可提前**，任何時候；最晚在按合併之前（沒有它，新程式只顯示自己的不可用時間，畫面不會壞） |
| Ⓖ | `20261205100200_booking_aggregates.sql` | 學員頁（預約數、最後上課、近期預約）與每週摘要（學員下週預約數、在職教練下週時段數）改由資料庫加總（4 支唯讀函式，全部是新增） | **可提前**，任何時候；**最晚要在按合併之前**（新程式的學員頁與每週摘要會用到，沒有就顯示讀取失敗、每週摘要不發） |
| Ⓘ | `20261205100300_member_removal_guard.sql` | 移除成員前資料庫也擋一道：還有未來時段、啟用中的重複規則、尚未結束的活動（帶活動的教練）就不能改成已移除（成員表加一個觸發器，不改資料） | **可提前**，任何時候；建議在 Ⓐ 之後（Ⓐ 還沒執行時照樣可以執行，只是不檢查活動）。新舊程式都相容；沒有它，新程式仍會在畫面那一道擋 |
| Ⓙ | `20261207100000_purchase_tenant_guard.sql` | 購買、時段、重複規則只能掛同一個教練團隊的服務；學員自己送的購買申請只能照上架中的方案（三張表各加一個寫入前觸發器，不改資料；12/7 系統檢視上線前必修 ①②） | 上線當天，**部署成功之後**（司令 12/7 定：明早複核過才加進來）。新舊程式都相容；沒有它，新程式只在畫面那一道擋 |

**一個不要做的事：舊檔 `20261126110000_group_slot_visibility_functions.sql`（團班時段可見性的函式）之後不要再重跑。** Ⓔ 會把裡面那支「列出可預約時段」的函式換成多一個活動條件的版本；重跑舊檔會把它蓋回沒有活動條件的版本，被活動擋住的時段又會出現在公開頁。（Ⓔ 的「還原」就是刻意做這件事，那是唯一的例外。）

- **環境變數**：到 Vercel 把正式環境的 `NEXT_PUBLIC_EVENTS_ENABLED` 設成 `true`。這個值是**建置時就決定**的，所以要在按合併**之前**設好；合併之後才設的話，要再重新部署一次才會生效。沒有設成 `true` 時，活動的入口與頁面都不會出現（不會壞，只是看不到）。
- 活動報名「查詢我的報名」的防濫用用的是現有的排程密鑰（`CRON_SECRET`），不用另外設定。

各步驟放在下面的時間順序裡：

| 什麼時候 | 照這個順序 |
|---|---|
| 可提前（第一段） | ① → ②；Ⓐ → Ⓓ；Ⓕ；Ⓖ；Ⓗ；Ⓘ（六組互不相干，哪一組先都可以；Ⓘ 建議在 Ⓐ 之後） |
| 上線當天，部署之前 | 預覽 → ③ → ④ → 確認排程 → Ⓑ（**用 A 檔時**：司令預覽＋確認排程權限 → A 檔一次跑完 ① ② Ⓐ Ⓘ Ⓓ Ⓕ Ⓖ Ⓗ ③ ④ Ⓑ → 司令驗證） |
| 部署 | 設好環境變數（要更早）→ 合併 → 等部署與自動 e2e |
| 上線當天，部署成功之後 | ⑤ → Ⓔ → Ⓒ → Ⓙ（**用 B 檔時**：司令預覽 → B 檔一次跑完 → 司令驗證） |

---

## 第一段：可以提前做的（① ②）

### ① 資料表

> **12/3 之前已經執行過 ① 的話，要用整合分支上的新版再執行一次**（可以重跑）。12/3 把請假申請的讀取規則改回「助教只看自己時段的」，舊版是整個教練團隊都看得到。下面第 4 個驗證就是在查這一點。

- [ ] 執行 `20261203100000_bfv2_p2_tables.sql`
- [ ] 跑驗證：

```sql
select column_name from information_schema.columns
 where table_schema = 'public'
   and ((table_name = 'availability_slots' and column_name = 'formed_at')
     or (table_name = 'customer_purchases' and column_name = 'source_booking_id'));
-- 預期：2 列

select relrowsecurity from pg_class where relname = 'leave_requests';
-- 預期：true

select policyname, cmd from pg_policies where tablename = 'leave_requests';
-- 預期：只有 1 條，cmd 是 SELECT

select qual like '%is_own_slot_booking%' from pg_policies where tablename = 'leave_requests';
-- 預期：true（12/3 的新版；false 代表是 12/2 的舊版，請重新執行這個檔）
```

> 第 4 個驗證是這份文件依 12/3 的改動補的（檔頭沒有附）。

- [ ] 四個結果都符合

不符合時的還原（表裡還沒有資料時才能用）：

```sql
drop table if exists public.leave_requests;
drop index if exists public.idx_customer_purchases_source_booking;
alter table public.customer_purchases drop column if exists source_booking_id;
alter table public.availability_slots drop column if exists formed_at;
```

### ② 排程判斷

- [ ] 執行前先記下現在的排程（等一下要比對）：

```sql
select jobname, command from cron.job where jobname in ('checkin-reminder', 'auto-cancel-group-class');
```

- [ ] 執行 `20261203100100_bfv2_p2_cron_gates.sql`
- [ ] 跑驗證：

```sql
select public.checkin_reminder_due(), public.group_auto_cancel_due();
-- 預期：各回 true 或 false，不報錯

select jobname, command from cron.job where jobname in ('checkin-reminder', 'auto-cancel-group-class');
-- 預期：2 筆，內容跟執行前一模一樣（這個檔不動排程）
```

- [ ] 兩個結果都符合

還原：重新執行 `20261130160000_cron_gate_and_cleanup.sql` 的第 1、2 段（那兩支函式原本的內容）。

### Ⓐ 活動報名的資料表與函式（可提前；跟 ① ② 沒有先後關係）

- [ ] 執行前先確認名稱沒有被用掉（兩個查詢都應該**查不到任何一列**）：

```sql
select tablename from pg_tables
 where schemaname = 'public'
   and tablename in ('events','event_questions','event_signups','tenant_payment_settings');

select proname from pg_proc
 where pronamespace = 'public'::regnamespace
   and (proname like 'event%' or proname = 'events_assign_prefix');
```

- [ ] 執行 `20261202100000_event_signup.sql`，沒有錯誤訊息
- [ ] 跑驗證（檔頭還有更多權限檢查，這裡列最要緊的；要全部跑請看該檔第 88～120 行）：

```sql
select tablename, rowsecurity from pg_tables
 where schemaname = 'public'
   and tablename in ('events','event_questions','event_signups','tenant_payment_settings');
-- 預期：4 列，rowsecurity 都是 true

select count(*) from pg_policies
 where schemaname = 'public'
   and tablename in ('events','event_questions','event_signups','tenant_payment_settings');
-- 預期：9

select has_table_privilege('anon', 'public.event_signups', 'select');            -- 預期：false
select has_table_privilege('anon', 'public.tenant_payment_settings', 'select');  -- 預期：false
select has_function_privilege('service_role', 'public.event_signup_get(text)', 'execute');  -- 預期：true
select has_function_privilege('authenticated', 'public.event_signup_get(text)', 'execute'); -- 預期：false
```

- [ ] 結果都符合

還原（還沒有任何活動資料時才可以直接用）：照該檔第 122～152 行的語法（12/3 檔頭補了先退 Ⓔ、Ⓓ、Ⓒ 的順序，行號跟著變）。有資料時先問。**Ⓔ、Ⓓ、Ⓒ 已經執行過的話，要先照各自的還原退掉，最後才退 Ⓐ**——特別是 Ⓔ：它在預約表上的檢查會讀活動表，先刪活動表會讓之後**每一筆預約都失敗**。

### Ⓓ 活動報名的兩個補強（可提前；Ⓐ 之後，最晚在按合併之前）

- [ ] 執行前確認（唯讀）：

```sql
select to_regclass('public.tenant_payment_settings') is not null;
-- 預期：true（Ⓐ 已執行）
```

- [ ] 執行 `20261204100100_event_signup_followups.sql`，沒有錯誤訊息
- [ ] 跑驗證：

```sql
select tgname from pg_trigger
 where tgrelid = 'public.tenant_payment_settings'::regclass and tgname = 'tenant_payment_settings_stamp';
-- 預期：1 列

select has_function_privilege('authenticated', 'public.event_seats_taken_for_member(uuid)', 'execute');  -- 預期：true
select has_function_privilege('anon', 'public.event_seats_taken_for_member(uuid)', 'execute');           -- 預期：false
select has_function_privilege('authenticated', 'public.tenant_payment_settings_stamp()', 'execute');     -- 預期：false
```

- [ ] 結果都符合

還原（**只能在新程式上線之前用**；新程式上線後刪掉 `event_seats_taken_for_member`，教練的活動名單、編輯活動、儲存活動都會顯示讀取失敗）：

```sql
drop trigger if exists tenant_payment_settings_stamp on public.tenant_payment_settings;
drop function if exists public.tenant_payment_settings_stamp();
drop function if exists public.event_seats_taken_for_member(uuid);
```

### Ⓕ 助教看得到其他教練的名字（可提前；任何時候，最晚在按合併之前）

- [ ] 執行前確認（唯讀）：

```sql
select to_regprocedure('public.tenant_team_member_names(uuid)');
-- 預期：空白（重跑時有值也沒關係）
```

- [ ] 執行 `20261205100000_team_member_names.sql`，沒有錯誤訊息
- [ ] 跑驗證：

```sql
select has_function_privilege('authenticated', 'public.tenant_team_member_names(uuid)', 'execute');  -- 預期：true
select has_function_privilege('anon', 'public.tenant_team_member_names(uuid)', 'execute');           -- 預期：false
```

- [ ] 結果都符合

還原（程式不用退版；新程式讀不到這支函式時，助教看別人時段的教練名字會變回空白）：

```sql
drop function if exists public.tenant_team_member_names(uuid);
```

### Ⓖ 學員頁與每週摘要改由資料庫加總（可提前；任何時候，最晚在按合併之前）

- [ ] 執行前確認（唯讀）：

```sql
select to_regprocedure('public.current_user_tenant_ids()') is not null,
       to_regprocedure('public.is_platform_admin()') is not null;
-- 預期：true, true
select proname from pg_proc
 where pronamespace = 'public'::regnamespace
   and proname in ('tenant_customer_booking_stats', 'tenant_customer_recent_bookings',
                   'weekly_summary_customer_counts', 'weekly_summary_member_counts');
-- 預期：0 列（重跑時 4 列也沒關係）
```

- [ ] 執行 `20261205100200_booking_aggregates.sql`，沒有錯誤訊息
- [ ] 跑驗證：

```sql
-- 1) 4 支都在；學員頁兩支是 false、每週摘要兩支是 true
select proname, prosecdef from pg_proc
 where pronamespace = 'public'::regnamespace
   and proname in ('tenant_customer_booking_stats', 'tenant_customer_recent_bookings',
                   'weekly_summary_customer_counts', 'weekly_summary_member_counts')
 order by proname;

-- 2) 權限（照順序預期：true、false、true、false、false、true、false、true）
select has_function_privilege('authenticated', 'public.tenant_customer_booking_stats(uuid)', 'execute'),
       has_function_privilege('anon',          'public.tenant_customer_booking_stats(uuid)', 'execute'),
       has_function_privilege('authenticated', 'public.tenant_customer_recent_bookings(uuid, int, uuid)', 'execute'),
       has_function_privilege('anon',          'public.tenant_customer_recent_bookings(uuid, int, uuid)', 'execute'),
       has_function_privilege('authenticated', 'public.weekly_summary_customer_counts(timestamptz)', 'execute'),
       has_function_privilege('service_role',  'public.weekly_summary_customer_counts(timestamptz)', 'execute'),
       has_function_privilege('authenticated', 'public.weekly_summary_member_counts(timestamptz)', 'execute'),
       has_function_privilege('service_role',  'public.weekly_summary_member_counts(timestamptz)', 'execute');

-- 3) 學員頁對帳：以某個團隊 Owner 的身分呼叫，跟直接數表比（rollback，不改資料）
--    <tenant_id>、<owner_user_id> 換成實際值（從 tenant_members 查 role = 'owner' 的那位）
begin;
set local role authenticated;
select set_config('request.jwt.claims',
                  json_build_object('sub', '<owner_user_id>', 'role', 'authenticated')::text, true);
select count(*) as 學員數, sum(total_bookings) as 預約總數
  from public.tenant_customer_booking_stats('<tenant_id>');
select count(*) as 明細列數, max(rn) as 最大名次
  from public.tenant_customer_recent_bookings('<tenant_id>', 10);
rollback;
select count(distinct customer_id) as 學員數, count(*) as 預約總數
  from public.bookings where tenant_id = '<tenant_id>';
-- 預期：學員數、預約總數兩邊相同；最大名次不超過 10

-- 4) 每週摘要對帳：下週一 00:00（台灣時間），跟直接數表比（rollback，不改資料）
begin;
set local role service_role;
select count(*) as 學員人數, sum(booking_count) as 預約數
  from public.weekly_summary_customer_counts(
         (date_trunc('week', now() at time zone 'Asia/Taipei') + interval '7 days') at time zone 'Asia/Taipei');
select count(*) as 教練人數, sum(slot_count) as 時段數
  from public.weekly_summary_member_counts(
         (date_trunc('week', now() at time zone 'Asia/Taipei') + interval '7 days') at time zone 'Asia/Taipei');
rollback;
with w as (select (date_trunc('week', now() at time zone 'Asia/Taipei') + interval '7 days')
                  at time zone 'Asia/Taipei' as ws)
select count(distinct b.customer_id) as 學員人數, count(*) as 預約數
  from public.bookings b join public.availability_slots s on s.id = b.slot_id, w
 where b.status in ('pending', 'confirmed')
   and s.start_at >= w.ws and s.start_at < w.ws + interval '168 hours';
with w as (select (date_trunc('week', now() at time zone 'Asia/Taipei') + interval '7 days')
                  at time zone 'Asia/Taipei' as ws)
select count(distinct m.user_id) as 教練人數, count(*) as 時段數
  from public.availability_slots s join public.tenant_members m on m.id = s.member_id, w
 where s.status <> 'cancelled' and m.status = 'active' and m.user_id is not null
   and s.start_at >= w.ws and s.start_at < w.ws + interval '168 hours';
-- 預期：兩組各自兩邊相同
```

- [ ] 結果都符合

還原（新程式已上線時要**先退版程式**，否則學員頁與每週摘要會顯示讀取失敗）：

```sql
drop function if exists public.weekly_summary_member_counts(timestamptz);
drop function if exists public.weekly_summary_customer_counts(timestamptz);
drop function if exists public.tenant_customer_recent_bookings(uuid, int, uuid);
drop function if exists public.tenant_customer_booking_stats(uuid);
```

> 每週摘要只在週日 20:00（台灣時間）跑。上線若在週日晚上前後，要先確認 Ⓖ 已執行再部署，否則那一週不會發摘要。

### Ⓗ 助教看得到其他教練的不可用時間（可提前；任何時候，最晚在按合併之前）

- [ ] 執行前確認（唯讀）：

```sql
select to_regprocedure('public.team_unavailable_times(uuid,uuid[],timestamptz,timestamptz)');
-- 預期：空白（重跑時有值也沒關係）
```

- [ ] 執行 `20261205100100_team_unavailable_times.sql`，沒有錯誤訊息
- [ ] 跑驗證：

```sql
select has_function_privilege('authenticated', 'public.team_unavailable_times(uuid,uuid[],timestamptz,timestamptz)', 'execute');  -- 預期：true
select has_function_privilege('anon', 'public.team_unavailable_times(uuid,uuid[],timestamptz,timestamptz)', 'execute');           -- 預期：false
```

- [ ] 結果都符合

還原（程式不用退版；新程式讀不到這支函式時，只顯示自己的不可用時間）：

```sql
drop function if exists public.team_unavailable_times(uuid, uuid[], timestamptz, timestamptz);
```

### Ⓘ 移除成員前資料庫也擋一道（可提前；任何時候，建議在 Ⓐ 之後）

- [ ] 執行前確認（唯讀）：

```sql
select tgname from pg_trigger
 where tgrelid = 'public.tenant_members'::regclass and tgname = 'tenant_members_guard_removal';
-- 預期：沒有資料（重跑時有一列也沒關係）
```

- [ ] 執行 `20261205100300_member_removal_guard.sql`，沒有錯誤訊息
- [ ] 跑驗證：

```sql
select tgname from pg_trigger
 where tgrelid = 'public.tenant_members'::regclass and tgname = 'tenant_members_guard_removal';  -- 預期：一列
select to_regprocedure('public.tenant_members_guard_removal()') is not null;                     -- 預期：true
```

- [ ] 結果都符合

> 執行後舊程式的行為：有未來時段的助教按「移除」會失敗、畫面顯示看不懂的錯誤，助教不會被移除（新程式上線後改成白話提示）。沒有未來時段的照常移除。

還原（程式不用退版；新程式自己會先查）：

```sql
drop trigger if exists tenant_members_guard_removal on public.tenant_members;
drop function if exists public.tenant_members_guard_removal();
```

> ① ② Ⓐ Ⓓ Ⓕ Ⓖ Ⓗ Ⓘ 做完之後，線上不會有任何變化（Ⓘ 只在移除成員時多一道檢查）。上線當天從第二段開始。

---

## 第二段：上線當天

### 當天注意（先讀過一次；QR-B 2026-12-02 整理資料庫測試時發現的）

1. **不要為了「試試看」手動呼叫這三支函式**：`auto_cancel_unformed_slots`、`expire_leave_requests`、`leave_requests_due_reminder`。它們不分教練團隊，用後端金鑰呼叫一次就會處理**全站的真實資料**，而且不會發通知（通知是排程路由發的）。讓排程自己跑就好。
2. **想代學員或教練做動作，要用真實帳號登入**。後端金鑰呼叫不了確認、取消、學員臨時取消、代改期、關閉時段、請假送出／撤回／處理這 8 支（它們需要知道是誰做的）；只有預約與簽到可以。
3. **兩個平台設定一定要在**：`reminder_lead_hours`、`makeup_grace_days`（司令 12/2 查過都有；下面「開始前確認」會再查一次）。少了的話，請假提醒那一段排程每一輪都失敗、退回時改發補堂會被擋。
4. **整合測試不是一次全跑**：請假與自動取消兩個檔要單獨跑、全套要一個檔一個檔跑、有一個案例預設不跑。順序在 `2026-12-02-QR-PR3-包5-資料庫測試-結果與疑點.md` 第四節（不在 repo 裡，司令會提供）。這件事由司令安排的分頁做，你只要知道它需要一段時間。

### 開始前確認（全部打勾才開始）

- [ ] ① ② Ⓐ Ⓓ Ⓕ Ⓖ Ⓗ Ⓘ 已經執行、驗證都符合（**用 A 檔時這一項跳過**：這 8 份都包在 A 檔裡，跟 ③ ④ Ⓑ 一起跑）
- [ ] Vercel 正式環境的 `NEXT_PUBLIC_EVENTS_ENABLED` 已經設成 `true`（要在按合併之前）
- [ ] dev → master 的上線 PR 已經開好、檢查都通過、沒有衝突（先不要按合併）
- [ ] 上線 PR 的說明有列出這次要執行的 SQL 檔
- [ ] 四個分頁都沒有在跑整合測試或 e2e（跟司令確認）
- [ ] 現在是離峰時間，而且接下來 30 分鐘你可以不被打斷
- [ ] **備份**：terry 打開 Supabase 後台 Database → Backups，確認有今天的備份（沒有就先手動做一次）
- [ ] **司令匯出對照用資料**：跑 A 之前、跑 B 之前，司令各用唯讀連線把 `bookings`、`customer_purchases`、`availability_slots`、`activity_log`、`notification_preferences`、`platform_settings`、`tenant_members` 七張表匯出，交給司令保存（資料量很小）。萬一 ⑤ 要手動還原，可以拿來對照（2026-12-07 QR-D 提出、司令補派）
- [ ] 手邊開著：Supabase 的 SQL 編輯器、GitHub 的上線 PR、Vercel 的部署頁
- [ ] 兩個平台設定都在（預期 2 列）：

```sql
select key, value from public.platform_settings
 where key in ('reminder_lead_hours', 'makeup_grace_days');
```


### ③ 之前：兩個預覽查詢（只看，不改資料）

**預覽一：執行第 3 份之後，5 分鐘內會被自動取消的時段**

```sql
select s.id, s.start_at, sv.name, sv.min_attendance, sv.cancel_deadline_hours,
       (select count(*) from public.bookings b
         where b.slot_id = s.id and b.status in ('pending', 'confirmed')) as active
  from public.availability_slots s
  join public.services sv on sv.id = s.service_id
 where s.status <> 'cancelled'
   and sv.min_attendance >= 2
   and s.start_at > now()
   and s.start_at - sv.cancel_deadline_hours * interval '1 hour' <= now()
 order by s.start_at;
```

- `active` 比 `min_attendance` 小的那幾列：第 3 份執行後 **5 分鐘內會被自動取消，學員會收到通知**。
- `active` 大於等於 `min_attendance` 的：會被補上成班時間，不會被取消。
- [ ] 看過結果。會被取消的時段你都知道、可以接受（有不該取消的 → **停**，先處理那堂課再上線）

**預覽二：會被補上成班時間的時段**

```sql
select s.id, s.start_at, sv.name, sv.min_attendance,
       (select count(*) from public.bookings b
         where b.slot_id = s.id and b.status in ('pending', 'confirmed')) as active
  from public.availability_slots s join public.services sv on sv.id = s.service_id
 where sv.min_attendance >= 2 and s.formed_at is null
   and s.status <> 'cancelled' and s.start_at > now()
   and (select count(*) from public.bookings b
         where b.slot_id = s.id and b.status in ('pending', 'confirmed')) >= sv.min_attendance;
```

- [ ] 看過結果（這些課之後會顯示「已成班」）。把列數記下來：＿＿＿ 列

### ③ 預約函式（從這裡開始到部署成功，連著做）

- [ ] 記下開始時間：＿＿：＿＿
- [ ] 執行 `20261203100200_bfv2_p2_booking_functions.sql`，沒有錯誤訊息
- [ ] 跑驗證：

```sql
-- 新函式都在（預期 4 列）
select proname from pg_proc
 where pronamespace = 'public'::regnamespace
   and proname in ('close_slot', 'late_cancel_booking', 'auto_cancel_unformed_slots', 'refund_class')
 order by proname;

-- 剛才預覽二的時段都補上成班時間了（預期：跟預覽二記下的列數一樣）
select count(*) from public.activity_log
 where event = 'slot.formed' and detail ->> 'trigger' = 'p2_conversion';

-- 再跑一次預覽二的查詢（預期：0 列）
```

- [ ] 三個結果都符合（不符合 → 看最後的「還原」）

> 上面三個驗證查詢是這份文件依檔案內容寫的（第 3 份的檔頭沒有附驗證查詢）；`activity_log` 那一個只在這是第一次執行時成立。

### ④ 請假函式

- [ ] 執行 `20261203100300_bfv2_p2_leave_functions.sql`，沒有錯誤訊息
- [ ] 跑驗證：

```sql
-- 預期 7 列
select proname from pg_proc
 where pronamespace = 'public'::regnamespace
   and proname in ('submit_leave_request', 'withdraw_leave_request', 'resolve_leave_request',
                   'expire_leave_requests', 'leave_requests_due_reminder',
                   'team_pending_leave_booking_ids', 'check_leave_reschedule_target')
 order by proname;
```

- [ ] 7 列都在（`team_pending_leave_booking_ids` 是 12/3 新增的，給助教在預約清單看「有請假申請」的標記；`check_leave_reschedule_target` 是送出請假時檢查想改去的時段的內部函式）

> 這個驗證查詢也是這份文件寫的（第 4 份的檔頭只有還原語法）。

- [ ] 確認拿到的是 12/3 之後的版本（請假原因不再複製到預約）：

```sql
select prosrc like '%cancel_reason = null%' from pg_proc
 where pronamespace = 'public'::regnamespace and proname = 'resolve_leave_request';
-- 預期：true（false＝舊版，助教看別的教練時段的預約讀得到學員的請假原因）
```

### ④ 之後、部署之前：確認排程還叫得動

- [ ] 請司令用唯讀的方式再查一次：**後端身分可以執行** `checkin_reminder_due`、`group_auto_cancel_due` 這兩支排程判斷函式。
  - 為什麼要查：SQL 只收回「沒登入的人」與「登入者」的執行權限，沒有明確寫給後端身分，是靠資料庫的預設。執行前司令查過是可以的。
  - 不能執行的話，兩個排程會整個不動（簽到提醒、人數不足自動取消、請假逾時都不會跑）→ **停**，先補授權再部署。
  - 你自己也可以看一個旁證（要等 5 分鐘以上才有新的紀錄）：

```sql
select j.jobname, d.status, d.start_time, d.return_message
  from cron.job_run_details d
  join cron.job j on j.jobid = d.jobid
 where j.jobname in ('checkin-reminder', 'auto-cancel-group-class')
 order by d.start_time desc limit 6;
-- 預期：最近幾筆都是 succeeded
```

### Ⓑ 推播偏好整合（部署前一刻；只做一次）

- [ ] 跑該檔檔頭的「轉換前預覽」A（第 39～49 行），看會影響多少人。12/1 的狀況是正式資料庫沒有任何人存過推播設定，所以預期 `users_with_prefs` 是 0 或很小；數字很大 → **停**，先問。
- [ ] 執行 `20261201100000_notification_prefs_unify.sql`，沒有錯誤訊息
- [ ] 跑驗證：

```sql
select key, value from public.platform_settings where key = 'notification_prefs_unified_at';
-- 預期：1 列
```

（檔頭第 71～85 行還有一個「舊開關是關、勾選表卻是開」的檢查，預期 0 列；有人存過設定時請一起跑。）

- [ ] 符合。這一份不用還原資料：舊開關的值沒有被動到，程式退版後行為跟轉換前相同。

### 部署

- [ ] 在上線 PR 按合併（dev → master）
- [ ] 等 Vercel 的正式部署顯示成功
- [ ] 等 GitHub 上「E2E (Production)」那一輪跑完。**這一輪要是綠的才往下**
- [ ] 記下部署成功的時間：＿＿：＿＿

**空窗期（③ 執行後到部署成功之前）線上會看到的現象，都是預期內的：**

- 預約照常成立，而且直接是「已確認」，但舊畫面還寫「等教練確認」；教練收到的通知還叫「新預約申請」。
- 學員過了取消期限按取消，會看到「操作失敗，請稍後再試」。
- 待確認的預約按改期，會看到「操作失敗」。
- 簽到、教練確認與拒絕、期限內的取消與改期、自動取消都照常。

部署失敗、或 E2E 那一輪是紅的 → **停**，貼給司令。不要自己重試合併，也不要先跑 ⑤。

### ⑤ 資料轉換（部署成功之後才做；沒有一鍵還原）

- [ ] 跑預覽 A（會被改成已確認的預約）。把列數記下來：＿＿＿ 列

```sql
select b.id, b.customer_id, s.start_at, sv.name
  from public.bookings b
  join public.availability_slots s on s.id = b.slot_id
  join public.services sv on sv.id = b.service_id
 where b.status = 'pending' and s.start_at > now()
 order by s.start_at;
```

- [ ] 跑預覽 B（已過上課時間卻還是待確認的舊預約；會被取消並退回 1 堂）。把列數記下來：＿＿＿ 列

```sql
select b.id as booking_id, b.customer_id, s.start_at, sv.name as service_name,
       cp.id as purchase_id, cp.classes_total, cp.classes_used, cp.expires_at,
       (cp.expires_at is not null and cp.expires_at <= now()) as will_issue_makeup
  from public.bookings b
  join public.availability_slots s on s.id = b.slot_id
  join public.services sv on sv.id = b.service_id
  left join public.customer_purchases cp on cp.id = b.purchase_id
 where b.status = 'pending' and s.start_at <= now();
-- will_issue_makeup 是 true：會發補堂；false：會加回原本那筆購買
```

- 11/26 你跑的時候 B 是 1 筆（原上課時間 2026-06-02）。數字跟那時差很多 → **停**，先問。
- [ ] 兩個預覽的數字都合理
- [ ] 執行 `20261203100400_bfv2_p2_data_conversion.sql`，沒有錯誤訊息
- [ ] 跑驗證：

```sql
select count(*) from public.bookings b join public.availability_slots s on s.id = b.slot_id
 where b.status = 'pending' and s.start_at > now();
-- 預期：0

select key, value from public.platform_settings where key = 'bfv2_p2_converted_at';
-- 預期：1 列

select count(*) from public.notification_log
 where channel = 'in_app' and body like '系統改版調整：%';
-- 預期：等於預覽 A 記下的列數

select count(*) from public.bookings b join public.availability_slots s on s.id = b.slot_id
 where b.status = 'pending' and s.start_at <= now();
-- 預期：0
```

- [ ] 四個結果都符合

被轉換的學員各會收到一則站內通知（不推播）。

### Ⓔ 活動擋住同時間的時段（部署成功之後；Ⓐ 要已經執行）

為什麼放在部署之後：程式先上線、這一份還沒執行時不會壞；反過來先執行、程式還是舊版時，學員被擋會看到通用的「操作失敗，請稍後再試」。

- [ ] 執行前確認（唯讀）：

```sql
select proname from pg_proc
 where pronamespace = 'public'::regnamespace
   and proname in ('slot_blocked_by_event', 'bookings_block_event_slots');
-- 預期：0 列（重跑這個檔時會是 2 列，也沒關係）

select tgname from pg_trigger where tgrelid = 'public.bookings'::regclass and not tgisinternal;
-- 預期：bookings_set_updated_at、bookings_fill_cancel_deadline

select to_regclass('public.events') is not null;
-- 預期：true（Ⓐ 已執行）
```

- [ ] 執行 `20261204100000_event_slot_blocking.sql`，沒有錯誤訊息
- [ ] 跑驗證：

```sql
select tgname, tgenabled from pg_trigger
 where tgrelid = 'public.bookings'::regclass and tgname = 'bookings_block_event_slots';
-- 預期：1 列，tgenabled 是 O

select has_function_privilege('anon', 'public.slot_blocked_by_event(uuid)', 'execute');           -- 預期：true
select has_function_privilege('authenticated', 'public.bookings_block_event_slots()', 'execute'); -- 預期：false

select pg_get_functiondef('public.public_bookable_slots(uuid,uuid,timestamptz,timestamptz)'::regprocedure)
  like '%slot_blocked_by_event%';
-- 預期：true

select public.slot_blocked_by_event('00000000-0000-0000-0000-000000000000');
-- 預期：false

select indexname from pg_indexes where indexname = 'events_host_members_blocking_idx';
-- 預期：1 列
```

- [ ] 結果都符合
- [ ] 用學員帳號打開任一位教練的公開頁，時段照常列得出來、可以走到確認頁（這時還沒有任何活動，不應該有時段被擋）

這一份動到兩個既有的東西：預約表多一個「新增前」的檢查、公開頁列時段的函式多一個條件。**沒有任何活動的教練團隊完全不受影響。**

還原：照該檔第 66～113 行「還原語法」整段執行（會把公開頁列時段的函式換回原本的內容）。程式不用退版。

### Ⓒ 活動報名的每日整理（部署成功之後；Ⓐ 要已經執行）

- [ ] 執行前先看現在的排程：

```sql
select jobname, schedule, command from cron.job order by jobid;
-- 預期：3 筆，其中 cleanup-cron-history 的 command 只有一句 delete
```

- [ ] 執行 `20261202100100_event_signup_cron.sql`
- [ ] 跑驗證：

```sql
select jobname, schedule, command from cron.job order by jobid;
-- 預期：仍然 3 筆；cleanup-cron-history 的 schedule 仍是 17 3 * * *，command 多了 event_daily_cleanup()
```

- [ ] 符合。隔天再看一次這個工作有沒有成功（它每天台北時間 11:17 跑）：

```sql
select status, return_message, start_time from cron.job_run_details
 where jobid = (select jobid from cron.job where jobname = 'cleanup-cron-history')
 order by start_time desc limit 3;
```

- 要留意：這支每日整理會把活動結束滿 90 天的報名資料**真的刪除**，刪了救不回來（這是規格定的）。「一個工作放兩句指令」的寫法沒有在真的排程上實測過，所以隔天那一次確認不要省。
- 還原（改回只清排程紀錄）：

```sql
select cron.schedule(
  'cleanup-cron-history', '17 3 * * *',
  $$delete from cron.job_run_details where coalesce(end_time, start_time) < now() - interval '7 days'$$
);
```

### Ⓙ 購買與時段只能掛同團隊的服務（部署成功之後；司令複核過才做）

> **用 B 檔時**：Ⓙ 已包在 B 檔最後（12/8 #132 複核通過、合進整合分支後補上），不用另外跑。下面的執行前確認與驗證由司令代跑（代跑查詢 3-4、4-3b）。

- [ ] 執行前確認（唯讀）：

```sql
select
  (select count(*) from public.customer_purchases cp join public.services s on s.id = cp.service_id
    where s.tenant_id <> cp.tenant_id) as purchase_mismatch,
  (select count(*) from public.customer_purchases cp join public.service_packages p on p.id = cp.package_id
    where p.tenant_id <> cp.tenant_id or p.service_id <> cp.service_id) as purchase_package_mismatch,
  (select count(*) from public.availability_slots sl join public.services s on s.id = sl.service_id
    where s.tenant_id <> sl.tenant_id) as slot_mismatch,
  (select count(*) from public.recurring_rules r join public.services s on s.id = r.service_id
    where s.tenant_id <> r.tenant_id) as rule_mismatch,
  (select count(*) from public.bookings b join public.services s on s.id = b.service_id
    where s.tenant_id <> b.tenant_id) as booking_mismatch;
-- 預期：0、1、0、0、0（前四個是 12/7 司令查的結果，那 1 筆見下面說明；最後一個是退回發補堂會用到的預約）。比這多就先停下來告訴司令
```

- [ ] 執行 `20261207100000_purchase_tenant_guard.sql`，沒有錯誤訊息
- [ ] 跑驗證：

```sql
select tgrelid::regclass, tgname from pg_trigger
 where tgname in ('customer_purchases_guard', 'availability_slots_guard_service', 'recurring_rules_guard_service')
 order by 2;                                                                              -- 預期：三列
select to_regprocedure('public.customer_purchases_guard()') is not null,
       to_regprocedure('public.guard_service_same_tenant()') is not null;               -- 預期：true, true
```

- [ ] 結果都符合

> 那 1 筆舊資料（購買 129bc2e9…，待審、掛的方案屬於別的團隊）：執行後 Owner 按「核准」會看到「這筆申請的方案不屬於您的團隊，或和服務項目對不上，所以無法核准。請按「拒絕」，再請學員從方案頁重新申請。」，按「拒絕」照常。請 Owner 拒絕這筆，學員要買再從方案頁重新送出。

還原（程式不用退版；新程式自己會先檢查服務）：

```sql
drop trigger if exists customer_purchases_guard on public.customer_purchases;
drop trigger if exists availability_slots_guard_service on public.availability_slots;
drop trigger if exists recurring_rules_guard_service on public.recurring_rules;
drop function if exists public.customer_purchases_guard();
drop function if exists public.guard_service_same_tenant();
```

### 活動報名打開後的確認

- [ ] 用教練帳號登入，側欄看得到「活動」；點進去清單頁不報錯
- [ ] 沒看到「活動」→ 多半是環境變數在合併之後才設：到 Vercel 確認 `NEXT_PUBLIC_EVENTS_ENABLED` 是 `true`，再重新部署一次
- [ ] 各包列的實機項目（建立活動、公開報名、名單與匯出、行事曆上的活動）照司令給的清單走

### 上線後的確認

- [ ] 通知司令「SQL 與部署都做完了」。司令會安排一個分頁跑整合測試全套與 e2e（會寫正式資料庫，所以要你在那個分頁同意）
- [ ] 你自己走一次計畫的 H1～H17（清單在 `2026-11-26-booking-flow-v2-p2-cancel-reschedule-formation.md`）。最少先走這四個：
  - 學員預約一對一 → 直接顯示已確認（H2）
  - 過了取消期限的預約 → 沒有取消鈕，有「請假申請」
  - 教練端處理一筆請假申請
  - 5 分鐘後回來看預覽一那些時段：人數不足的被取消、學員有收到通知（H4）
- [ ] 隔天早上看一次排程有沒有照常跑：

```sql
select j.jobname, d.status, d.start_time, d.return_message
  from cron.job_run_details d
  join cron.job j on j.jobid = d.jobid
 where d.start_time > now() - interval '12 hours'
   and d.status <> 'succeeded'
 order by d.start_time desc limit 30;
-- 預期：0 列（沒有失敗的）
```

---

## 還原（出事時照這個順序；先告訴司令再做）

原則：**先退程式，再退 SQL**；SQL 照執行的相反順序退。

| 狀況 | 做什麼 |
|---|---|
| ① 或 ② 驗證不符合 | 用該步驟下面寫的還原語法。線上沒有受影響，不急 |
| ③ 或 ④ 執行失敗、或驗證不符合，**還沒部署** | 不要部署。照下面「退第 4 份、第 3 份」做，回到上線前 |
| 部署失敗，或部署後畫面大量出錯 | ⑤ 還沒跑的話：先在 Vercel 把正式站退回上一版，再「退第 4 份、第 3 份」 |
| ⑤ 已經跑了才發現問題 | **不要急著還原**。⑤ 沒有一鍵還原，先停下來跟司令討論。多數情況是往前修（改程式再部署），不是退回去 |
| 學員頁或每週摘要出問題（Ⓖ） | 先在 Vercel 把正式站退回上一版，再照 Ⓖ 下面的還原語法刪掉 4 支函式。程式還沒退就刪函式，學員頁會顯示讀取失敗 |
| 該移除的成員移除不了，確定是 Ⓘ 誤擋（Ⓘ） | 照 Ⓘ 下面的還原語法刪掉觸發器與函式即可，程式不用退（新程式自己會先查） |

**退第 4 份（請假函式）：**

```sql
drop function if exists public.team_pending_leave_booking_ids(uuid);
drop function if exists public.leave_requests_due_reminder();
drop function if exists public.expire_leave_requests();
drop function if exists public.resolve_leave_request(uuid, text, text);
drop function if exists public.withdraw_leave_request(uuid);
drop function if exists public.submit_leave_request(uuid, text, uuid);
drop function if exists public.check_leave_reschedule_target(uuid, uuid);
```

**退第 3 份（預約函式）：** 三步，照順序。

```sql
-- 第一步：回傳欄位不同，要先刪掉這一支
drop function if exists public.book_with_purchase(uuid, uuid, text, uuid);
```

第二步：重新執行 `20261126100300_bfv2_p1_functions.sql` 整個檔（把 6 支函式還原成第 1 階段的版本）。

```sql
-- 第三步：刪掉第 3 份新增的函式
drop function if exists public.close_slot(uuid, text);
drop function if exists public.auto_cancel_unformed_slots();
drop function if exists public.late_cancel_booking(uuid, text);
drop function if exists public.reschedule_booking_core(uuid, uuid, text, text, boolean, text);
drop function if exists public.void_pending_leave(uuid, text);
drop function if exists public.void_pending_substitution(uuid, uuid, text);  -- 只在代課還沒上線時才刪
drop function if exists public.refund_class_and_disposition(uuid, text, uuid, text, text);  -- 第 4 份要先退
drop function if exists public.refund_class(uuid, text, uuid);
drop function if exists public.platform_setting_int(text);
drop function if exists public.mark_slot_formed(uuid);
drop function if exists public.refresh_slot_status(uuid);
drop function if exists public.slot_formation_info(uuid);
drop function if exists public.slot_active_count(uuid);
```

- 第 3 份最後補上的成班時間**不用退**：舊程式不讀那個欄位。
- 退完第 3 份之後，排程判斷（②）可以留著，舊程式配新判斷沒有問題。
- ①（資料表）通常不用退。真的要退，表裡有資料時不能用那四行，先問。

**⑤ 的還原（依歷程還原第一段；第二段退回的堂數無法還原）：**

```sql
update public.bookings b set status = 'pending'
 where b.status = 'confirmed'
   and exists (select 1 from public.activity_log al
                where al.booking_id = b.id and al.event = 'booking.confirmed'
                  and al.detail ->> 'trigger' = 'p2_conversion');
delete from public.notification_log where channel = 'in_app' and body like '系統改版調整：%';
delete from public.platform_settings where key = 'bfv2_p2_converted_at';
```

---

## 沒有驗證過的（請知悉）

- 還原步驟**沒有實際走過**（SQL 審閱包也寫了這一點）。本機的記憶體版資料庫只驗了「5 份照順序跑、重跑」。
- ③、④ 的驗證查詢是這份文件寫的，沒有在任何資料庫跑過；寫法很單純（只查函式存不存在、歷程筆數），但第一次用請留意。
- 本機的記憶體版資料庫不是真的 Supabase：排程（pg_cron）真的觸發、兩個人同時操作同一個時段，都沒有驗到。
- 「空窗期大約 15～20 分鐘」是估的：SQL 兩份各幾秒，其餘是部署與自動 e2e 的時間。

## 要 terry 決定的

| # | 題目 | 選項（每項一句影響） | 建議 |
|---|---|---|---|
| L1 ★ | 上線選什麼時間 | **已決定（terry 2026-12-02）：平日白天。** 當時的選項：(1) 平日白天學員最少的時段：出事時各分頁都在、可以馬上處理 (2) 晚上：使用的人少，但先前觀察過正式資料庫晚上 8 點左右起會變慢或沒回應 | — |
| L2 | ① ② 什麼時候執行 | (1) 現在就可以，上線當天少兩步、也讓「讀取」類的新畫面可以先在本機看<br>(2) 留到上線當天一起 | **(1)**（你在 12/2 已選提前，這裡只是提醒還沒執行） |
| L3 | 活動報名要不要同一次上線打開 | **已決定（terry 2026-12-02）：同一次打開。** 步驟已加進上面（Ⓐ、Ⓑ、Ⓒ 與環境變數）。出問題時先看是預約那一側還是活動那一側，兩邊的還原互不相干 | — |
| L4 | 預覽一出現「會被自動取消」的時段時怎麼辦 | (1) 照規則讓它被取消（學員會收到通知、堂數退回）<br>(2) 上線前你先聯絡教練處理那幾堂（補人或手動取消），再上線 | 看當天的數量；1～2 堂建議 (2) |
