# 預約流程 v2 第 2 階段 PR-3 包 6（e2e 與收尾）— 備料

- 日期：2026-12-02；分支 `feat/bfv2-p2-e2e-prep`（從整合分支開）
- 範圍：只做不依賴包 3a／3b／4a／4b 畫面的部分。沒有連任何資料庫、沒有跑 e2e、沒有改任何既有檔。
- 這一輪新增的檔：
  - `tests/e2e/booking-flow-v2-p2.spec.ts`（9 個案例的骨架，全部 `test.fixme`）
  - `tests/e2e/bfv2-p2-fixture.ts`（測試資料的型別與函式簽章，函式一呼叫就丟「尚未實作」，不連資料庫）
  - 本文件
- 依據：計畫 `2026-11-26-booking-flow-v2-p2-cancel-reschedule-formation.md`（任務 34、35、H1～H17）、拆包 `2026-12-02-bfv2-pr3-split.md`（包 6）、`supabase/migrations/20261203100000`～`100400`。

## 2026-12-02 司令的決定（以這一節為準；第 7 節是當時的選項）

技術題由司令決定，都照建議：

| 題 | 決定 |
|---|---|
| D-1 | `tests/e2e/bfv2-fixture.ts` 加進包 6 可碰清單，在包 6 一起改 |
| D-2 | fixture 直接把那幾筆預約改成待確認，保留「確認／拒絕」的 e2e |
| D-3 | 找不到時段時標「略過」；`flows.spec.ts` 三處同樣處理；真正的點時段放 P2 案例 7、8 |
| D-4 | 每個角色登入一次、重複使用登入狀態 |
| D-5 | `coach.spec.ts`、`customer.spec.ts`、`flows.spec.ts`、`group-slot-visibility.spec.ts` 加進包 6 可碰清單；各包合併後比對修正，**改之前先通知 QR-A、QR-D** |
| D-6 | 教學影片等第 2 階段上線後一次重錄；`seed-test-data.mjs` 上線後改成已確認（放進包 6），但保留一筆待確認供示範「確認」 |
| D-7 | `docs/role-testing-scenarios.md`、`docs/e2e-manual-checklist.md` 加進包 6 一起改；`docs/usage-guide.pdf` 由司令問 terry |
| D-8 | `tests/tutorials/routes.ts` 補齊 8 條路由 |
| D-9 | `tests/unit/notification-events.test.ts` 加進包 6 可碰清單 |

- `scripts/e2e-verify.mjs` 的第 7 步早就失效（QR-B 做包 5 時發現，細節在 `D:\terry\VSProject\dispatch\audits\2026-12-02-QR-PR3-包5-資料庫測試-結果與疑點.md`）：司令指定放進包 6 處理。
- 測試資料清單（第 3 節）：包 6 要實際跑之前，司令再上看板請 terry 同意；在那之前不建。
- 包 6 的實作等包 3a、3b、4b 合進整合分支之後才開工。
- 上線檢查表的 L1（上線時間）、L3（活動報名是否同一次打開）已上看板等 terry；L2 terry 已選提前、尚未執行；L4 上線當天看預覽的數量再決定。

## 1. 結論

1. 9 個 e2e 案例的骨架已寫好，**現在一個都不能真的寫完**：每一案都至少要等 3a／3b／4a／4b 其中一包的畫面（第 2 節）。骨架用 `test.fixme`，就算拿掉也一定失敗，不會默默通過；而且不碰資料庫。
2. 測試資料可以**完全不改時間、不改平台設定**做出來：「已過取消期限」改預約上存的期限、「到期日早於上課」改購買的到期日；所有時段都排在 7 天以後，排程（自動取消、簽到提醒、請假逾時）掃不到。清理沿用現有的「刪 `bfv2e2e-` 租戶與帳號」，外鍵會連帶刪掉請假申請（第 3 節）。
3. **最大的發現**：SQL 一執行，第 1 階段的共用測試資料 `bfv2-fixture.ts` 會在建立資料時就失敗（預約已直接成立，再去「確認」會被擋），連帶 **4 支 e2e 檔全部紅**；但這個檔不在包 6 可碰清單（第 7 節 D-1）。正式站自動跑的白名單裡也有 3 支檢查「待確認」等舊文字，要等 3b／4b 合併後逐一比對（第 6 節）。
4. `coach.spec.ts`「點時段」那支在週檢視沒有時段時直接 `return` 算通過；示範帳號王教練的時段只有 seed 當天起 3 週＋重複規則 12 次，**哪幾週有時段要查正式庫才知道**。建議改成找不到時標「略過」，真正的點時段交給 P2 e2e 的案例 7、8（第 4 節，有可直接套用的 diff）。
5. 教學「截圖」其實不存在：教學腳本產出的是**影片**（`tutorials/*.mp4`，不進版控、沒有文件引用畫面）。要重錄的是教練、助教兩支影片的行事曆段落；教練腳本找時段的寫法要換成 `data-testid`（第 5 節）。

## 2. e2e 案例 × 依賴的包 × H 項目 × 現在能不能寫

案例內容照計畫任務 34。「現在能寫」指不靠新畫面就能寫完的部分（骨架裡已經寫成程式的步驟）。

