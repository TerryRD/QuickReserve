# 預約流程改版 v2 第 2 階段 — PR-3 與其他進行中工作的撞檔清單

- 日期：2026-12-02；QR-A 起草（唯讀調查）
- 比對的對象：
  - **活動報名**（QR-B）：規格 `../specs/2026-11-30-event-signup-design.md`；計畫與擋時段影響清單在 PR #53（`origin/docs/event-signup-plan`）；資料庫那一包 `feat/event-signup-db` 還沒推上來，以計畫的檔案歸屬表為準
  - **行事曆週檢視重做**（QR-D）：PR #54（`origin/feat/calendar-week-timegrid`，1 個 commit）
- PR-3 的包編號見 `2026-12-02-bfv2-pr3-split.md`

## 結論

1. **三支預約函式**：PR-3 的草稿**不改** `public_bookable_slots`；會把 `book_with_purchase` 整支換掉、把 `reschedule_booking` 的本體搬進新函式 `reschedule_booking_core`。會不會撞，完全看 QR-B 影響清單的 F1 選哪個做法——
   - 選「做法二」（預約表加一道新增時的檢查，QR-B 的建議）：**不撞**，誰先上線都可以。
   - 選「做法一」（改三支函式）：一定撞，而且要 **PR-3 先**；擋活動的檢查要寫在 PR-3 的新版函式裡（3 處），不能寫在現行版本上（會被 PR-3 整支蓋掉）。
   - **建議 F1 選做法二。** 從 PR-3 這邊看也是同一個結論。
2. **行事曆**：PR-3 的包 4b 可以做到不碰 `week-grid.tsx`。建議 **#54 先合**，包 4b 之後再開工；包 4b 與活動報名的 E2 會改同三個檔，兩包**不要同時做**。
3. 其餘撞檔都是「兩邊各加幾行」的小衝突，後合的那一邊 `git merge origin/dev` 解掉即可，不需要排先後。

## 1. 資料庫函式與資料表

| 物件 | PR-3 會做什麼（草稿） | 活動報名會做什麼 | 撞不撞、誰先誰後 |
|---|---|---|---|
| `public_bookable_slots` | **不改**。包 3a 的請假對話框多一個呼叫的地方（列出可以改去的時段） | F：多一個「被活動擋住就不列出」的條件（兩個做法都要） | 不撞。F 什麼時候做都可以。附帶好處：請假對話框的清單會自動不列被擋的時段 |
| `slot_taken_count` | 不改；新版函式改用它算名額 | 不改 | 不撞 |
| `book_with_purchase` | **整支刪掉重建**，回傳欄位從（預約編號、是否自動確認）改成（預約編號、狀態、是否剛成班） | 做法一：加一段檢查。做法二：不動 | 做法二不撞。做法一：PR-3 先，檢查加在新版 |
| `reschedule_booking` | 只剩身分判斷；搬移預約的邏輯在新函式 `reschedule_booking_core`（學員改期、教練代改期、同意請假改期三條路共用） | 做法一：加一段檢查（要加在 `reschedule_booking_core` 才擋得到請假改期）。做法二：不動 | 同上 |
| 預約表 `bookings` 的新增前檢查（做法二才有） | PR-3 沒有在預約表加任何 trigger。會新增預約的只有 `book_with_purchase` 與 `reschedule_booking_core`；後者是「先取消舊的、再新增新的」同一筆交易，被擋下時整筆退回原狀，舊預約不會被取消 | F：新增 | 不撞。資料轉換（`20261203100400`）、關閉時段、自動取消、學員臨時取消都不新增預約，不受影響 |
| `submit_leave_request`（PR-3 新增） | 學員送請假時可以附一個「想改去的時段」，函式自己檢查那個時段能不能約 | 兩個做法都**擋不到這裡**：這一步只是記下時段，還沒新增預約 | 小缺口：學員如果附到被活動擋住的時段，要到教練按「同意改期」那一刻才被擋下（申請維持審核中，教練看到「這個時間有活動，不能預約」）。畫面上的清單本來就不會列出被擋的時段，所以只有硬送才會發生。**建議誰後上線誰補一行檢查**（在 `submit_leave_request` 的時段檢查裡多呼叫 `slot_blocked_by_event`）；QR-B 的影響清單 §2.2 已經點到這條路<br>**已補（2026-12-03，#90）**：`submit_leave_request` 送出當下就檢查，附被擋的時段回 `SLOT_EVENT_BLOCKED`；`tests/db/event-slot-blocking.test.ts` 與 `bfv2-p2-leave.test.ts` 用真的活動驗過。 |
| 排程 `cleanup-cron-history` | 不動 | 上線時同名重排一次，多呼叫每日整理 | 不撞 |
| 排程的判斷函式 `checkin_reminder_due`、`group_auto_cancel_due` | 第 5 份草稿：兩支換新內容，不重排排程 | 不動 | 不撞 |
| `platform_settings` | 資料轉換寫兩個「只做一次」的記號 | 要看 QR-B 資料庫那一包有沒有新增設定鍵（還沒推上來，查不到） | 鍵名不同就不撞 |
| `src/lib/supabase/types.ts` | 包 1 手寫加入：兩個欄位、`leave_requests`、十幾支函式 | A1 手寫加入四張表與函式 | **一定衝突**（同一個大檔、兩邊都手寫）。後合的那一邊解；上線後用產生檔比對一次（PR-3 任務 35 Step 3 本來就要做） |

