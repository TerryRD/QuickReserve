# 預約流程 v2 第 2 階段 — 規則 × 入口對照（任務 35 Step 4）與計畫落差（Step 6）

- 日期：2026-12-03；分支 `feat/bfv2-p2-e2e-closeout`（包 6：e2e 與收尾）
- 依據：計畫 `2026-11-26-booking-flow-v2-p2-cancel-reschedule-formation.md` 的「規則 × 入口對照表（P2）」、任務 34、35、H1～H25；備料 `2026-12-02-bfv2-pr3-pkg6-prep.md`（司令決定 D-1～D-9）
- **範圍：只做不需要資料庫的部分。** 這一份裡的整合測試、e2e 都是「已寫好、尚未執行」；第 2 階段的 SQL（`20261203100000`～`100400`）在正式庫執行並部署後才能跑。

## 1. 結論

1. 對照表 20 條規則 × 8 個入口，計畫標了要驗證的格子（不是「—」也不是「現況無入口」的）每一格都找得到對應的自動測試（單元／整合／e2e）或人工實測項目（H 幾）。其中只靠人工實測、沒有任何自動測試的有 **9 格**（第 3 節），主要是「學員端看結果」與排程相關。
2. 整合測試 6 個新檔的案例編號 T12～T17 在程式裡都對得到（`grep` 檔內的 `T12-1`…`T17-6`）；**全部還沒在正式庫跑過**。
3. 第 2 階段 e2e 9 個案例已寫成真的測試（`tests/e2e/booking-flow-v2-p2.spec.ts`），沒有一案保留 `test.fixme`；**尚未執行**。
4. 任務 35 的 Step 2（整合、e2e 全套實跑）、Step 3（用產生檔比對 `types.ts`）需要連資料庫，**這一包沒做**，列為上線後待辦（第 5 節）。

## 2. 對照表逐格打勾

圖例：✓ 後面寫驗證它的測試（單元測試寫檔名；整合測試寫 `T編號`，檔名見第 2.1 節；e2e 寫「P2 e2e 案例 N」或「P1 e2e 第 N 節」）與人工實測 H 幾。「—」＝計畫標為無關。「無入口」＝計畫標「現況無入口」，已在程式核對。

