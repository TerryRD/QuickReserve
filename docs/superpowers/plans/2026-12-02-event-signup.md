# 活動報名 — 實作計畫

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 教練可以辦一次性的團體活動；任何人不用註冊就能報名；費用可以「報名後轉帳、回來填末 5 碼」或「當天現場付款」；額滿可排候補；教練看名單、核對收款、登記退款、匯出；活動顯示在行事曆上並擋住帶活動教練同時間的時段。

**Architecture:** 規則全部放在資料庫函式（`security definer`），四張新表不開放沒登入的人與學員帳號直接讀寫。報名者的動作（報名、看結果、填末 5 碼、查詢、自己取消）一律由網站伺服器以後端身分呼叫函式；教練的動作由登入的教練呼叫函式，函式內檢查是不是這個教練團隊的成員。活動與題目由教練在存取規則下直接寫表，限制用 trigger 守住。名額算法只寫在 `event_seats_taken` 一處。

**Tech Stack:** Next.js 15 App Router、TypeScript、next-safe-action、zod、Supabase PostgreSQL（RLS、security definer 函式、pg_cron）、vitest、Playwright。

**Spec:** `docs/superpowers/specs/2026-11-30-event-signup-design.md`（以下「規格」）。示意圖：`docs/superpowers/specs/mockups/2026-11-30-event-signup-mockups.html`（E1～E9b，terry 已同意）。

**同一批文件：**

- 擋時段的影響清單（要 terry 同意才動工）：`docs/superpowers/plans/2026-12-02-event-signup-slot-blocking-impact.md`

**分支流程：** 每一包一個功能分支，從 `origin/dev` 開，Draft PR 的 base 是 `dev`；衝突用 `git merge origin/dev`，不 rebase、不 force push。合併由 QR-C 處理。SQL 合進 dev 不執行。

---

## Global Constraints

- 用語照規格 §2、§13 的用語列。禁用詞：**套裝、課卡、套票、已完成、未到場**；「退還」寫「退回」，錢用「退費／退款」。`tests/unit/forbidden-terms.test.ts` 必須維持全過。
- 報名者看到的畫面只出現「教練」，不出現助教、Owner、團隊成員這些字。
- 給使用者看的文字不得含錯誤代碼、欄位名、資料庫原始錯誤。對照不到的錯誤顯示「操作失敗，請稍後再試」。
- **失敗不可冒充成功或空的結果**（規格 §7 最後四列）：讀取失敗顯示「目前無法取得資料，請稍後再試」，不可顯示成「額滿」「0 筆報名」；送出失敗留在表單、內容保留；匯出失敗不可下載到空白或一半的檔。
- 數值不寫死在畫面：保留時數的選項、每筆人數上限、候補上限等以資料庫的檢查為準；畫面的選項清單集中定義在共用檔（A2），不在各頁各寫一份。
- 權限：活動的一切動作 Owner 與助教都可以；**只有**收款帳號的寫入限 Owner。平台管理者不可代操作。
- 沒登入的人用的伺服器動作：先做輸入檢查，再建立後端身分的連線；回傳給瀏覽器的資料**不可**含報名連結以外的任何其他人的資料、不可含來源雜湊。
- 報名連結的隨機字串等同鑰匙：不可寫進任何紀錄檔、通知內文、匯出檔、名單頁的網頁原始碼。
- 每個新的路由資料夾都要有 `loading.tsx`（README 的慣例）；版面下限 375px。
- 全文與新增文字用繁體中文（台灣用語）。
- **SQL 一律由 terry 執行。實作代理不得執行任何 Supabase 指令、不得連正式資料庫寫入。** 整合測試與會寫資料的實機測試，要等 terry 執行完 A 檔、並向司令登記席位後才跑。
- 規格由 Fable 負責；程式實作派 Opus 子代理，主對話核 diff。

## Review Focus（容易沒被測到的地方）

1. **期限剛好到的那一秒**：保留期限等於現在＝已過期（不佔名額）；報名截止等於現在＝已截止。→ A1、C。
2. **最後一個名額同時被搶**：兩筆同時送出只有一筆成功，另一筆得到「剛剛額滿了」。→ A1（整合測試用兩個連線）。
3. **已有人候補時空出名額**：新來的人不可直接報走，一律排候補。→ A1、C。
4. **過期後才填末 5 碼**：還有名額收下並重新佔用；沒有名額不收，而且狀態不可被改壞。→ A1、C。
5. **已收款按錯再取消**：回到按之前的狀態；回到待付款時期限重新算。→ A1、D。
6. **取消時的退款紀錄**：付過錢的（已收款、待核對）才進待處理退款；沒付過的沒有退款紀錄。活動取消時一次全部處理。→ A1、D。
7. **直接呼叫函式**：沒登入的人與學員帳號用公開金鑰直接呼叫任何一支函式、直接讀四張表，全部被擋；別的教練團隊的成員呼叫教練端函式被擋；助教寫收款帳號被擋。→ A1。
8. **收款帳號什麼時候才出現**：只有「轉帳、不是候補、不是已取消」的結果頁有；活動頁、公開頁、查詢結果、網頁原始碼都沒有。→ C。
9. **匯出**：電話開頭的 0、公式開頭的字、多選用「、」、停用的題目、中文檔名、中文不亂碼。→ D。
10. **有人報名後不可改的欄位**：費用、付款方式、幾天內不退費；名額不可改到比已佔用還少；題型不可改、題目不可刪。畫面要鎖住，直接寫表也要被擋。→ A1、B。
11. **刪除教練團隊、刪除使用者帳號**不可因為新表而失敗。→ A1。
12. **行事曆**：活動在三個檢視都出現；被擋的時段標示；跨午夜的活動切兩段、滿 24 小時的放最上面。→ E2。