| # | 案例 | 依賴的包 | 對應 H | 現在能寫的 | 卡在哪 |
|---|---|---|---|---|---|
| 1 | 兩位學員先後預約同一個團班：第二位在公開頁看得到、人數正確；預約後雙方看到已成班 | 3b | H1、H3（學員端） | 登入、開公開頁（帶 service、date） | 公開頁人數文字、確認頁按鈕名稱、卡片「已成班」寫法 |
| 2 | 學員預約一對一 → 直接顯示已確認 | 3b | H2（學員端）、H5 | 登入、開確認頁 | 確認頁說明文字與按鈕（H5）、卡片狀態標記 |
| 3 | 過取消期限：只有「請假申請」；附時段送出 → 教練清單有標記 → 同意改期 → 學員看到新預約 | 3a、3b、4a | H6、H11 | 登入、開我的預約 | 請假對話框、卡片按鈕、清單標記、明細頁處理按鈕 |
| 4 | 請假申請：送出 → 撤回 → 再送 → 教練不同意 → 學員看到結果、不能再送 | 3a、3b、4a | H11 | 登入、開我的預約 | 申請區塊的撤回、不同意的說明欄 |
| 5 | Owner 登記學員臨時取消 → 學員端顯示不退回；公開頁該時段仍不開放 | 4a、3b | H9（Owner） | 登入、開預約管理（標題「預約管理」是現有畫面） | 臨時取消按鈕與對話框 |
| 6 | 助教：看不到「學員臨時取消」；別人時段的預約沒有任何按鈕 | 4a | H9（助教）、H15 | 登入、開預約管理 | 第 2 階段後卡片上的按鈕組合（規則已在 `tenantBookingActions`，畫面還沒接） |
| 7 | 教練從行事曆時段視窗挑一位學員代改期 | 4b、4a | H10（入口 C） | 登入、`/calendar?view=week&week=`、用 `data-slot-id` 點時段方塊 | 時段視窗的學員名單、代改期畫面 |
| 8 | 關閉有 2 筆預約的時段 → 兩位學員都顯示教練取消、已退回 | 4b、3b | H12 | 登入、開週檢視、點時段方塊 | 「關閉時段」按鈕與原因欄位 |
| 9 | 堂數到期日早於上課時間 → 確認頁不能送出 | 3b | H13 | 登入、開確認頁 | 到期提示文字與按鈕狀態（示意圖 M5） |

不在 e2e 的 H 項目（維持人工實測或整合測試）：H4、H16（要等排程，時間不穩）、H14（要造過期購買再退回）、H17（手機寬度對示意圖）、H2／H3 的「教練收到通知」那一半（可選擇在案例 1、2 加看站內通知，預設不做）。

`booking-flow-v2-p2.spec.ts` 的寫法：

- 結構照 `booking-flow-v2-p1.spec.ts`：`beforeAll` 建資料（180 秒）、`afterAll` 清資料（120 秒），每個案例只依賴 `beforeAll` 準備好的狀態、彼此不相依。
- 多一步：`afterAll` 清完後斷言殘留是 0（第 1 階段的 `countBfv2E2eLeftovers` 寫了但**全庫沒有任何地方呼叫**，見 `tests/e2e/bfv2-fixture.ts:115`）。
- 專案裡沒有 `test.fixme` 的先例（全庫只有 `platform.spec.ts:16` 與 `platform.tutorial.spec.ts:10` 用 `test.skip` 在缺環境變數時略過），所以骨架用 Playwright 內建的 `test.fixme`：報表顯示「略過」，不算通過。
- 沒有實際跑過 Playwright 確認「全部 fixme 時 `beforeAll` 不會執行」（本輪禁止跑 e2e）。就算會執行，`setupBfv2P2E2e()` 第一行就丟錯，不會連資料庫。

## 3. 測試資料清單（要 terry 同意）

**一句話：** 會在正式庫建 1 個 `bfv2e2e-p2-` 開頭的測試教練團隊、4 個 `@example.com` 測試帳號，以及它們底下約 9 個服務、12 個時段、13 筆預約、3 筆請假申請；真實教練與學員看不到也收不到任何東西（只有平台管理員後台的總數會暫時多 1 個團隊）；跑完刪團隊與帳號，資料庫外鍵會連帶刪光，並查一次殘留是 0。

### 3.1 共用資料（fixture 用最高權限金鑰直接寫表）

| 資料 | 內容 | 怎麼產生 |
|---|---|---|
| 教練團隊 | slug `bfv2e2e-p2-{時間戳}`，狀態 active | 直接寫 `tenants` |
| 帳號 4 個 | Owner、助教、學員 A、學員 B；email `bfv2e2e-p2-{角色}-{時間戳}@example.com`，密碼同 demo 帳號（畫面可登入） | `auth.admin.createUser`（`email_confirm: true`，不寄信）＋`tenant_members`／`customers` |
| 服務 9 個 | 每個案例一個，名稱見 `P2_SVC`（畫面用服務名稱找卡片，同第 1 階段） | 直接寫 `services` |
| 購買約 11 筆 | 已核准、5 堂；案例 9 那筆有到期日 | 直接寫 `customer_purchases` |
| 時段 12 個 | 全部在 7～18 天後，同一位教練的時段互相錯開 2 小時（避開時段不可重疊的限制） | 直接寫 `availability_slots` |
| 預約 9 筆（fixture 建的） | 以學員身分呼叫 `book_with_purchase` | 走資料庫函式（名額、成班、歷程、明細才一致）；學員用 `generateLink`＋`verifyOtp` 取得登入身分，不走密碼登入 |

### 3.2 逐案例

| # | fixture 建的 | 畫面操作產生的 | 時間條件怎麼做 |
|---|---|---|---|
| 1 | 團班服務（名額 4、開班 2、期限 24 小時）、8 天後 1 個時段、A／B 各 1 筆購買、A 的預約（1/4） | B 的預約（成班） | 不需要 |
| 2 | 一對一服務、7 天後 1 個時段、A 的購買 | A 的預約 | 不需要 |
| 3 | 一對一服務、9 天後原時段＋A 的預約、10 天後空時段（改期目標）、A 的購買 | 請假申請（附時段）、教練同意改期 → 新預約 | 把這筆預約的 `bookings.cancel_deadline_at` 改成「現在 − 1 小時」 |
| 4 | 一對一服務、11 天後時段＋A 的預約、A 的購買 | 請假申請 2 筆（撤回 1、不同意 1） | 同上 |
| 5 | 一對一服務、12 天後時段＋A 的預約、A 的購買 | Owner 登記臨時取消 | 同上（落在「期限之後、開課之前」） |
| 6 | 一對一服務、Owner 時段（13 天後）與助教時段（14 天後）各 1 筆 A 的預約、A 的購買 | 無（只看畫面） | 兩筆都同上 |
| 7 | 一對一服務、15 天後原時段＋A 的預約、16 天後空時段、A 的購買 | 教練代改期 → 新預約 | 不需要（還在期限內） |
| 8 | 團班服務（名額 4、開班 2）、17 天後時段、A／B 各 1 筆購買與預約（2/4，已成班） | 教練關閉時段 | 不需要 |
| 9 | 一對一服務、18 天後時段、A 的購買（到期日＝上課時間 − 1 天） | 無（確認頁擋下） | 直接寫 `customer_purchases.expires_at` |