| 規則 | 公開頁選時段 | 預約確認頁 | 我的預約（卡片＋明細） | 改期流程 | 教練行事曆 | 教練預約管理（清單＋明細） | 教練儀表板 | 直接呼叫函式 |
|---|---|---|---|---|---|---|---|---|
| 團班有人預約後仍看得到、人數正確 | ✓ `public-slots-mapping.test.ts`、整合 `group-slot-visibility.test.ts`、P2 e2e 案例 1、`group-slot-visibility.spec.ts`、H1 | ✓ 整合 `group-slot-visibility.test.ts`、P2 e2e 案例 1、H1 | — | ✓ 整合 `group-slot-visibility.test.ts`（同一套公開查詢） | — | — | — | ✓ 整合 `group-slot-visibility.test.ts` |
| 用堂數預約直接成立 | — | ✓ `book-confirm-text.test.ts`、`book-actions.test.ts`、T12-1、P2 e2e 案例 2、H2 | ✓ `my-booking-pages.test.tsx`、P2 e2e 案例 2、H2 | ✓ T13-7 | — | — | ✓ H2（只有人工實測：待確認區不再出現新預約；`dashboard-content.test.tsx` 沒有驗「新預約不進待確認」） | ✓ T12-1 |
| 成班只判一次 | — | — | ✓ `customer-booking-rules.test.ts`（formationLine）、P2 e2e 案例 1、H3 | ✓ T12-5 | ✓ `slot-popover-rules.test.ts`（formationLabel）、`components/calendar/slot-popover.test.tsx`、H3 | ✓ `tenant-booking-manage-pages.test.tsx`、H3 | — | ✓ T12-2～6 |
| 未成班才自動取消 | — | — | ✓ `my-bookings-display.test.ts`（人數不足・系統自動取消）、H4 | — | — | — | — | ✓ T17-1～5、`auto-cancel-group-class-route.test.ts` |
| 過取消期限不可自己取消／改期 | — | ✓ `book-confirm-text.test.ts`（取消政策文字）、P2 e2e 案例 2（確認頁無舊文字）、H5 | ✓ `customer-booking-rules.test.ts`、`cancel-deadline.test.ts`、P2 e2e 案例 3、H6 | ✓ `customer-booking-rules.test.ts`（rescheduleGuardNotice）、T13-2 | — | — | — | ✓ T13-1～3 |
| 成班後不可掉到開班人數以下 | — | — | ✓ `customer-booking-rules.test.ts`、`cancel-deadline.test.ts`、H7（e2e 案例 1 只驗到「已成班」說明，沒有按「取消」被擋） | ✓ T13-5 | — | — | — | ✓ T13-4～6 |
| 待確認不可改期 | — | — | ✓ `cancel-deadline.test.ts`、`customer-booking-rules.test.ts`（待確認不顯示改期） | ✓ T13-8 | — | ✓ `tenant-booking-actions.test.ts`（待確認沒有代改期）、T13-8 | — | ✓ T13-8 |
| 開課後教練不可取消 | — | — | — | — | ✓ `slot-popover-rules.test.ts`（canCloseSlot：開課後不顯示）、H12 | ✓ `tenant-booking-actions.test.ts`、H8 | 無入口 | ✓ T13-9、T14-8 |
| 臨時取消：只限 Owner、只在取消期限後到開課前 | — | — | ✓ `my-bookings-display.test.ts`、`customer-cancel-outcome.test.ts`、P2 e2e 案例 5、H9 | — | — | ✓ `tenant-booking-actions.test.ts`、`components/bookings/late-cancel-dialog.test.tsx`、P2 e2e 案例 5、6、H9 | 無入口 | ✓ T14-1～4 |
| 臨時取消續佔名額、同學員不可再訂 | ✓ T14-5、P2 e2e 案例 5（公開頁該時段不出現）| ✓ T14-6 | — | ✓ T14-6 | ✓ `calendar/slot-roster.test.ts`（occupiesSeat）、H9 | — | ✓ `calendar/slot-roster.test.ts`（儀表板共用同一套人數算法）；畫面只有人工實測 | ✓ T14-5～7 |
| 教練代改期：開課前任何時間、不受團班門檻、必填原因 | — | — | ✓ `my-bookings-display.test.ts`（教練改期）、P2 e2e 案例 7、H10 | — | ✓ `slot-popover-rules.test.ts`（rosterRowActions）、P2 e2e 案例 7（入口 C）、H10 | ✓ `tenant-booking-screen-rules.test.ts`、`tenant-booking-manage-pages.test.tsx`、H10（入口 A、B 只有人工實測） | 無入口 | ✓ T13-10～12 |
| 關閉時段＝逐筆教練取消 | — | — | ✓ `my-bookings-display.test.ts`（教練取消・關閉時段）、P2 e2e 案例 8、H12 | — | ✓ `slot-popover-rules.test.ts`、`components/calendar/slot-popover.test.tsx`、`calendar/slot-actions.test.ts`、P2 e2e 案例 8、H12 | — | — | ✓ T14-8～11 |
| 請假申請：送出條件、一筆審核中、被不同意後不可再送、撤回可再送 | — | — | ✓ `leave-request.test.ts`、`customer-booking-rules.test.ts`、`my-booking-leave-actions.test.ts`、`components/bookings/leave-request-dialog.test.tsx`、`leave-request-panel.test.tsx`、P2 e2e 案例 3、4、H6、H11 | — | — | — | — | ✓ T15-1～8 |
| 請假申請：處理（三種）與權限 | — | — | ✓ `leave-request-panel.test.tsx`、P2 e2e 案例 3、4（同意改期、不同意）、H11（同意退回只有人工實測） | — | — | ✓ `tenant-leave-resolve-action.test.ts`、`tenant-leave-request-view.test.ts`、`components/bookings/leave-resolve-actions.test.tsx`、`tenant-booking-leave-page.test.tsx`、P2 e2e 案例 3、4、H11 | ✓ `dashboard/dashboard-content.test.tsx`、H11、H15 | ✓ T15-9～16 |
| 請假申請：開課自動不同意、失效、提醒 | — | — | ✓ `leave-request-panel.test.tsx`（系統自動不同意、已失效的說法）；畫面結果只有人工實測 H16 | — | — | ✓ `leave-request-panel.test.tsx`、`tenant-leave-request-view.test.ts`（失效原因）；畫面結果只有人工實測 | — | ✓ T15-17～21、`checkin-reminder-route.test.ts`、`notify-leave.test.ts` |
| 上課時間不可晚於到期日 | ✓ `book-confirm-text.test.ts`（提示）、H13 | ✓ `book-confirm-text.test.ts`、T16-1、P2 e2e 案例 9、H13 | — | ✓ T16-3 | — | ✓ T16-3、T15-12（代改期畫面的候選時段在 `reschedule/page.tsx` 查詢時就排除到期日之後的，這段查詢沒有單元測試） | — | ✓ T16-1～4 |
| 補堂 | — | — | — | — | — | — | — | ✓ T16-5～8；顯示：`customer-cancel-outcome.test.ts`、`components/bookings/cancel-record.test.tsx`、`customers/customers-makeup.test.tsx`、H14 |
| 助教只能動自己的時段 | — | — | — | ✓ T13-11 | ✓ `slot-popover-rules.test.ts`（showReadOnlyNotice、rosterRowActions）、T14-10 | ✓ `tenant-booking-actions.test.ts`、T15-14、P1 e2e 第 5 節、P2 e2e 案例 6、H15 | 無入口 | ✓ 任務 6、7 的整合測試（T13-11、T14-10、T15-14） |
| 每個動作寫歷程 | — | ✓ T12-1 | ✓ `components/bookings/booking-timeline.test.tsx`、`booking-terms.test.ts`（describeActivity）、P1 e2e 第 2 節 | ✓ T13-7 | ✓ T14-9 | ✓ `booking-timeline.test.tsx`、P1 e2e 第 4 節 | — | ✓ 各整合測試檔都驗歷程（`activityFor`／`activityForSubject`） |
| 預約狀態與用語一致 | ✓ `book-confirm-text.test.ts`（公開頁說明） | ✓ `book-confirm-text.test.ts` | ✓ `my-bookings-display.test.ts`、`customer-booking-rules.test.ts` | ✓ `components/booking/reschedule-banner.test.tsx` | ✓ `components/calendar/slot-popover.test.tsx` | ✓ `tenant-bookings-display.test.ts`、`components/bookings/tenant-booking-manage-ui.test.tsx`、P1 e2e 第 6 節 | ✓ `dashboard/dashboard-content.test.tsx` | ✓ `forbidden-terms.test.ts`、`booking-terms.test.ts`、`booking-rpc-errors.test.ts` |