---

## 包的總覽與相依

| 包 | 內容 | 分支 | 誰做 | 相依 | 可以平行 |
|---|---|---|---|---|---|
| **A1** | 資料庫：四張表、全部函式、guard、存取規則、每日整理；型別檔；整合測試（先寫不跑） | `feat/event-signup-db` | QR-B（Opus 子代理） | 無 | 進行中 |
| **A2** | 共用基礎：錯誤對照、用語、狀態與日期的計算、題目與回答的檢查、通知事件與發送函式 | 同 A1 的分支（同一張 PR） | QR-B | A1 的型別 | — |
| **B** | 教練端：活動清單、建立／編輯活動、題目編輯、收款帳號設定、側欄入口 | `feat/event-signup-coach-edit` | 待派 | A 合進 dev | 與 C、D、E 平行 |
| **C** | 公開端：公開頁的活動區塊、活動頁＋報名表單、結果頁、查詢我的報名、填末 5 碼、自己取消 | `feat/event-signup-public` | 待派 | A 合進 dev | 與 B、D、E 平行 |
| **D** | 教練端：名單（卡片與表格）、候補、核對收款、取消報名、登記退款、匯出、停止報名與取消活動 | `feat/event-signup-roster` | 待派 | A 合進 dev | 與 B、C、E 平行 |
| **E** | 行事曆週檢視重做（只做現有時段的重排） | QR-D 自己的分支 | QR-D（已派） | 無 | 已開工 |
| **E2** | 把活動接進行事曆三個檢視、活動對話框、被擋時段的標示 | `feat/event-signup-calendar` | 待派 | A、E 都合進 dev；被擋時段的標示另外相依 F | — |
| **F** | 擋時段（動到現有預約流程） | 待定 | 待 terry 同意影響清單 | A | — |

- A 合進 dev 之後，B、C、D 只靠型別檔就能寫程式、過型別檢查與單元測試；**不需要**等資料庫執行。要跑整合測試與實機測試才需要 terry 先執行 A 檔（見「資料庫什麼時候執行」）。
- B、C、D 互相不碰對方的檔（見下面的檔案歸屬表）。三包都會碰到的共用檔只有 A2 建好的那些，B、C、D **只讀不改**；要改請回報 QR-B，由 A 那一張或後續小 PR 處理。
- 上線順序：A、B、C、D、E、E2 全部合進 dev、F 定案後，由 terry 執行 SQL，再發 dev → master 的上線 PR。上線前側欄的「活動」入口先不顯示（見 B 的任務 1）。

### 路由

| 路徑 | 畫面 | 包 | 要登入 |
|---|---|---|---|
| `/events` | E1 活動清單 | B | 教練團隊成員 |
| `/events/new` | E2 建立活動（含 E2a 題目編輯） | B | 同上 |
| `/events/[eventId]/edit` | E2 編輯活動 | B | 同上 |
| `/events/[eventId]` | E8、E8a、E8b、E8c 名單 | D | 同上 |
| `/events/[eventId]/export` | 匯出（route handler，回傳檔案） | D | 同上 |
| `/settings/payment` | E3 收款帳號 | B | 成員可看、Owner 可改 |
| `/[tenantSlug]` | E4 公開頁多一個「活動」區塊 | C | 不用 |
| `/[tenantSlug]/events/[code]` | E5 活動頁＋報名表單、E7 查詢我的報名 | C | 不用 |
| `/[tenantSlug]/events/[code]/s/[token]` | E6 報名結果頁 | C | 不用 |
| `/calendar` | E9、E9b | E、E2 | 教練團隊成員 |

- `src/middleware.ts` 的保護清單要加 `/events`（B 做）。**注意現有清單是用開頭比對**，`/events` 會連帶把 slug 以 `events` 開頭的教練公開頁當成要登入——新加的這一條請寫成「等於 `/events` 或以 `/events/` 開頭」。現有其他條目有同樣的問題，這次不動，列在「發現但不在這次範圍」。
- 公開的三條路徑都在 `[tenantSlug]` 底下，不在保護清單內，不必改 middleware。

### 檔案歸屬（可碰／不可碰）