### 3.3 「改時間」為什麼可以不動系統時鐘、也不動平台設定

| 情況 | 做法 | 依據 | 風險 |
|---|---|---|---|
| 已過取消期限 | 改預約上存的 `cancel_deadline_at`（同整合測試的 `setBookingDeadline`，`tests/integration/helpers/bfv2-fixture.ts:341`） | 資料庫判斷先看預約上存的期限：`submit_leave_request`（`20261203100300` 第 88～92 行）、`late_cancel_booking`（`20261203100200` 第 758～763 行）；畫面也先看它：`src/lib/cancel-deadline.ts` 第 68～71 行、`booking-display.ts` 的 `tenantBookingActions` | 這幾筆的期限和服務設定對不上（只存在測試資料）。都用一對一，不會被「未成班自動取消」挑到（那支只看開班人數 ≥ 2，`20261203100200` 第 1281 行） |
| 到期日早於上課時間 | 購買的 `expires_at` 寫成上課時間 − 1 天 | `book_with_purchase` 擋 `expires_at < 上課時間`（`20261203100200` 第 448～449 行） | 無 |
| 開課前 N 分鐘的提醒、開課時請假自動不同意（H16）、未成班自動取消（H4） | **不在 e2e 做**，留給人工實測與整合測試（包 5 用 `moveSlot`） | 要把時段搬到幾小時內，排程每 1～5 分鐘才掃一次，等待時間不固定 | — |
| 改平台設定（提醒提前量、補堂寬限） | **不做** | `platform_settings` 是全平台共用，改了會影響真實使用者 | — |

### 3.4 會不會被真實教練與學員看到或收到

| 管道 | 結論 | 依據 |
|---|---|---|
| 公開頁 | 只有知道 slug 網址才進得去；沒有任何公開清單列出教練團隊 | 全庫讀 `tenants` 清單的只有平台管理員頁（`src/app/(platform)/platform/**`）；學員端只透過自己的預約讀團隊 |
| 平台管理員後台 | 會看到：團隊數、預約數暫時 +1／+13，`/platform/tenants`、`/platform/bookings` 列得到 | 同上 |
| 推播與站內通知 | 只發給這個測試團隊的成員與這兩位測試學員；測試帳號沒有推播訂閱，所以只留站內紀錄，刪帳號時連帶刪除 | 通知對象都從預約的學員、時段的教練、團隊成員取（`src/lib/notify-booking.ts`、`notify-leave.ts`；全庫引用 `platform_admins` 的只有 `get-session.ts` 與型別檔）；`notification_log.user_id … on delete cascade`（`20260521120720_notifications_schema.sql` 第 32 行）。專案沒有 email／LINE 發送 |
| fixture 建的資料 | 不發任何通知：通知是畫面的 Server Action 發的，fixture 直接呼叫資料庫函式 | — |
| 未成班自動取消（每 5 分鐘、掃全庫） | 掃不到：只挑「開課時間 − 取消期限 ≤ 現在」而且未成班的團班（`20261203100200` 第 1279～1283 行）；兩個團班時段在 8、17 天後、期限 24 小時。案例 8 已成班，本來就不會被挑 | 若中途失敗又沒清掉，案例 1 的時段（未成班）會在約 7 天後被自動取消，通知只發給測試帳號；下一次執行開頭會先清掉 |
| 簽到提醒、請假逾時與第二次提醒（每分鐘、掃全庫） | 掃不到：只看 3 小時 5 分內開課的預約、提醒提前量內的審核中申請（`20261203100100` 第 55～85 行）；所有時段都在 7 天以後 | — |
| 每週摘要（週日 20:00） | 剛好跨到時，測試 Owner 會收到一則；無害 | `vercel.json` |

### 3.5 怎麼清、怎麼確認清乾淨

- 清：直接呼叫既有的 `cleanupBfv2E2e()`（`tests/e2e/bfv2-fixture.ts:87`）：先刪所有 `bfv2e2e-` 開頭的團隊，再刪 `bfv2e2e-` 開頭的帳號。前綴 `bfv2e2e-p2-` 仍以 `bfv2e2e-` 開頭，涵蓋得到；也會順手清掉第 1 階段 e2e 中斷留下的資料。
- 刪團隊會連帶刪掉的（外鍵依據）：
  - `leave_requests`：`tenant_id`、`booking_id`、`customer_id` 都是 `on delete cascade`（`20261203100000` 第 50～52 行）；`requested_slot_id` 是 `on delete set null`（第 55 行）。
  - 預約、時段、服務、購買、歷程、堂數明細：都掛在團隊或預約或購買上 `on delete cascade`（`20260521115614_bookings_schema.sql` 第 3 行、`20260521113951_slots_schema.sql` 第 5 行、`20260521113451_services_schema.sql` 第 4 行、`20260525200002_customer_purchases_schema.sql` 第 4 行、`20261126100000_bfv2_p1_new_tables.sql` 第 44、80 行）。
  - 沒有寫 `on delete` 的三個欄位：`customer_purchases.source_booking_id`（補堂來源，`20261203100000` 第 38 行）、`bookings.rescheduled_from_booking_id`（改期來源，`20261126100100` 第 13 行）、`leave_requests.handled_by`（處理人，第 59 行）。前兩個指向的預約和它自己在同一次刪團隊時一起被刪，Postgres 的預設（NO ACTION）在整個刪除結束時才檢查，所以不會擋；第三個指向帳號，而清理是先刪團隊（申請已不在）才刪帳號。**這是依 Postgres 規則推論，沒有在這個資料庫實測**；第 1 階段整合測試有改期後刪團隊的情況，至今沒有回報清理失敗，可當旁證。