### F1 選了之後，各自要做的事

| | 做法二（建議） | 做法一 |
|---|---|---|
| PR-3 的草稿要不要改 | 不用 | 要：`book_with_purchase`（新版）、`reschedule_booking_core`、`submit_leave_request` 各加一段，而且那支判斷函式要先存在（活動的資料表先執行） |
| 上線順序 | 任意 | 活動的資料表 → PR-3 的函式（含檢查）；或 PR-3 先上、活動上線時再改這三支（terry 要再審一次這三支） |
| 上線後要補跑的 | QR-B 影響清單 §6 的測試 1、8，對 PR-3 的新版函式再跑一次（理論上不用改任何東西，用測試證明） | 同左，另加 PR-3 自己的整合測試全套 |

## 2. 行事曆（QR-D 的 #54、活動報名的 E2、PR-3 的包 4b）

`src/app/(tenant)/calendar/` 底下：

| 檔 | #54（QR-D） | PR-3 包 4b（任務 23 後半、28） | 活動報名 E2 |
|---|---|---|---|
| `week-grid.tsx` | **重寫** | **不碰**（見下） | 加活動方塊、被擋時段的標示 |
| `week-more-dialog.tsx`（#54 新增） | 新增 | 不碰 | 「+N」清單加活動列；合併狀態小標 |
| `month-view.tsx`、`list-view.tsx` | 不碰 | **不碰** | 加活動 |
| `page.tsx` | 不碰 | 改：每個時段帶出學員名單、人數改算「已佔名額」、帶出成班時間與開班人數 | 改：查活動 |
| `calendar-panel.tsx` | 不碰 | 改：多傳名單等資料 | 改：多傳活動 |
| `slot-popover.tsx` | 不碰 | 改：學員名單、代改期、成班資訊、關閉時段 | 不改這個檔（活動對話框是新檔，「樣式照 `slot-popover.tsx`」）；被擋時段的標示可能會加在這裡 |
| `actions.ts` | 不碰 | 改：新增關閉時段、修刪除時段的錯誤訊息 | 計畫沒列 |
| `src/lib/calendar-week-layout.ts`（#54 新增） | 新增 | 不碰 | 用它排活動 |
| `tests/e2e/coach.spec.ts` | 改了 9 行 | 時段視窗改成名單後，這個檔裡點時段的案例可能要跟著改（包 6） | — |

**PR-3 為什麼可以不碰三個檢視：** 三個檢視（週、月、列表）只讀每個時段的 `bookingCount` 與 `maxCapacity`。PR-3 要把人數改成「已佔名額」，只要在 `page.tsx` 計算的地方改、欄位名稱不變，三個檢視就不用動。名單、成班資訊、關閉時段全部在時段視窗裡。

**建議的先後：**

1. **#54 先合進 dev**（已經是 Draft PR，跟另外兩邊都沒有相依）。
2. **PR-3 包 4b** 與 **E2** 都改 `page.tsx`、`calendar-panel.tsx`，可能都改 `slot-popover.tsx`——**同一時間只讓一包動行事曆資料夾**。E2 要等活動的 A 與 #54，還要等 F 定案才做得完；包 4b 只等 #54 與包 1。照相依看是**包 4b 先、E2 後**。
3. 如果 D1 選了整合分支（包 4b 不直接進 dev），E2 先進 dev 也沒關係：包 4b 合併前 `git merge origin/dev`，衝突由包 4b 那一邊解。這種情況請司令提醒做 E2 的分頁：`page.tsx` 裡每個時段的資料結構包 4b 會加欄位（名單、成班時間、開班人數），E2 加自己的欄位就好，不要順手改既有的。