| 檔案或資料夾 | 歸屬 | 其他包 |
|---|---|---|
| `supabase/migrations/20261202100000_event_signup.sql`、`…100100_event_signup_cron.sql` | A1 | 不可碰 |
| `src/lib/supabase/types.ts` | A1 | 不可碰（缺型別回報 QR-B） |
| `tests/integration/event-signup-*.test.ts`、`tests/integration/helpers/` | A1 | 不可碰 |
| `src/lib/events/**`、`src/lib/notify-event.ts`、`src/lib/notification-events.ts` | A2 | 只讀；可以 import |
| `tests/unit/events/**`（A2 的單元測試） | A2 | 各包自己的測試放 `tests/unit/events-<包>/` |
| `src/app/(tenant)/events/page.tsx`、`loading.tsx`、`actions.ts`、`new/**`、`[eventId]/edit/**`、`src/app/(tenant)/events/_components/**`（活動表單、題目編輯） | B | 不可碰 |
| `src/app/(tenant)/settings/payment/**` | B | 不可碰 |
| `src/app/(tenant)/sidebar-nav.tsx`、`src/middleware.ts`、四份 `SETTINGS_NAV_ITEMS`（`settings/profile/page.tsx`、`settings/notifications/page.tsx`、`calendar/availability/page.tsx`、`calendar/rules/page.tsx`） | B | 不可碰 |
| `src/app/(tenant)/events/[eventId]/page.tsx`、`loading.tsx`、`roster-actions.ts`、`export/route.ts`、`[eventId]/_components/**` | D | 不可碰 |
| `src/app/[tenantSlug]/events/**` | C | 不可碰 |
| `src/app/[tenantSlug]/page.tsx`（只加「活動」區塊） | C | 不可碰 |
| `src/app/(tenant)/calendar/**` | E（`week-grid.tsx` 與排法）、之後 E2 | B、C、D 不可碰 |
| `src/app/book/**`、`src/app/api/public/**`、`src/lib/public-slots.ts`、`src/lib/booking-rpc-errors.ts` | F | 其他包不可碰 |
| `README.md` 的路由表 | 各包各加自己的列；衝突用 merge 解 | — |
| `tests/tutorials/routes.ts`、`routes.coverage.mjs` | 各包各加自己的路由（兩份同步） | — |

B 與 D 都在 `src/app/(tenant)/events/` 底下：B 擁有清單、新增、編輯；D 擁有 `[eventId]` 那一頁本身。E1 清單每張卡要連到 D 的名單頁（只是一個連結），不 import 對方的元件。

---

## 資料庫什麼時候執行（司令問的）

**結論：A 檔（`20261202100000_event_signup.sql`）可以提前由 terry 執行，舊程式不受影響；cron 那一句（`…100100_event_signup_cron.sql`）等上線才執行。**

A 檔對既有物件的接觸點（逐條）：

| 接觸點 | 內容 | 對舊程式的影響 |
|---|---|---|
| 新表、新函式、新 trigger、新存取規則 | 全部掛在四張新表上 | 無。舊程式不知道這些名字。已查過現有 migration，`events`、`event_questions`、`event_signups`、`tenant_payment_settings` 與所有新函式名稱都沒有被用過（現有的是 `unavailable_events`，名字不同） |
| 新表指向 `tenants` 的外鍵（刪教練團隊時連帶刪除） | 刪教練團隊時多帶走四張新表的資料 | 要確認「刪教練團隊」不會因此失敗——草稿原本有一條外鍵會擋住，已要求改掉，並在本機模擬庫驗證 |
| 新表指向 `auth.users` 的外鍵（誰建立、誰按已收款、誰登記退款、誰改收款帳號） | — | 草稿原本沒寫刪除時怎麼辦，會讓「刪除建立過活動的使用者帳號」失敗；已要求改成「帳號刪除時這些欄位清空」，並在本機模擬庫驗證 |
| 用到的既有函式 | `set_updated_at`、`is_platform_admin`、`current_user_tenant_ids`、`current_user_owner_tenant_ids` | 只是呼叫，不修改 |
| 對既有表加 trigger、存取規則、權限 | **沒有** | — |
| `event_daily_cleanup()` 這支函式 | A 檔只建立函式，**不排程** | 沒有人呼叫它就什麼都不會發生 |

cron 檔（等上線）：把現有每日工作 `cleanup-cron-history` 同名重排，多呼叫 `event_daily_cleanup()`。這是唯一動到既有東西的地方；「一個工作放兩句指令」沒有實測。提前執行沒有好處（上線前沒有真的活動要整理），所以留到上線。

F 的 SQL（擋時段）：一定等上線，而且要先過影響清單。

**提前執行 A 檔之後要注意的一件事：** 整合測試與實機測試會在正式庫建立測試用的活動與報名。測試都用自己建立的測試教練團隊，結束時刪掉團隊就會連帶清乾淨；公開頁只列出該教練團隊自己的活動，所以真實的教練與學員看不到測試資料。

→ 這一題要 terry 決定，見最後的「要 terry 決定的」P1。

---

## 共用介面

### A2：`src/lib/events/`（B、C、D、E2 都 import 這裡，不各寫一份）