- 確認：`countBfv2E2eLeftovers()` 只數團隊與帳號。依上面的外鍵，團隊 0 筆就代表請假申請也是 0，**理論上夠用**；`bfv2-p2-fixture.ts` 的 `countBfv2P2E2eLeftovers()` 多數一項「學員是 `bfv2e2e-` 帳號的請假申請」當保險，`afterAll` 斷言三項都是 0。

### 3.6 數量與時間（估計，未實測）

| 項目 | 估計 |
|---|---|
| 建立的資料 | 團隊 1、帳號 4、服務 9、購買 11、時段 12、預約 13（fixture 9＋畫面 4）、請假申請 3、歷程約 30、堂數明細約 20、站內通知約 15～25 |
| 畫面登入（密碼登入，吃頻率上限） | 每個案例各自登入（同第 1 階段寫法）約 **17 次**：案例 1 兩次、2 一次、3 三次、4 三次、5 兩次、6 一次、7 兩次、8 兩次、9 一次。另外 fixture 用一次性登入連結 2 次（學員 A、B）。上限是幾次：**找不到依據**（repo 沒寫數字；計畫 R7 只寫「全套一定超過單一 5 分鐘視窗的上限」） |
| 改成每個角色只登入一次、存登入狀態重用 | 4 次（第 7 節 D-4） |
| 執行時間 | 建資料約 30～60 秒（第 1 階段上限設 180 秒）；9 個案例各 15～40 秒；全部約 4～7 分鐘 |

## 4. `coach.spec.ts` 點時段的漏洞與修法

### 4.1 現況

`tests/e2e/coach.spec.ts` 第 39～58 行（#54 把找時段的寫法改成 `data-testid`，但「找不到就結束」沒動）：

```ts
  test('calendar slot popover opens with details (drift-safe)', async ({ page }) => {
    await page.goto('/calendar?view=week')
    ...
    const slotButtons = page.getByTestId('week-slot')
    const count = await slotButtons.count()
    if (count === 0) {
      test.info().annotations.push({
        type: 'skip-reason',
        description: 'no slots in coach calendar for current week',
      })
      return
    }
```

- 條件：王教練（`demo-coach-wang@example.com`）**這一週**的週檢視沒有任何時段方塊時，測試直接 `return`，Playwright 記成**通過**（只多一個註記，報表不會顯示略過）。
- 另一個小問題：`count()` 不會等畫面出現，畫面還沒畫完就數到 0 也會走到這條路。
- 這支檔**在正式站自動跑的白名單裡**（`.github/workflows/e2e.yml` 的 `tests/e2e/coach.spec.ts`），所以不能寫資料。
- 示範帳號哪幾週有時段：**找不到依據**（要查正式庫，本輪不准連）。能確定的只有 seed 的寫法：王教練的時段只建「seed 當週＋之後 2 週」的一三五 19:00～21:00（`scripts/seed-test-data.mjs` 第 393～411 行），重複規則是「從 seed 當天起共 12 次」（第 352～368 行），每天的排程補 90 天內的時段（`src/app/api/cron/materialize-recurring/route.ts`、`vercel.json`）——所以 seed 約 4 週後王教練就不會再有新時段，這支測試從那之後每次都「通過」但沒測到。陳教練的規則是「無限期」（第 373～390 行），只要每天的排程有跑就一直有時段，但 `helpers.ts` 的 `ACCOUNTS` 沒有陳教練。

### 4.2 同類寫法（找不到東西就結束、讓測試默默通過）

| 檔案：行 | 寫法 | 白名單？ | 判斷 |
|---|---|---|---|
| `tests/e2e/coach.spec.ts:44-51` | 沒時段 → `return` | 是 | **漏洞**（本節） |
| `tests/e2e/flows.spec.ts:56-62` | 公開頁沒有時段按鈕 → `return` | 是 | **同類**：測試名就寫「沒時段就算 no-op」，找不到時什麼都沒驗 |
| `tests/e2e/flows.spec.ts:73-77` | 同上（確認頁那支） | 是 | **同類** |
| `tests/e2e/flows.spec.ts:103-108` | 沒有改期連結 → 只驗「本週」字樣後 `return` | 是 | **同類（較輕）**：有驗到頁面，但改期流程沒測到 |
| `tests/e2e/platform.spec.ts:16、19` | 沒設 `E2E_PLATFORM_ADMIN_EMAIL` → `test.skip` | 是 | 不算默默通過（報表顯示略過），但 `e2e.yml` 沒設這個變數，**正式站一直沒跑這支** |
| `tests/e2e/event-signup-coach.spec.ts:72` | 撞期提醒有出現才按 | 否 | 正常（提醒本來就不一定出現） |
| `tests/e2e/in-app-notifications.spec.ts:226` | 沒有數字當 0 | 否 | 正常 |
| `tests/e2e/platform-access.spec.ts:99` | 轉址時驗完目的地後 `return` | 是 | 正常（有斷言） |
| `tests/e2e/helpers.ts:43` | 登出請求失敗不管，改清 cookie | — | 正常 |
| `tests/tutorials/coach.tutorial.spec.ts:51、88`、`customer.tutorial.spec.ts:59、77、82、101`、`platform.tutorial.spec.ts:35` | 找得到才示範 | 否（錄影用） | 錄影腳本，可接受；但 `coach.tutorial.spec.ts:92-94` 的 `expect(...).catch(() => {})` 讓「已確認」沒出現也照走 |