### 2.1 整合測試編號對應的檔（全部尚未執行）

| 編號 | 檔案 |
|---|---|
| T12-1～8 | `tests/integration/bfv2-p2-booking-formation.test.ts` |
| T13-1～13 | `tests/integration/bfv2-p2-cancel-reschedule.test.ts` |
| T14-1～11 | `tests/integration/bfv2-p2-late-cancel-close-slot.test.ts` |
| T15-1～21 | `tests/integration/bfv2-p2-leave-request.test.ts` |
| T16-1～8 | `tests/integration/bfv2-p2-expiry-makeup.test.ts` |
| T17-1～6 | `tests/integration/bfv2-p2-auto-cancel.test.ts` |
| （T4，團班可見性） | `tests/integration/group-slot-visibility.test.ts` |

## 3. 只有人工實測、沒有自動測試的格子

| 規則 × 入口 | 只靠 | 為什麼沒有自動測試 |
|---|---|---|
| 用堂數預約直接成立 × 教練儀表板 | H2 | 儀表板的單元測試只驗畫面給定資料怎麼畫，「新預約不會進待確認」是資料庫行為 |
| 未成班才自動取消 × 我的預約 | H4 | 要等排程（每 5 分鐘），e2e 不做（備料 3.3） |
| 成班後不可掉到開班人數以下 × 我的預約（畫面上被擋） | H7 | 規則有單元測試；e2e 案例 1 沒有讓學員去按取消 |
| 臨時取消續佔名額 × 教練儀表板（今日人數） | 人工實測 | 人數算法共用 `slot-roster.ts` 有單元測試；儀表板畫面只在當天才看得到 |
| 教練代改期 × 預約管理（入口 A 明細、B 清單卡片） | H10 | e2e 只走入口 C（行事曆）；三個入口連到同一個代改期畫面 |
| 請假處理 × 我的預約（同意退回的結果） | H11 | e2e 只做同意改期、不同意兩種 |
| 請假自動不同意、失效、提醒 × 我的預約、預約管理（畫面結果） | H16 | 要等排程 |
| 補堂 × 購課紀錄、學員資料（畫面） | H14 | 要造過期購買再退回，e2e 不做 |
| 手機寬度 | H17 | 版面只能人工看 |