| 檔 | 匯出 | 用途 |
|---|---|---|
| `event-terms.ts` | `EVENT_STATUS_LABEL`、`SIGNUP_STATUS_LABEL_TENANT`、`SIGNUP_STATUS_LABEL_PUBLIC`、`REFUND_STATE_LABEL_TENANT`、`REFUND_STATE_LABEL_PUBLIC`、`PAYMENT_METHOD_LABEL`、`QUESTION_KIND_LABEL`、`HOLD_HOURS_OPTIONS`（2、6、12、24、48、72） | 規格 §3 的畫面用語，教練端與報名者端各一套 |
| `event-rpc-errors.ts` | `EVENT_RPC_ERROR_MESSAGE`、`toEventAppError(error, ctx?)` | 規格 §9.3 的對照＋A1 新增的代碼。寫法照 `src/lib/booking-rpc-errors.ts`。`ctx` 用來帶數字（「這場活動一次最多報 N 人」） |
| `event-status.ts` | `effectiveSignupStatus(signup, now)`（待付款而期限已過→逾期釋出）、`eventDisplayState(event, seatsTaken, hasWaitlist, now)`（開放／額滿可候補／額滿／截止／已結束／已取消／停止報名）、`signupCode(prefix, no)`、`noRefundDeadline(startAt, days)`、`purgeDate(event)`、`isInNoRefundWindow(event, now)` | 所有「不存進資料庫、算出來的顯示」。日期一律用 `src/lib/taipei-time` |
| `refund-text.ts` | `defaultRefundNote(paymentMethod)`、`refundRuleSentence(startAt, days)` | 規格 §5.9 的預設文字與第 1 條的固定句型 |
| `questions.ts` | `QuestionSchema`（zod，九種題型的設定）、`buildAnswersSchema(questions)`（依題目產生回答的檢查）、`formatAnswer(question, value)`（名單與匯出顯示用，多選用「、」） | 題目與回答的格式。伺服器端仍以資料庫函式的檢查為準，這裡是讓畫面能在送出前就指出哪一題不對 |
| `phone.ts` | `normalizeTwMobile(input)`、`TW_MOBILE_RE` | 電話正規化，與資料庫函式同一條規則 |
| `queries.ts` | `listTenantEvents`、`getTenantEvent`、`getPublicEventByCode(tenantId, code)`、`listPublicOpenEvents(tenantId)`、`getTenantPaymentSettings`、`listEventSignups(eventId)` | 讀取。公開端的兩支用後端身分的連線、只選公開欄位（**不含**帶活動的教練、通知開關、統計）；回傳型別明確列欄位，不用 `select('*')`。任何一支失敗就丟錯，不回空陣列 |

每一支都要有單元測試（`tests/unit/events/`），特別是 `event-status.ts` 的臨界值（Review Focus 1）。

### A2：通知

- `src/lib/notification-events.ts` 加四個事件，都是 `audience: ['tenant']`、`kind: 'event'`、`configurable: false`：`event_transfer_reported`、`event_full`、`event_seat_freed`、`event_new_signup`。（`event_new_signup` 的開關在每場活動上，不在通知偏好頁，所以這裡也是不可設定。）同步更新 `tests/unit/notification-events.test.ts`。
- `src/lib/notify-event.ts`：`notifyEventTransferReported(args)`、`notifyEventFull(args)`、`notifyEventSeatFreed(args)`、`notifyEventNewSignup(args)`。寫法照 `src/lib/notify-booking.ts`：後端身分的連線、外層 try/catch 只記錄不往外丟、對每個收件人呼叫 `pushToUser`。收件人＝這場活動帶活動的教練＋Owner（去掉重複、只算在職的）。連結一律是 `/events/<eventId>`。
- 呼叫端一律 `void notifyXxx(...)`，不等結果；通知失敗不影響已成立的動作。
- 教練端通知頁 `src/app/(tenant)/notifications/page.tsx` 的分頁是用事件名稱開頭分類的，`event_` 開頭會落在「系統」。要不要多一個「活動」分頁：這次先不加（B2.1，沒有示意圖），列在「發現但不在這次範圍」。

### E → E2：活動怎麼接進新的週檢視

QR-D 那一張（E）做的是現有時段的重排。已請 QR-D：排法的計算做成不含畫面、吃「通用項目」的函式；順位留三級；最上面一列與「+N」清單這一張就做好；週檢視元件留一個活動清單的輸入。**以 E 合併後的實際介面為準**（Draft PR #54）。司令 2026-12-02 轉述 QR-D 的介面：週檢視元件接活動時傳 `events` 與 `renderEvent` 兩個輸入；活動的型別 `WeekGridEvent` 目前只有 `id`、`startAt`、`endAt`、`title`。下面 `EventDisplay` 多出來的欄位（狀態、帶活動的教練、人數、候補、待核對）由 E2 擴充 `WeekGridEvent` 或用 `renderEvent` 自己帶進去，做法由 E2 依 #54 合併後的程式決定：

```ts
// 排法函式吃的通用項目（E 定義）
type CalendarItem = { id: string; startAt: string; endAt: string; rank: number }
// rank：0＝活動；1＝自己的時段且有預約；2＝自己的時段；3＝其他教練的時段

// E2 傳給三個檢視的活動資料（E2 定義在 calendar 資料夾）
type EventDisplay = {
  id: string
  title: string
  startAt: string
  endAt: string
  status: 'open' | 'closed'
  hostLabels: string[]      // 帶活動的教練的顯示名稱
  isOwnHost: boolean        // 目前登入的人是不是帶活動的教練
  seatsTaken: number
  capacity: number
  waitlistCount: number
  toVerifyCount: number     // 待核對幾筆
}

// 時段多一個欄位（F 定案後才有值；之前一律 null）
type SlotDisplay = { /* 現有欄位 */ blockedByEventTitle: string | null }
```

- 行事曆只顯示「開放報名」「停止報名」的活動；草稿與已取消的不顯示。
- 只顯示「檢視成員」篩選到的教練所帶的活動；Owner 看全部成員時看到全部活動。
- 活動的統計（已佔名額、候補、待核對）在 `page.tsx` 一次查好，不在對話框打開時才查。

---

## 任務

### Task A1：資料庫（進行中，`feat/event-signup-db`）