### 4.3 修法選項

| # | 做法 | 影響 |
|---|---|---|
| (1) | 改用陳教練（重複規則無限期），固定導到「下一週」`/calendar?view=week&week=<下週一>` | 只讀、可留在白名單；要在 `helpers.ts`（共用檔）的 `ACCOUNTS` 加陳教練；仍依賴每天的排程有跑、示範資料沒被改，不是 100% 穩 |
| (2) | 找不到就讓測試失敗 | 最誠實；但王教練規則只有 12 次，示範資料一過期，**每次上線後的自動 e2e 都會紅**，要另外有人定期重跑 seed |
| (3) | 測試自己建一個時段再點 | 會寫正式庫，**必須移出白名單**；這件事 P2 e2e 案例 7、8 已經會做（在測試團隊點 `data-slot-id` 指定的方塊） |
| **(4) 建議** | 先等週檢視畫出來再數；數到 0 時改用 `test.skip(…)` 標成「略過」；「點開時段視窗」的真正驗證交給 P2 e2e 案例 7、8 | 只讀、留在白名單；報表看得出這次沒測到；不碰共用檔 |

`flows.spec.ts` 的三處建議同樣改成 `test.skip`（也不在包 6 可碰清單，一併請 terry 決定）。

### 4.4 建議修法（4）的 diff（這一輪沒有套用）

```diff
--- a/tests/e2e/coach.spec.ts
+++ b/tests/e2e/coach.spec.ts
@@ -38,16 +38,15 @@ test.describe('coach owner (王教練)', () => {
 
   test('calendar slot popover opens with details (drift-safe)', async ({ page }) => {
     await page.goto('/calendar?view=week')
+    // 先等週檢視畫出來（每天一欄，一定存在），再數時段方塊；count() 不會自己等
+    await expect(page.getByTestId('week-day').first()).toBeVisible()
     // Each slot in the week grid is a <button data-testid="week-slot"> placed by its time.
     // A slot crossing midnight renders twice (one per day); either opens the same dialog.
     const slotButtons = page.getByTestId('week-slot')
-    const count = await slotButtons.count()
-    if (count === 0) {
-      test.info().annotations.push({
-        type: 'skip-reason',
-        description: 'no slots in coach calendar for current week',
-      })
-      return
-    }
+    // 示範帳號這週沒有時段時標成「略過」，不算通過；
+    // 點時段跳出視窗的完整驗證在 booking-flow-v2-p2.spec.ts 案例 7、8（自己建時段）
+    test.skip(
+      (await slotButtons.count()) === 0,
+      '示範帳號這一週沒有時段，沒有測到點時段（seed 資料可能過期）',
+    )
     await slotButtons.first().click()
```

## 5. 教學腳本的行事曆畫面重錄規劃

### 5.1 實際狀況（與派工訊息的落差）

- 「教學截圖要重拍」出自活動報名規格 `docs/superpowers/specs/2026-11-30-event-signup-design.md` 第 656 行。
- 但教學腳本**沒有任何截圖**：`playwright.tutorial.config.ts` 是 `video: 'on'`、`screenshot: 'off'`；`scripts/record-tutorials.mjs` 把錄影轉成 4 支 `.mp4` 放在 `tutorials/`，這個資料夾在 `.gitignore`（第 84 行）不進版控。repo 裡沒有任何文件引用教學畫面（全庫 `.md` 搜圖片與影片副檔名，只有無關的舊規格）；唯一提到成品的是 `docs/tutorials-recording.md`（列出 4 支影片檔名）。
- 所以「3 張截圖」**找不到依據**；實際要重錄的是兩支影片裡的行事曆段落：

| 影片（`tutorials/`，不進版控） | 腳本 | 行事曆段落 | 腳本要不要改 |
|---|---|---|---|
| `01-教練-完整操作.mp4` | `tests/tutorials/coach.tutorial.spec.ts` 第 38～56 行 | 週 → 月 → 列表 → 回週檢視點一個時段看視窗 | **要改**（見 5.2） |
| `02-助教-完整操作.mp4` | `tests/tutorials/staff.tutorial.spec.ts` 第 32 行 | 只開 `/calendar`（預設週檢視）停一下 | 不用改，重錄即可 |

### 5.2 教練腳本的選擇器（對照 #54 的 `week-grid.tsx`）

- 現在寫的是 `.locator('.grid button').filter({ hasText: /\d{2}:\d{2}/ }).first()`（第 47～50 行）。#54 之後週檢視外層仍是 `.grid`（`week-grid.tsx` 第 147 行），時段方塊（`data-testid="week-slot"`，第 260 行）也還有 `HH:mm–HH:mm` 文字，所以**還找得到**；但同一個範圍內「不可預約的事件」方塊（`data-testid="week-event"`，第 303 行）也有時間文字，而且「跨天」那一列排在最前面——那一週有跨天事件時 `.first()` 會點到事件，事件的視窗沒有「時間」那一列，第 54 行的斷言會失敗。
- 建議改成（#54 已讓 `coach.spec.ts` 這樣找）：

```diff
--- a/tests/tutorials/coach.tutorial.spec.ts
+++ b/tests/tutorials/coach.tutorial.spec.ts
@@ -44,10 +44,8 @@ test('教練完整操作教學', async ({ page }) => {
   await go(page, '/calendar?view=list')
   await pace(page)
   await go(page, '/calendar?view=week')
-  const slot = page
-    .locator('.grid button')
-    .filter({ hasText: /\d{2}:\d{2}/ })
-    .first()
+  // 時段方塊（週檢視重做後用 data-testid 找，避免點到不可預約事件的方塊）
+  const slot = page.getByTestId('week-slot').first()
   if (await slot.count()) {
     await narrate(page, '步驟 3-1：時段詳情', '點擊時段查看負責成員與狀態')
     await slot.click()
```

### 5.3 重錄的指令與前提