## 4. 第 2 階段 e2e 的測試資料（最終版，要給 terry 同意）

terry 2026-12-03 已同意「上線當天在正式庫建、跑完清掉、殘留查 0」。與備料第 3 節的設計相同，數量沒有增減；實作上的差異列在最後。

| 資料 | 筆數 | 怎麼建 |
|---|---|---|
| 教練團隊 | 1（slug `bfv2e2e-p2-{時間戳}`） | service role 直接寫 `tenants` |
| 帳號 | 4：Owner、助教、學員 A、學員 B（email `bfv2e2e-p2-{角色}-{時間戳}@example.com`，密碼同示範帳號） | `auth.admin.createUser`（`email_confirm: true`，不寄信）＋ `tenant_members`／`customers` |
| 服務 | 9（每案例一個；案例 1、8 是團班：名額 4、開班 2；其餘一對一；取消期限都是 24 小時） | 直接寫 `services` |
| 購買 | 11（已核准、5 堂；案例 9 那筆到期日＝上課時間 − 1 天） | 直接寫 `customer_purchases` |
| 時段 | 12（7～18 天後、每天一個、台灣時間 10:00 開始 60 分鐘） | 直接寫 `availability_slots` |
| 預約 | fixture 建 9 筆（案例 1 A、3、4、5、6×2、7、8 A／B）＋畫面操作產生 4 筆（案例 1 B、2、3 改期後、7 改期後）＝13 | 學員身分呼叫 `book_with_purchase`；學員登入用 `generateLink`＋`verifyOtp`（2 次，不是密碼登入） |
| 時間條件 | 案例 3、4、5、6（兩筆）的 `bookings.cancel_deadline_at` 改成「現在 − 1 小時」；案例 9 的購買到期日 | service role 直接改；**不改系統時間、不改平台設定** |
| 請假申請 | 畫面操作產生 3 筆（案例 3 一筆、案例 4 兩筆） | 學員從畫面送出 |
| 臨時取消、代改期、關閉時段 | 各一次（案例 5、7、8） | 從畫面操作 |