- [ ] 把兩份草稿搬成 `supabase/migrations/20261202100000_event_signup.sql`（可提前執行）與 `20261202100100_event_signup_cron.sql`（上線才執行）；刪掉 `docs/superpowers/plans/sql-drafts/` 裡的兩份並更新該資料夾的 README。
- [ ] 補完規格 §9.2 只有介面的 7 支：`event_signup_get`、`event_signup_find`、`event_signup_report_transfer`、`event_signup_cancel_self`、`event_signup_set_paid`、`event_signup_tenant_action`、`event_cancel`；另加 `event_signups_refresh`（教練打開名單時把過期的改狀態）、內部的 `event_hold_deadline`。
- [ ] guard：`events` 的更新與刪除、`event_questions` 的寫入（規格 §5.10、Review Focus 10）。
- [ ] 外鍵修正：指向使用者帳號的四個欄位改成帳號刪除時清空；報名對活動的外鍵不可擋住「刪教練團隊」（Review Focus 11）。
- [ ] `src/lib/supabase/types.ts` 補四張表與全部函式。
- [ ] 本機模擬資料庫（PGlite，不連任何真實資料庫）：兩個檔連跑兩次；每支函式每個分支、每條 guard 都有案例。
- [ ] 整合測試 `tests/integration/event-signup-*.test.ts`：先寫好不執行，等 terry 執行 A 檔後才跑。
- [ ] 把新增的錯誤代碼回寫規格 §9.3，新增的函式回寫 §9.2、§19。

**驗證：** 本機模擬庫的檢查腳本全部通過；`npm run typecheck`、`npm run lint`、`npm run format:check`、`npm run test` 全過。

### Task A2：共用基礎（同一張 PR）

- [ ] 「共用介面」一節列的 `src/lib/events/` 七個檔與單元測試。
- [ ] 通知：四個事件、`src/lib/notify-event.ts`、更新 `tests/unit/notification-events.test.ts`。
- [ ] `tests/unit/events/event-rpc-errors.test.ts`：每個代碼都有中文訊息、訊息不含代碼本身、對照不到回通用訊息。

**驗證：** 同 A1。

### Task B：教練端建立與設定（`feat/event-signup-coach-edit`）

示意圖 E1、E2、E2a、E3。

- [ ] 1. 側欄加「活動」（`sidebar-nav.tsx`，Owner 與助教都看得到）；`middleware.ts` 保護清單加 `/events`（寫法見「路由」）。**上線前的保險**：入口用一個常數開關（`src/lib/events/` 由 A2 提供 `EVENTS_ENABLED`，讀環境變數 `NEXT_PUBLIC_EVENTS_ENABLED`）包起來，沒開時側欄不顯示、`/events` 底下的頁面一律 `notFound()`——這樣程式合進 dev、甚至上線到 master 時，資料庫還沒執行也不會有人點進去看到錯誤。C、D、E2 的入口用同一個開關。
- [ ] 2. `/events` 清單（E1）：每場一張卡——名稱、時間、報名 N／上限、候補、待核對、待處理退款、狀態；篩選（進行中／草稿／已結束／已取消，一次選一個）；「新增活動」「複製連結」。空的時候用現有的 `EmptyState`。
- [ ] 3. `/events/new` 與 `/events/[eventId]/edit`（E2）共用一個表單元件：四段（基本資料、名額與候補、費用與付款、報名表單）；「儲存草稿」「開放報名」。
  - 「帶活動的教練」是一行一位的核取方塊清單，樣式照 `calendar/member-filter.tsx`；預設勾自己。
  - 「每筆最多幾人」是數字欄位，不可超過名額上限，超過時欄位下方顯示原因、不能儲存。
  - 保留時數的選項來自 `HOLD_HOURS_OPTIONS`。
  - 取消與退費說明：預設文字來自 `refund-text.ts`；免費活動不顯示這一欄；現場付款換成另一段預設文字。
  - 已有人報名時：費用、付款方式、幾天內不退費鎖住，旁邊寫原因；改時間前跳出提醒「系統不會通知已報名的人，請自行聯絡」＋「複製全部電話」。
  - 轉帳的活動而還沒設定收款帳號：「開放報名」被擋，顯示訊息並連到 `/settings/payment`（助教看到的是「請負責人先設定」）。
  - 教練沒有填 LINE（`tenants.contact_line_id`）時顯示提醒，不擋。
- [ ] 4. 題目編輯（E2a）：九種題型、必填開關、說明文字、選項增刪與排序、單選與多選的「其他」、線性刻度的最小最大與兩端文字；每種題型的預覽。已有人報名時題型鎖住、刪除改成「停用」。
- [ ] 5. `/settings/payment`（E3）：Owner 可改、助教唯讀；四份 `SETTINGS_NAV_ITEMS` 各加一項（四份是各自複製的，這次照舊各改一次，不順手重構）。
- [ ] 6. 開放報名、停止報名、重新開放、刪除草稿的動作（取消活動在 D）。
- [ ] 7. 寫入活動或題目後 `revalidatePath('/events')` 與公開頁（`revalidatePath('/[tenantSlug]', 'page')`）。

**測試：** 表單的檢查（zod）與鎖欄位邏輯的單元測試；`tests/e2e/event-signup-coach.spec.ts`（會寫資料，照 `tests/e2e/bfv2-fixture.ts` 的做法自己建團隊、結束清掉；**不可**加進正式站自動跑的白名單）。

**要 terry 實機看的：** 手機與電腦各建一場轉帳的活動（9 種題型各加一題）；沒設收款帳號時開放報名被擋；助教登入看得到活動、看得到收款帳號但不能改；有人報名後回來編輯，鎖住的欄位與提醒；複製連結貼到無痕視窗打得開。

### Task C：公開端（`feat/event-signup-public`）

示意圖 E4、E5、E6、E7。