| 項目 | 內容 |
|---|---|
| 指令 | 終端 A：`npm run dev`；終端 B：`npm run tutorial:record -- coach`，再 `npm run tutorial:record -- staff`（`docs/tutorials-recording.md`） |
| 需要 | ffmpeg、Playwright 瀏覽器（`npm run test:e2e:install`）、本機站台 |
| **會寫正式庫** | 錄影前會自動跑 `node scripts/seed-test-data.mjs`：刪掉並重建所有 `demo-` 示範團隊與帳號（`record-tutorials.mjs` 第 52～53 行）；教練那支還會真的確認一筆預約、送出一筆助教邀請（腳本第 84～121 行）。只動 `demo-` 資料，但**示範帳號的資料會被重置**，有人正在用示範帳號實測時會受影響 |
| 時機 | 第 2 階段上線後，預約管理、行事曆時段視窗、儀表板都會再變（包 4a、4b），而且 seed 寫的「待確認」預約在新流程下已不會自然出現——建議上線後一次重錄，不要現在錄完上線又錄一次（第 7 節 D-6） |
| 要 e2e 席位 | 要（會用示範帳號密碼登入多次，與 e2e 共用頻率上限） |

## 6. 包 6 剩下的工作清單（等 3a／3b／4a／4b 合併後）

### 6.1 實作 9 個案例

- 把 `bfv2-p2-fixture.ts` 的每個函式照第 3 節實作；`booking-flow-v2-p2.spec.ts` 每案把 `waitsFor()` 換成照實際畫面寫的步驟，拿掉 `test.fixme`。
- 跑之前：SQL 已執行並部署、向司令登記席位、terry 同意。

### 6.2 SQL 執行後會壞的既有 e2e（現在先列）

**A. 第 1 階段共用測試資料：建立時就失敗，4 支檔全紅**

| 位置 | 為什麼會壞 |
|---|---|
| `tests/e2e/bfv2-fixture.ts:257-258` | 檢查 `row.auto_confirmed` 判斷「停在待確認」。新的 `book_with_purchase` 回傳欄位改成 `booking_id, booking_status, slot_formed`（`20261203100200` 第 350～354 行），`auto_confirmed` 變成讀不到——**不會丟錯**，等於這個檢查默默失效 |
| `tests/e2e/bfv2-fixture.ts:262-265`（由第 272、279、292 行呼叫） | 預約一送出就已確認，再呼叫 `confirm_booking` 會被擋（新版只接受待確認，`20261203100200` 第 560 行：`if v_booking.status <> 'pending' then raise 'INVALID_STATE'`）→ `setupBfv2E2e()` 丟錯 |
| 使用 `setupBfv2E2e()` 的檔 | `booking-flow-v2-p1.spec.ts:36`、`event-signup-coach.spec.ts:43`、`event-signup-roster.spec.ts:98`、`in-app-notifications.spec.ts:43`——四支在 `beforeAll` 就失敗。都不在白名單，上線後的自動 e2e 不會紅，但手動跑會全紅 |
| `tests/e2e/bfv2-fixture.ts:541-542`（團班可見性） | 同第一列的 `auto_confirmed`，檢查默默失效；`group-slot-visibility.spec.ts` 本身標題與註解寫「時段狀態變成待確認」（第 12 行） |

`bfv2-fixture.ts` **不在包 6 可碰清單**（第 7 節 D-1）。

**B. `booking-flow-v2-p1.spec.ts` 本身依賴「待確認」的案例**（fixture 修好後仍會壞或要改）

| 行號 | 測試名稱 | 為什麼會壞 |
|---|---|---|
| 194（斷言 218～225） | 從卡片的「查看明細」進入：預約資料、取消紀錄、歷程… | 歷程預期 3 列（建立、**預約已確認**、取消）。新版預約只寫「建立」一筆歷程（`20261203100200` 預約函式只有 `booking.created`），fixture 不再呼叫確認 → 剩 2 列，「預約已確認」那列不存在 |
| 321 | 待確認預約有「確認」「拒絕」；拒絕原因必填… | 新流程造不出待確認預約（`ownerReject` 會直接是已確認，卡片只有「取消」） |
| 399（斷言 403） | 預約管理的篩選列有「已出席」「未出席」 | 斷言篩選列有「待確認」；包 4a（任務 24）會加篩選，「待確認」留不留**未定** |
| 417（斷言 433～437） | 從清單的「明細」進入：取消紀錄與歷程都在 | 同 194：歷程 3 列、「預約已確認 · Owner」 |
| 449（斷言 459～460） | 別人時段的預約沒有確認／拒絕／取消；自己時段的有 | `staffSlotPending` 預期有「確認」「拒絕」；新流程是已確認，按鈕變成「取消」「代改期」 |
| 91、165、233、240、249、362、464、481、492 | 其餘 9 支 | 本身不依賴待確認，fixture 修好後應該照常；249、464 用的是 `ownerSlotPending` 這筆（名字寫待確認，實際只看明細），可以不改 |

全庫搜 e2e，**沒有**依賴「逾期取消不退回」的案例（第 1 階段 e2e 的取消都在期限內）。

**C. 正式站自動跑的白名單裡，可能被 3b／4b 改到的文字**（上線後那一輪會紅，合併後要逐一比對）

| 位置 | 依賴的文字 | 可能改到它的包 |
|---|---|---|
| `tests/e2e/coach.spec.ts:18、24` | 儀表板「本週待確認」、「待確認預約」區塊標題 | 4b（任務 29 儀表板） |
| `tests/e2e/customer.spec.ts:14` | 我的預約上方「待回覆」 | 3b（任務 19） |
| `tests/e2e/flows.spec.ts:90` | 確認頁「預約確認」或「沒有可用的剩餘堂數」 | 3b（任務 21） |
| `tests/e2e/flows.spec.ts:113` | 改期模式的「改期模式」 | 3b（`reschedule-banner.tsx`） |
| `tests/e2e/group-slot-visibility.spec.ts:57、69`（不在白名單） | 確認頁按鈕「送出預約申請」 | 3b（H5：確認頁不再寫等教練確認，按鈕名稱可能跟著改） |
| `tests/e2e/platform.spec.ts:34、48`（白名單，但正式站沒設帳號所以一直略過） | 平台儀表板「待確認預約」 | 不在第 2 階段範圍，應不受影響 |