- 怎麼清：`afterAll` 呼叫既有的 `cleanupBfv2E2e()`（刪所有 `bfv2e2e-` 開頭的團隊與帳號；外鍵連帶刪掉時段、預約、購買、歷程、明細、請假申請、站內通知），再斷言殘留：團隊 0、帳號 0、這次兩位學員名下的請假申請 0。開頭也先清一次（前次中斷留下的）。
- 登入：從畫面密碼登入 **4 次**（每個角色一次，存登入狀態到系統暫存資料夾重複使用，跑完刪掉；司令決定 D-4）＋一次性登入連結 2 次。某個案例失敗時 Playwright 換 worker、`beforeAll` 重跑，會再多 4＋2 次並重建資料（舊的先清掉）。
- 預估時間（沒有實測）：建資料 30～60 秒；登入 4 次約 20 秒；9 個案例各 15～40 秒；全部約 4～7 分鐘。
- 對真實使用者的影響：同備料 3.4（只有平台管理員後台的團隊數、預約數會暫時增加；通知只發給測試帳號）。
- 與備料的實作差異：(1) 時段改成「每天一個、台灣 10:00」，公開頁的 date 與行事曆的 week 都用台灣日期（備料寫 UTC 日期；公開頁查詢 `/api/public/slots` 實際以台灣日界查）；(2) 殘留檢查的請假申請改用「這次建立的兩位學員帳號 id」查（帳號刪掉後無法再用 email 對回）。

## 5. 上線後才能做的待辦

| # | 項目 | 誰／何時 |
|---|---|---|
| 1 | 實際跑 `booking-flow-v2-p2.spec.ts`（9 案）與改過的 `booking-flow-v2-p1.spec.ts`、`group-slot-visibility.spec.ts`；也要跑同樣用 `bfv2-fixture.ts` 的 `event-signup-coach`、`event-signup-roster`、`in-app-notifications` | SQL 執行並部署後，登記 e2e 席位、terry 同意 |
| 2 | 整合測試全套（第 2 階段 6 個新檔＋既有改過的檔），依計畫分兩批跑避開登入頻率上限 | 同上 |
| 3 | 任務 35 Step 3：用 `supabase gen types` 的產生檔比對 `src/lib/supabase/types.ts`，差異以產生檔為準（現在 `book_with_purchase` 的回傳手動標成可能沒有，SQL 執行後要改回必有） | SQL 執行後 |
| 4 | 教學影片重錄（教練、助教兩支的行事曆段落；學員那支的確認頁按鈕），先跑 `scripts/seed-test-data.mjs`（已改成示範預約直接成立、保留一筆待確認） | 上線後（D-6） |
| 5 | `docs/usage-guide.pdf` 怎麼處理（repo 沒有產生它的腳本） | 司令問 terry（D-7） |
| 6 | `coach.spec.ts` 的 `DEMO_SLOT_WEEK`（2026-06-01）在示範資料重跑後要更新 | seed 重跑後 |
| 7 | `tests/integration/notification-prefs.test.ts` 第 51 行的預期沒有「請假申請」，D-9 拿掉 `NOT_YET_LAUNCHED` 後跑整合測試會紅（這一包不可改整合測試） | 交整合測試負責的分頁 |

## 6. 與計畫對照的落差（以實際做出來的為準）

### 6.1 這一包（任務 34、35）

| 計畫 | 實際 |
|---|---|
| 任務 34：e2e 寫完並跑一次（需 e2e 席位） | 9 案都寫好，**沒有跑**（SQL 還沒執行；司令指示只寫不跑） |
| 任務 34：`booking-flow-v2-p1.spec.ts` 依賴「待確認」「逾期取消不退回」的案例同步改寫 | 「待確認」案例改由 fixture 用 service role 直接把預約改成待確認（D-2），保留確認／拒絕的覆蓋；全庫 e2e 沒有依賴「逾期取消不退回」的案例，不用改；另改了卡片摘要（不再帶原因、稱呼「您」）、歷程少一列「預約已確認」、篩選多「請假申請」 |
| 任務 35 Step 1：全量檢查含 `npm run build` | 跑了 typecheck、lint、單元、本機資料庫測試；**沒跑 build**（派工指定的檢查不含 build） |
| 任務 35 Step 2、3 | 沒做（需要資料庫），列第 5 節 |
| e2e 每個案例各自登入（第 1 階段寫法） | 改成每個角色登入一次重複使用登入狀態（D-4） |
| 不在計畫內、這一包另外做的 | `coach.spec.ts`、`flows.spec.ts` 找不到東西就默默通過的 4 處改成「略過」（D-3；`coach.spec.ts` 固定看示範資料有時段的 2026-06-01 那一週）；`scripts/e2e-verify.mjs` 第 7 步（早已失效的 `book_slot_atomic`）改成 `book_with_purchase`；`scripts/seed-test-data.mjs` 示範預約改已確認、保留一筆待確認（D-6）；教學腳本路由清單補齊 9 條（D-8） |