- [ ] 1. 公開頁（E4）：`[tenantSlug]/page.tsx` 多一個「活動」區塊，列出開放報名與停止報名、還沒結束的活動；沒有活動時整個區塊不顯示；讀取失敗時顯示「目前無法取得資料」，**不可**當成沒有活動。
- [ ] 2. 活動頁（E5）`/[tenantSlug]/events/[code]`：活動資訊、取消與退費說明、報名表單（姓名、電話、人數、教練的題目）。各種狀態照規格 §7 的表逐列做：找不到、已取消、截止、額滿可候補、額滿、資料已刪除。
  - 人數：上限 5 以下是一排按鈕，超過 5 改下拉選單；上限 1 時不顯示。
  - 多選題是一行一個的核取方塊（方塊＋文字，沒有外框）。
  - 表單有一個給機器填的隱藏欄位，有值就當作成功但不寫入。
- [ ] 3. 送出報名的伺服器動作：輸入檢查 → 算來源雜湊 → 後端身分呼叫 `event_signup_create`（`p_allow_waitlist` 第一次傳否）。回 `EVENT_FULL_CAN_WAITLIST` 時留在表單、內容保留，顯示「剛剛額滿了，要改排候補嗎？」＋「排候補」鈕，按了才傳是。成功後導到結果頁。成功後視情況 `void` 發通知：有開「有新報名時通知我」→ 新報名；這一筆讓活動額滿 → 活動額滿。
  - 來源雜湊：連線位址＋活動＋一個只有伺服器知道的密鑰，做不可還原的雜湊。密鑰是新的環境變數（見「要 terry 決定的」P3）；沒有設定時**擋住送出**並顯示通用錯誤，不可用空字串頂替。
- [ ] 4. 結果頁（E6）`/s/[token]`：呼叫 `event_signup_get`。各版本照示意圖：轉帳（收款帳號、金額、「轉帳備註請寫：B07」、保留到什麼時候、末 5 碼欄位）、現場付款、免費、候補（第 N 順位）、待核對（可改末 5 碼）、已收款、逾期釋出、已取消（原因與退款紀錄）、活動取消、活動時間已更改。頁面設定不被搜尋引擎收錄、不快取。
- [ ] 5. 填與改末 5 碼（`event_signup_report_transfer`）；第一次填時 `void` 發「有人填了末 5 碼」。
- [ ] 6. 自己取消（`event_signup_cancel_self`）：先確認；空出名額而且有人候補時 `void` 發「活動有空位」。已付款的不顯示取消鈕，顯示「要取消請聯絡教練」＋LINE。
- [ ] 7. 查詢我的報名（E7）：手機＋姓名 → `event_signup_find` → 導到結果頁；找不到一律顯示同一句，不透露是哪一個不對。
- [ ] 8. 「複製」（帳號、報名編號、連結）：全站目前沒有複製到剪貼簿的先例，做成一個小的共用元件放 `src/components/`，B、D 也會用——**由 C 建立，B、D 等 C 合併後改用；之前各自先用最簡單的寫法**。（若司令希望避免三包各寫一次，可改由 A2 先建。）

**測試：** 表單檢查與各狀態顯示邏輯的單元測試；伺服器動作的單元測試（先檢查輸入、再建後端連線的順序，照 `tests/unit/platform-pages-require-admin.test.ts` 的做法）；`tests/e2e/event-signup-public.spec.ts`（會寫資料，不進正式站白名單）。

**要 terry 實機看的：** 手機無痕視窗從公開頁走完一次轉帳報名到填末 5 碼；重新整理結果頁內容還在；把連結貼到另一支手機打得開；故意填錯每一種題型；額滿後排候補；兩支手機同時搶最後一個名額；用手機＋姓名查回來；看網頁原始碼找不到收款帳號（候補與活動頁）。

### Task D：名單與對帳（`feat/event-signup-roster`）

示意圖 E8、E8a、E8b、E8c。

- [ ] 1. `/events/[eventId]`：進頁面先呼叫 `event_signups_refresh`，再讀名單。上方統計（正式報名人數／上限、候補、待核對、待處理退款、已收金額）。讀取失敗顯示錯誤，不可顯示 0。
- [ ] 2. 卡片檢視（E8）：正式報名、候補、已取消三區；每筆的動作鈕照規格 §5.8 的表（哪個狀態能按哪些）。狀態顯示一律經 `effectiveSignupStatus`。
- [ ] 3. 候補（E8a）：「目前空出 N 個名額」、依順位；「轉成正式報名」；超過名額時先問（資料庫回 `OVER_CAPACITY` → 確認後帶強制再送）。「恢復報名」同樣處理。
- [ ] 4. 核對收款：「已收款」「取消已收款」「請他重填末 5 碼」。
- [ ] 5. 取消報名（E8c）：必填原因、提示「報名者看得到這段原因」、提示在不在不退費期限內（`isInNoRefundWindow`）；取消後空出名額而且有人候補時 `void` 發通知。
- [ ] 6. 登記退款：「已退款」「不退款」「改回待處理」。
- [ ] 7. 表格檢視（E8b）：欄位照規格 §5.11；篩選（全部／正式報名／候補／已取消，一次選一個）；點欄位標題排序；手機左右捲動。`src/components/ui` 目前沒有表格元件——用原生 `<table>` 加現有的樣式寫在 D 自己的資料夾，不新增共用元件。
- [ ] 8. 匯出 `/events/[eventId]/export`：route handler，檢查登入與教練團隊 → `event_signups_refresh` → 產生 CSV（開頭加 BOM、電話保留開頭的 0、開頭是 `=` `+` `-` `@` 的前面加單引號、多選用「、」、停用的題目也匯出、檔名 `〈活動名稱〉-報名名單-〈日期〉.csv` 要處理中文檔名的標頭）。產生 CSV 的函式做成純函式放 D 的資料夾並寫單元測試。查詢失敗回錯誤，不回空檔。
- [ ] 9. 「複製全部電話」（正式報名一顆、候補一顆）。
- [ ] 10. 停止報名、重新開放、取消活動（`event_cancel`，必填原因、提醒「系統不會通知報名者，請自行聯絡」＋複製全部電話）。
- [ ] 11. 90 天刪除前 14 天起的提醒條（`purgeDate`）；已刪除後顯示留下的統計。