## 3. 預約流程的畫面與共用檔

| 檔 | PR-3 | 活動報名 | 怎麼處理 |
|---|---|---|---|
| `src/app/book/[slotId]/page.tsx` | 包 3b（任務 21）：說明文字、堂數選單的到期提示、改期模式的檢查 | F：被活動擋住時不顯示表單 | 兩邊改的段落不同，會有小衝突。計畫把 `src/app/book/**` 歸給 F「其他包不可碰」——那是活動報名內部的規則，PR-3 的包 3b 也必須改這個資料夾，**請司令讓兩邊知道對方也在改**。後合的解衝突 |
| `src/app/book/[slotId]/actions.ts`、`book-form.tsx` | 包 3b（任務 18、21） | F 的影響清單沒有列要改 | 應該不撞 |
| `src/lib/booking-rpc-errors.ts`、`tests/unit/booking-rpc-errors.test.ts` | 包 1：加十幾個代碼的訊息 | F：加 1 個（`SLOT_EVENT_BLOCKED`）；A2 另有自己的錯誤對照檔 | 各加各的，衝突很小。包 1 會很早合，F 之後 merge 即可 |
| `src/lib/public-slots.ts`、`src/app/api/public/**` | 不碰 | F | 不撞 |
| `src/lib/notification-events.ts` | 包 6：把「請假申請」從「還沒上線」的名單拿掉 | A2：加活動的通知事件 | 各改各的幾行 |
| `src/lib/notify-booking.ts` | 包 1（加簽章）、包 2（改文案） | A2 的發送函式計畫放在 `src/lib/events/`，不改這個檔 | 不撞 |
| `src/app/(tenant)/sidebar-nav.tsx`、`src/middleware.ts` | 不碰 | B | 不撞 |
| `src/app/(tenant)/dashboard/dashboard-content.tsx` | 包 4b（待處理的請假申請、今日人數） | 計畫沒列 | 不撞 |
| `src/app/[tenantSlug]/page.tsx` | 包 3b（任務 21 Step 1b：一句說明文字） | C：公開頁加活動區塊 | 改的段落不同，小衝突，後合的解 |
| `README.md`（路由表）、`tests/tutorials/routes.ts`、`routes.coverage.mjs` | 包 6：加 `/bookings/[bookingId]/reschedule` | 各包各加自己的路由 | 各加各的列 |
| `docs/superpowers/plans/sql-drafts/README.md` | 這次備料加了一段（第 5 份草稿、本機檢查結果）；包 0 定稿時再改 | A1：刪掉活動那一段 | 段落不同，後合的解 |
| `supabase/migrations/` | 包 0 搬入 5 個新檔 | A1 兩個新檔（`20261202100000`、`…100100`） | 檔名不同不撞。**檔名的時間只是排序用**，實際執行順序以各自的上線說明為準 |

## 4. 兩邊都上線時，SQL 的執行先後

活動報名的資料表那一份（A 檔）與 PR-3 的資料表那一份都標「可提前執行」，兩份互不相依，誰先都可以。
要注意的只有一件：**F 的 SQL（預約表的新增前檢查、`public_bookable_slots` 加條件）要在活動的資料表之後**；它跟 PR-3 的函式那兩份沒有先後關係（做法二）。

## 5. 建議司令轉達的事

| 給誰 | 內容 |
|---|---|
| QR-B | ① 從 PR-3 這邊看，F1 也建議做法二。② `submit_leave_request` 那個小缺口（上面第 1 節），請寫進 F 的範圍或影響清單。③ `src/app/book/[slotId]/page.tsx`、`src/lib/booking-rpc-errors.ts`、`src/app/[tenantSlug]/page.tsx`、`types.ts` PR-3 也會改 |
| QR-D | ① #54 建議先合。② PR-3 的包 4b 會在 #54 之上改 `page.tsx`、`calendar-panel.tsx`、`slot-popover.tsx`、`actions.ts`，不碰週檢視；`bookingCount` 這個欄位名稱請保留 |
| 做 E2 的分頁（待派） | 與 PR-3 包 4b 錯開；`page.tsx` 每個時段的資料只加自己的欄位 |