### 6.2 前面各包已知的落差（從回報整理，這一包沒有改）

| 項目 | 計畫／規格 | 實際 | 出處 |
|---|---|---|---|
| 學員端稱呼 | 計畫原文寫「你」 | terry 2026-12-03 定為「您」，PR #100 已統一並合進整合分支（這一包的 e2e、文件都照「您」寫） | 包 2、包 3b 回報 |
| 助教處理請假要不要通知 Owner | 規格寫「助教拒絕要通知 Owner」 | 包 2 理解成只限拒絕預約；PR #99 補了「助教處理請假 → 通知負責人」 | 包 2 回報、包 3b 後續 |
| 教練代改期到別的教練時段 | 計畫只寫通知學員 | PR #99 補了通知新時段的教練 | 同上 |
| 已取消卡片摘要 | 示意圖 M1「請假・教練同意」 | 照示意圖改成「類別・誰決定的」，**卡片不再顯示原因** | 包 3b 後續 |
| 卡片上的「教練改期」 | 示意圖寫「已改期到 12/6 14:00」 | 卡片拿不到新預約的時間，只寫「教練改期」 | 包 3b 後續 |
| 學員「我的預約」上方「待回覆」 | 第 2 階段幾乎永遠是 0 | 示意圖 M1 說這次不動，留到第 3 階段 | `my-bookings-view.tsx` 註解 |
| 改期到團班剛好成班 | 應發成班通知 | 改期函式沒有回成班旗標，不會發 | 包 3b 回報 |
| 人數不足自動取消的通知 | — | 不會寫補堂那一句（函式回傳沒有預約 id） | 包 2 回報 |
| 想改去的時段後來額滿或關閉 | — | 學員讀不到那個時段，請假區塊會寫成「沒有指定」 | 包 3b 回報 |
| 學員明細頁取消紀錄的「類別」 | — | 自己取消仍寫「學員取消」（既有用語） | 包 3b 後續 |
| 教練端取消紀錄遇到退不回去 | — | 仍顯示「不退回」 | 包 3b 後續 |
| `SLOT_STARTED` 訊息 | 計畫要改成「課程已經開始，無法進行這個操作」 | 2026-12-03 核對 `src/lib/booking-rpc-errors.ts` 第 13 行仍是「課程已經開始，無法取消或改期」（這一包不可改 `src/lib`） | 包 2 回報 |

### 6.3 這一包比對到的

| 項目 | 說明 |
|---|---|
| `scripts/seed-test-data.mjs` 的示範預約沒有寫堂數明細 | 合成的購買 `classes_used = 1` 但沒有 `class_ledger`，示範資料上「已用堂數＝−明細加總」不成立。退回本身不受影響（`apply_class_delta` 只檢查已用堂數在 0～總堂數之間），但對帳類的檢查會看到不一致。這一包沒有改（不在派工範圍），建議另開 |
| 教練儀表板仍有「本週待確認」與「待確認預約」區塊 | 第 2 階段新預約不會進來；只剩轉換前的舊資料與示範資料那一筆 |
| `/` 首頁沒有列在教學路由清單 | 只是依身分轉址的入口，原本就不列 |