**測試：** CSV 純函式的單元測試（Review Focus 9 每一項）；動作鈕顯示邏輯的單元測試（狀態 × 動作的表）；`tests/e2e/event-signup-roster.spec.ts`（會寫資料，不進正式站白名單）。

**要 terry 實機看的：** 手機上對一筆待核對按已收款再取消；取消一筆已收款的報名並登記退款；候補轉正（含超過名額的確認）；匯出的檔用 Excel 與 Google 試算表各開一次（中文、電話的 0、多選、公式開頭）；取消整場活動後回到報名者的結果頁看顯示。

### Task E：行事曆週檢視重做（QR-D，已派）

規格 §13.2、§13.3。不在這份計畫細列。

### Task E2：活動接進行事曆（`feat/event-signup-calendar`，等 A 與 E 合併）

示意圖 E9、E9b。

- [x] 1. `calendar/page.tsx` 查這段期間的活動與統計，組成 `EventDisplay[]`，經 `calendar-panel.tsx` 傳給三個檢視。查詢失敗時整頁顯示錯誤，不可只是少了活動。（實際做法：讀取失敗時時段照常顯示、畫面上方另外提示「活動讀不到」，不當成沒有活動——`load-calendar-events.ts`）
- [x] 2. 週檢視：活動方塊（rank 0）、跨午夜切兩段、滿 24 小時放最上面一列。
- [x] 3. 活動對話框（新檔，樣式照 `slot-popover.tsx`）：名稱、時間、帶活動的教練、狀態、報名 N／上限、候補與待核對、「看名單」「編輯活動」；沒有「刪除」。「+N」清單裡的活動列點了開這個對話框。
- [x] 4. 列表檢視多一列活動；月檢視有活動的那天多一個標記。
- [x] 4a. #54 的「+N」清單裡，時段狀態的小標（可預約、待確認、已預約、已取消的文字與顏色）跟 `list-view.tsx` 各有一份。E2 會改 `list-view.tsx`，**順手把這兩份合併成一份共用的**（放在行事曆資料夾），兩邊都改用它；合併前後畫面不可有差異，用現有的 `list-view-time.test.tsx` 與週檢視的測試守住。
- [x] 5. 被擋的時段標「活動期間不開放預約」（`blockedByEventTitle`，`calendar-events.ts` 的 `slotBlockingEventTitle` 用 `slotBlockedByEvent` 算）。2026-12-03 跟 F 的畫面一張一起做：週檢視（斜線灰底＋「不開放預約」；有預約的加 ⚠）、時段視窗的兩種說明、列表與「+N」的「不開放預約」小標與 ⚠（判斷共用 `slot-status-badge.ts` 的 `slotEventBlock`）；月檢視不改。已取消的時段不標。
- [x] 6. （已改歸 B，2026-12-02 司令派工）建立或改活動時間時列出撞到的預約（E9 下半）：由 B 的活動表單做一支唯讀查詢，只提醒不擋，不碰 F 的檔。「什麼算撞到」一律用共用基礎的 `src/lib/events/slot-blocking.ts`（`slotBlockedByEvent`、`timeRangesOverlap`、`CONFLICTING_BOOKING_STATUSES`），F 的資料庫函式照同一條規則寫。

**測試：** 更新 `list-view-time.test.tsx`、`month-view-time.test.tsx` 加活動案例；週檢視的活動案例（三個時區）；實機測試用 E 那一張定下的 `data-testid`。

**要 terry 實機看的：** 規格 §13.3 人工實測那一列，加上活動。

### Task F：擋時段

見 `docs/superpowers/plans/2026-12-02-event-signup-slot-blocking-impact.md`。terry 同意做法二，分兩張做：

- [x] 1. 資料庫與基礎（`20261204100000_event_slot_blocking.sql`、`20261204100100_event_signup_followups.sql`、`src/lib/events/slot-blocking.ts`、錯誤訊息 `SLOT_EVENT_BLOCKED`、活動寫入後清公開時段快取）。
- [x] 2. 畫面（`feat/event-slot-blocking-ui`，2026-12-03；示意圖 https://claude.ai/artifact/9EuxZhA7XGTHkBqJ947hu8 terry 已同意）：
  - 預約確認頁被擋時顯示卡片「這個時間不能預約」，不顯示表單（呼叫 `slot_blocked_by_event`；資料庫還沒有這支函式時當成沒被擋，其他讀取錯誤擋下）。
  - 行事曆被擋時段的標示（見 Task E2 第 5 項）。
  - 新增時段撞到自己帶的活動：時段照樣新增，視窗不關、顯示提醒，按「知道了」才關（`createSlotAction` 回傳 `blockingEventTitle`；查活動失敗不影響新增）。重複規則產生的時段不提醒。
  - 單一場活動的已佔名額（名單頁、編輯頁、儲存活動）改用 `event_seats_taken_for_member`；活動清單與行事曆仍在程式加總。