`coach.spec.ts`、`customer.spec.ts`、`flows.spec.ts`、`group-slot-visibility.spec.ts` 都**不在包 6 可碰清單**（D-5）。

### 6.3 `src/lib/notification-events.ts`

- 第 143～145 行 `NOT_YET_LAUNCHED` 拿掉 `leave_request`（第 141 行的註解也一起改）。
- 同時要改 `tests/unit/notification-events.test.ts` 第 128～131 行（斷言設定頁「不含還沒上線的請假申請」）——**這支單元測試不在包 6 可碰清單**，不改會紅。
- 白名單的 `coach.spec.ts:112` 只檢查四個開關存在，多一個「請假申請」不會壞。

### 6.4 文件要改的句子（全庫搜「等教練確認」「待確認」「逾期」「不退回」「自動確認」「新預約申請」）

| 檔：行 | 現在的寫法 | 要不要改 |
|---|---|---|
| `README.md:329` | 第 3 個學員預約後所有待確認預約自動確認 | 改（拿掉自動確認） |
| `README.md:340` | `book_with_purchase` 達開班人數 bulk auto-confirm | 改（改成記成班時間） |
| `README.md:362` | 待確認按「拒絕」、已確認按「取消」 | 保留但補一句「第 2 階段起新預約一律已確認，待確認只剩轉換前的舊資料」 |
| `README.md:364` | 學員已確認逾期仍可取消但不退回（P1 過渡行為） | **改**（改成請假申請、團班門檻） |
| `README.md:726` | `cancel_booking` 說明含「逾期不退回(P1 過渡行為)」 | **改** |
| `README.md:727` | `reschedule_booking` 說明 | 補教練代改期不受期限與團班門檻限制 |
| `README.md:309` | 「未出席 · 不退回」 | 不改（是未出席，不是取消） |
| `docs/usage-guide.md:13` | 預約送出後是「待確認」 | **改** |
| `docs/usage-guide.md:14` | 「等教練確認」：教練審核通過後變已確認 | **改** |
| `docs/usage-guide.md:22` | 太晚取消會放掉時段但不退這堂；待確認取消一律退回 | **改**（改成請假申請） |
| `docs/usage-guide.md:31` | 狀態「待確認：已送出，等教練審核」 | 改（註明只剩舊資料，或拿掉） |
| `docs/usage-guide.md:60` | 學員預約後是待確認，教練按確認或拒絕 | **改** |
| `docs/usage-guide.md:64` | 儀表板可看到還有幾筆待確認 | 照包 4b 實際的儀表板改 |
| `docs/usage-guide.md:84` | 可退堂：待確認自行取消一律退回 | 改 |
| `docs/usage-guide.md:27、34、40` | 未出席不退回、已取消顯示「不退回」、取消紀錄堂數 | 補「學員臨時取消（不退回）」「請假」兩個類別 |
| `docs/user-guides/01-platform-admin.md:23、27、75` | 平台儀表板的待確認預約 | 不改（平台頁沒變）；第 27 行「待確認堆積代表教練忘了確認」可補一句新流程不會再產生 |
| `docs/user-guides/02-coach-owner.md:22` | 儀表板「待確認預約數」 | 照包 4b 實際的儀表板改 |
| `docs/user-guides/02-coach-owner.md:71` | 行事曆橘色＝待確認 | 照包 4b 改 |
| `docs/user-guides/02-coach-owner.md:144、148、152` | 學員預約後初始狀態待確認；待確認卡片有兩顆按鈕 | **改** |
| `docs/user-guides/02-coach-owner.md:198` | 「新預約申請」會推播 | 改成「新預約」（H2） |
| `docs/user-guides/02-coach-owner.md:307、308` | 實測步驟：儀表板有 1 個待確認、按確認 | 改（見 D-6：seed 仍會直接寫待確認） |
| `docs/user-guides/03-staff.md:61` | 「新預約申請」會推播 | 改成「新預約」 |
| `docs/user-guides/04-customer.md:67` | 送出後狀態為待確認 | **改** |
| `docs/user-guides/04-customer.md:82` | 狀態表「待確認：教練還沒按確認」 | 改 |
| `docs/user-guides/04-customer.md:144、147` | 實測步驟：看到新的一筆待確認 | 改 |
| `docs/user-guides/README.md:21、22、41` | 示範帳號「1 個待確認預約」 | 看 seed 怎麼處理再改（D-6） |
| `docs/role-testing-scenarios.md:22、30、57、58、78、97、98、121、150` | 送出預約申請、建立待確認、改期後建立新的待確認 | **不在包 6 可碰清單**（D-7） |
| `docs/e2e-manual-checklist.md:29、30、42、56、59` | 平台與教練儀表板的待確認 | **不在包 6 可碰清單**（D-7）；依包 4b 結果 |
| `docs/usage-guide.pdf` | 由 `usage-guide.md` 產生？ | **找不到依據**（repo 沒有產生 PDF 的腳本），要問 terry |

### 6.5 其他

- `tests/tutorials/routes.ts`（與 `routes.coverage.mjs` 要同步，見該檔第 2～3 行）新增 `(tenant)/bookings/[bookingId]/reschedule`。另外現有清單**本來就缺** 7 個路由：`(customer)/account`、`(customer)/my-bookings/[bookingId]`、`(customer)/my-notifications`、`(platform)/platform/account`、`(tenant)/bookings/[bookingId]`、`(tenant)/settings/account`、`[tenantSlug]/events/[code]`（含 `/s/[token]`）。這份清單只在 `record-tutorials.mjs` 錄影結束時印警告，**沒有單元測試會擋**。
- 規格 §18（`docs/superpowers/specs/2026-11-25-booking-flow-v2-design.md` 第 525 行起）註記第 2 階段完成內容與落差。
- 任務 35：全量驗證、`types.ts` 與產生檔比對、「規則 × 入口對照表」逐格打勾、與計畫對照回報落差。

## 7. 要 terry 決定的

| # | 題目 | 選項（每項一句影響） | 建議 |
|---|---|---|---|
| **D-1** ★ | `bfv2-fixture.ts` 要改，但不在包 6 可碰清單 | (1) 把它加進包 6 可碰清單，包 6 一起改（拿掉 `auto_confirmed` 檢查與確認呼叫、改看 `booking_status`）——上線同一張 PR 修好，4 支檔不會紅<br>(2) 另開一小包由別的分頁改——多一次協調，但責任分開<br>(3) 不改，上線後手動跑那 4 支會全紅，之後再修 | **(1)** |
| **D-2** ★ | 第 1 階段 e2e 的「待確認」案例（第 321、449 行）怎麼處理 | (1) fixture 用最高權限直接把那幾筆預約改成待確認，保留「確認／拒絕」的覆蓋（計畫 R5：待確認的函式與畫面留給第 3 階段）——多寫一段直接改資料的程式<br>(2) 刪掉這兩支——少維護，但「確認／拒絕」在第 3 階段前沒有 e2e | **(1)** |
| D-3 | `coach.spec.ts` 點時段的修法（第 4 節） | (1) 改用陳教練固定看下一週——只讀，但要改共用的 `helpers.ts`、仍依賴排程<br>(2) 找不到就失敗——示範資料一過期，上線後的自動 e2e 每次都紅<br>(3) 測試自己建時段——要移出白名單<br>(4) 找不到時標「略過」，真正驗證交給 P2 e2e 案例 7、8——只讀、不碰共用檔、報表看得出沒測到 | **(4)**；`flows.spec.ts` 三處同樣處理 |
| D-4 | P2 e2e 的登入方式 | (1) 照第 1 階段每個案例各自登入，約 17 次——寫法一致，但接近頻率上限、可能要分批跑<br>(2) 每個角色登入一次存登入狀態重用，4 次——快、省次數，但寫法和既有 e2e 不同 | **(2)** |
| D-5 | 白名單裡會被 3b／4b 改到文字的 `coach.spec.ts`、`customer.spec.ts`、`flows.spec.ts`（第 6.2 C），以及 `group-slot-visibility.spec.ts`，不在包 6 可碰清單 | (1) 加進包 6 可碰清單，包 6 合併後比對修正——上線後的自動 e2e 不會紅<br>(2) 交回改畫面的包（3b、4b）自己改——責任清楚，但它們已在進行中，要另外通知 | **(1)** |
| D-6 | 教學影片重錄與示範資料 | (1) 第 2 階段上線後一次重錄教練、助教兩支（先套用 5.2 的腳本修改）——只錄一次<br>(2) 現在先錄行事曆段落——上線後預約與行事曆畫面又變，要再錄<br>另外：`seed-test-data.mjs` 仍直接寫「待確認」預約，上線後要不要改成已確認？（改了示範資料才符合新流程；不改則教練教學影片還能示範「確認」） | **(1)**；seed 要不要改請 terry 決定 |
| D-7 | `docs/role-testing-scenarios.md`、`docs/e2e-manual-checklist.md` 有「待確認」「送出預約申請」的描述，但不在包 6 可碰清單；`docs/usage-guide.pdf` 不知道怎麼產生 | (1) 加進包 6 一起改（PDF 由 terry 重產或刪除）——文件與程式一致<br>(2) 只改可碰清單內的，其餘另開待辦——留下不一致 | **(1)** |
| D-8 | `tests/tutorials/routes.ts` 本來就缺 7 個路由 | (1) 包 6 只加改期那一條（照拆包文件）<br>(2) 一起補齊 8 條——錄影時的覆蓋檢查才有意義 | **(2)** |
| D-9 | `notification-events.ts` 拿掉 `NOT_YET_LAUNCHED` 時，`tests/unit/notification-events.test.ts` 不在可碰清單 | (1) 加進包 6 可碰清單 | **(1)**（不改單元測試會紅） |

## 8. 我不確定、沒驗證的地方

1. **沒跑過任何 e2e**（含 `playwright test --list`）。沒有實測「全部 `test.fixme` 時 `beforeAll` 會不會執行」；骨架設計成就算執行也只會丟「尚未實作」、不連資料庫。
2. **示範帳號哪幾週有時段**：找不到依據，要查正式庫。只知道 seed 的寫法（第 4.1 節）與 seed 執行日期無從得知。
3. **「3 張截圖」**：找不到依據。教學腳本只產影片；若司令指的是別的截圖（例如示意圖用的現有畫面截圖清單 `2026-11-26-booking-flow-v2-p2-mockup-screenshots.md`），請指明。
4. **3a／3b／4a／4b 的畫面文字與選擇器**一律沒猜，骨架用 `waitsFor()` 標出；第 6.2 C 的「可能改到」是依拆包文件的可碰檔推論，要等合併後實際比對。
5. **外鍵清理**：`source_booking_id`、`rescheduled_from_booking_id`（沒寫 `on delete`）在刪團隊時不會擋，是依 Postgres NO ACTION 在刪除結束時才檢查的規則推論，沒在這個資料庫實測。
6. **登入頻率上限的數字**：repo 沒寫，找不到依據。登入次數、資料量、執行時間都是估計。
7. 引用的行號都是這個 worktree（整合分支）當下的檔案；別包合併後行號可能位移。
8. **第 6.4 節的「要不要改」**是我的判斷；實際文字要等畫面定案後照現況寫。