- **SQL 執行順序**：`20261204100100` 要在新程式部署之前（新程式會呼叫 `event_seats_taken_for_member`）；`20261204100000` 在部署成功之後（新程式在它執行前把「沒有這支函式」當成沒被擋）。見上線檢查表 Ⓓ、Ⓔ。
- **已知的小限制**：見規格 §13.1 最後一段（時段跨過顯示範圍最後一天午夜；已預約本人先看到「你已預約」）。

---

## 測試怎麼跑

| 種類 | 指令 | 什麼時候可以跑 | 注意 |
|---|---|---|---|
| 型別、排版、lint、單元測試 | `npm run typecheck`、`npm run format:check`、`npm run lint`、`npm run test` | 隨時；CI 每張 PR 都跑 | 這四個全過才可以回報完成 |
| 本機模擬資料庫（A1） | 暫存資料夾的檢查腳本 | 隨時 | 不連任何真實資料庫。要不要把它收進專案變成 CI 會跑的測試，見 P5 |
| 整合測試 | `npm run test:integration -- tests/integration/event-signup` | **terry 執行 A 檔之後**，並先向司令登記席位 | 連的是正式資料庫，會寫入測試資料；不可與別人的整合測試或實機測試同時跑（登入有頻率上限） |
| 實機測試（會寫資料的） | `npx playwright test tests/e2e/event-signup-*.spec.ts` | 同上，而且要本機起網站（`E2E_BASE_URL` 預設 `http://localhost:3000`）、`NEXT_PUBLIC_EVENTS_ENABLED` 打開 | 不可加進 `.github/workflows/e2e.yml` 的白名單（那是對正式站跑的） |

A 檔還沒執行之前，B、C、D 的「完成」＝四個靜態檢查全過＋單元測試＋對照示意圖自查；整合與實機測試列為「待資料庫執行後補跑」，回報時要明講還沒跑，不可寫成通過。

---

## 規則 × 入口

以規格 §15.1、§15.2 的兩張表為準，每一格實作時要有對應的測試。各包的負責範圍：A1 負責所有「擋」的格子（資料庫），B、C、D 負責「藏」「顯」的格子與把資料庫的拒絕轉成正確的畫面訊息。各包回報時附上自己那幾欄逐格打勾的結果。

---

## 要 terry 決定的

| # | 題目 | 選項 | 建議 |
|---|---|---|---|
| P1 ★ | A 檔要不要提前執行 | (1) 提前執行（A 的 PR 合進 dev 後）：B、C、D 做完就能跑整合與實機測試；舊程式不受影響（接觸點見上面的表）<br>(2) 等上線才執行：B、C、D 上線前都只有靜態檢查與單元測試，真正的測試全部擠在上線當天 | **(1)** |
| P2 | 「查詢我的報名」要不要限制次數 | (1) 加一張小表記錄查詢次數（同一來源對同一場活動 10 分鐘 5 次），每日整理時順便清掉舊紀錄——**多一張表，要你同意**<br>(2) 不限制：知道對方手機與姓名的人本來就查得到（Q4 你已接受），差別只在能不能用程式大量亂試 | **(1)**；司令 2026-12-02 指示：terry 回答前先照 (1) 寫進資料庫檔（獨立一段，不同意時整段拿掉） |
| P3 ★ | 來源雜湊要用的密鑰 | (1) 新增一個環境變數 `SIGNUP_HASH_SALT`，你要到 Vercel 設定一串隨機字（我提供產生的指令）；沒設定時報名會被擋下<br>(2) 沿用現有的排程密鑰 `CRON_SECRET`：不用多設定，但一把密鑰兩個用途，之後換排程密鑰時，當下的次數限制會歸零（影響很小） | **(2)**，少一件要你做的事 |
| P4 ★ | 擋時段的做法 | 見影響清單 | 見影響清單 |
| P5 | 要不要把本機模擬資料庫（PGlite）加進專案的開發用套件 | (1) 加：資料庫函式的測試每張 PR 都會自動跑，不用連正式庫<br>(2) 不加：維持只有連正式庫的整合測試 | **(1)**；只是開發用套件，不會進到正式站 |

## 發現但不在這次範圍（不順手改）

1. `src/middleware.ts` 的保護清單用開頭比對，slug 以 `packages`、`settings` 等開頭的教練公開頁會被當成要登入。這次只把新加的 `/events` 寫對。
2. 教練團隊的 slug 沒有保留字清單，理論上可以取名 `events`、`dashboard`（會被同名的固定路徑蓋掉）。
3. 四份 `SETTINGS_NAV_ITEMS` 是複製貼上的，加一個分頁要改四個檔。
4. 教練端通知頁的分頁用事件名稱開頭分類，活動的通知會落在「系統」。
5. `tests/e2e/coach.spec.ts` 找時段的寫法在現有畫面對不到、找不到時直接算通過（QR-D 發現，會在行事曆那一張處理）。
6. 現有的「不可用事件」只在教練新增時段時檢查（而且教練沒套用作息範本時完全不檢查），不擋學員預約——跟「活動擋時段」是兩件事，這次不動。
