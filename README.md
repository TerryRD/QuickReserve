# QuickReserve — B2B2C 預約系統 SaaS

一個多租戶預約 SaaS 平台，給服務提供者（教練、顧問等）管理可預約時段、開放給自己的客戶預約。

> 舊版的 ASP.NET Core + Vue 原型已移除；如需查閱，可從 git 歷史中找回 `legacy/` 目錄。

---

## 技術堆疊

| 層 | 技術 |
|----|------|
| 框架 | Next.js 15（App Router、RSC、Server Actions） |
| 語言 | TypeScript (strict) |
| UI | Tailwind CSS + shadcn/ui (base-ui) |
| 表單 | React Hook Form + Zod |
| Server Action | `next-safe-action`（統一錯誤處理） |
| 資料庫 | Supabase PostgreSQL（RLS、GIST EXCLUDE、RPC） |
| 認證 | Supabase Auth |
| 通知 | Web Push（VAPID）+ Service Worker |
| 排程 | Vercel Cron 2 支（materialize-recurring、weekly-summary）＋ Supabase pg_cron 3 支（checkin-reminder、auto-cancel-group-class、cleanup-cron-history；見「排程架構」） |
| 部署 | Vercel（只部署 `master` 的 Production，沒有預覽站；分支流程見「部署與分支流程」） |
| 測試 | Vitest（unit + integration with live Supabase） |

---

## 三層使用者

| 角色 | 進入方式 | 可做什麼 |
|------|---------|---------|
| **平台管理員** | SQL 加入 `platform_admins` 表 | 看所有租戶 / 暫停啟用 / 邀請新教練 / 平台儀表板 |
| **教練 Owner** | 平台管理員邀請 | 管理服務、行事曆、預約、邀請助教、看助教行事曆 |
| **教練 Staff（助教）** | Owner 邀請 | 管理自己的行事曆與預約 |
| **學員 (Customer)** | 自行註冊 | 透過 `/[tenantSlug]` 預約教練、看自己的預約 |

---

## 路由地圖

```
/                              首頁（依角色 redirect）
/login, /signup, /callback     Auth
/invite/[token]                邀請接受流程

(platform) — 平台管理員（每一頁都自己先驗平台管理員身分，不只靠版面）
  /platform/dashboard          統計儀表板（6 KpiCard）
  /platform/tenants            租戶管理（邀請 / 暫停 / 啟用）
  /platform/tenants/[id]       單一租戶 drill-in
  /platform/bookings           全平台預約唯讀檢視
  /platform/account            個人帳號設定（姓名 / 密碼 / Email）

(tenant) — 教練後台
  /dashboard                   儀表板（黑底 hero + 4 KPI + today timeline + pending column：待處理的請假申請 + 待確認預約）
  /calendar                    行事曆 ?view=week|list|month + slot popover（學員名單、代改期、成班狀況、關閉時段）
  /calendar?member=<id>        Owner 檢視他人行事曆
  /calendar/availability       作息模板 + 不可用事件 + materialize 預覽（S3）
  /calendar/rules              重複規則管理（4 種類型 + 結束條件）
  /services                    服務項目管理 ?tab=all|1on1|group
  /bookings                    預約管理 ?status=all|pending|confirmed|leave|completed|no_show|cancelled（確認 / 拒絕 / 取消 / 代改期 / 處理請假）
  /bookings/[bookingId]        預約明細（取消紀錄 + 請假申請與處理 + 歷程；學員臨時取消只在這頁，Owner 限定）（P1、P2）
  /bookings/[bookingId]/reschedule  教練代改期（選同服務、未開課、有名額的時段，可含其他成員的時段；原因必填）（P2）
  /customers                   學員管理（搜尋 + 篩選 + 詳情 drawer）
  /staff                       助教管理（Owner 限定）
  /notifications               通知清單 ?tab=all|bookings|packages|system（標題 + 內文 + 連結；側欄「通知」顯示未讀數）
  /settings/profile            租戶資料 6 sections + sticky save bar（Owner 限定）
  /settings/notifications      通知偏好 — 推播的事件開關（channels.web_push）+ 勿擾時段（與學員端共用表單）
  /settings/account            個人帳號設定（姓名 / 密碼 / Email）— Owner & Staff
  /packages                    課堂管理 ?tab=all|1on1|group|draft（按服務分組）（S4）
  /packages/pending            購買申請（審核中）佇列 + 4 KpiCard（S4）
  /events                      活動清單 ?tab=active|draft|ended|cancelled（上線開關 NEXT_PUBLIC_EVENTS_ENABLED 沒開時找不到頁面）
  /events/new                  新增活動（基本資料、名額與候補、費用與付款、報名表單題目）
  /events/[eventId]            活動名單與對帳（卡片 / 表格 ?view=cards|table、篩選 ?filter=all|active|waitlist|cancelled、核對收款、候補轉正、取消與登記退款、停止報名、取消活動）
  /events/[eventId]/export     名單匯出 CSV（route handler；帶同一個 ?filter；要登入且是教練團隊成員，不快取）
  /events/[eventId]/edit       編輯活動（有人報名後鎖住費用、付款方式、不退費天數；儲存前提醒撞到的預約）
  /settings/payment            收款帳號（Owner 可改、助教唯讀；同一個上線開關）

(customer) — 學員後台
  /my-bookings                 我的預約 + 4 KpiCard + DateStrip 群組 + 改期 link
  /my-bookings/[bookingId]     預約明細（取消紀錄 + 請假申請 + 歷程；送出 / 撤回請假申請）（P1、P2）
  /account                     個人帳號設定（姓名 / 密碼 / Email）
  /account/notifications       通知偏好（學員端；與 /settings/notifications 共用表單與儲存，存同一份設定）
  /my-notifications            通知清單（學員端；頁首鈴鐺點開先列最近 5 則，「看全部通知」進這頁）

[tenantSlug] — 公開預約頁
  /[slug]                      教練介紹 + hero meta + bio + video + gallery + services + slot picker
  /[slug]?reschedule=<id>      改期模式（黃色 banner + 選新時段後原預約自動取消）
  /book/[slotId]               預約確認頁 + 剩餘堂數 radio cards
  /[slug]/packages             購買堂數（N 堂課瀏覽）+ POPULAR pill + in-card 申請（S4）
  /[slug]/purchases            購課紀錄（學員看自己的剩餘堂數）（S4）
  /[slug]/events/[code]        活動頁＋報名表單＋查詢我的報名（不用登入；NEXT_PUBLIC_EVENTS_ENABLED 沒開時找不到頁面）
  /[slug]/events/[code]/s/[token]  報名結果頁（報名連結；轉帳資訊、填末 5 碼、自己取消；不被搜尋引擎收錄）

API
  /api/cron/materialize-recurring    每日 00:30 UTC+8（90 天滑動視窗）
  /api/cron/weekly-summary           每週日 20:00 UTC+8
  /api/cron/auto-cancel-group-class  每 5 分鐘（由 Supabase pg_cron 驅動；團班人數不足 auto cancel + 退回堂數；沒有要處理的時段時不呼叫）
  /api/cron/checkin-reminder         每分鐘（由 Supabase pg_cron 驅動；沒有要處理的預約時不呼叫）
  /api/push/subscribe                Web Push 訂閱（POST 訂閱、GET 查這台裝置是否屬於目前登入者、DELETE 取消）
```

---

## 開發環境設定

### 先決條件

- Node.js 22（與 CI、Vercel 正式站一致；`package.json` 的 `engines` 固定 22.x）
- npm 10+
- Vercel CLI (`npm i -g vercel`)
- Supabase CLI（已透過 devDependency 提供 `npx supabase`）
- Supabase 雲端 project + Vercel project（兩者已串接 GitHub）

### 第一次設定

```bash
# 1. Clone
git clone https://github.com/TerryRD/QuickReserve.git
cd QuickReserve

# 2. 安裝
npm install

# 3. 連結 Vercel（會問 login → 選 project）
vercel link

# 4. 拉 env vars 到本機
vercel env pull .env.local

# 5. 連結 Supabase
npx supabase login  # 或設 SUPABASE_ACCESS_TOKEN env
npx supabase link --project-ref <your-project-ref>

# 6. 套 migrations（cloud DB 已有，本機僅同步檔案）
npm run db:push
npm run db:types  # 重新產生 TS 型別

# 7. 啟動 dev server
npm run dev      # http://localhost:3000
```

---

## 環境變數

| 變數 | 說明 | 敏感 |
|------|------|------|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL | 否 |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase publishable key | 否 |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase secret key（server-only） | **是** |
| `SUPABASE_PROJECT_REF` | Supabase project ref | 否 |
| `NEXT_PUBLIC_APP_URL` | 應用 base URL | 否 |
| `NEXT_PUBLIC_EVENTS_ENABLED` | 活動報名的上線開關。等於 `true` 才顯示側欄「活動」入口、開放 `/events` 與 `/settings/payment`；沒設時這些頁面一律找不到。建置時決定，改了要重新部署。資料庫執行完活動報名的 SQL 之後才打開 | 否 |
| `CRON_SECRET` | Vercel Cron 認證 token；沒設或是空字串時，所有排程路由一律回 401 | **是** |
| `LOG_LEVEL` | `info` / `debug` / `error` | 否 |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Web Push 公鑰 | 否 |
| `VAPID_PRIVATE_KEY` | Web Push 私鑰 | **是** |
| `VAPID_SUBJECT` | `mailto:` 聯絡信箱 | 否 |
| `SUPABASE_DB_PASSWORD` | Supabase 資料庫密碼（`npm run db:types` 直連 DB 需要；Dashboard → Project Settings → Database） | **是** |

---

## 開發指令

```bash
npm run dev              # 啟動 dev server
npm run build            # 產生 production build
npm run lint             # ESLint
npm run format           # Prettier 寫入
npm run format:check     # Prettier 檢查（CI 用）
npm run typecheck        # TypeScript 檢查
npm run test             # Unit tests (Vitest)
npm run test:db          # 資料庫測試：本機模擬資料庫（PGlite）跑全部 migration 與檢查，不連真實資料庫（見「資料庫測試」）
npm run test:integration # 對 live Supabase 跑整合測試
npm run test:e2e:install # 安裝 E2E 用的瀏覽器到 QuickReserve 專屬資料夾（每台機器第一次、或升級 Playwright 後跑一次）
npm run test:e2e         # 瀏覽器 E2E（Playwright；需先 npm run dev，或用 E2E_BASE_URL 指定網址）
npm run db:push          # 套 migrations 到 cloud
npm run db:diff          # 看 cloud vs local schema diff
npm run db:types         # 從 cloud schema 重新產生 src/lib/supabase/types.ts（需先 `npx supabase login` 並在 .env.local 設 SUPABASE_DB_PASSWORD；script 已自動載入 .env.local。若不想設定，可改用 Supabase MCP 的 generate_typescript_types 工具重生型別）
npm run db:reset         # 重置 cloud DB（小心！）
npm run docs:usage-pdf   # 由 docs/usage-guide.md 重產 docs/usage-guide.pdf（用 E2E 的 Chromium；改了 md 就重跑，PDF 一起 commit）
```

---

## 效能 playbook

### `loading.tsx` 慣例

- 每個 segment 都該有 `loading.tsx`，除非該 segment 是 static prerender（如 `/login`、`/signup`）。
- 一般 dashboard / 列表頁用共用 `<PageSkeleton rows={N} />`，row 數依該頁主視覺區塊抓最像的（dashboard 4、bookings 8 等）。
- 公開頁 `/[tenantSlug]` 用客製 `<PublicPageSkeleton>`，因為版型差異大（hero + service grid + date strip + slot grid）。

### Suspense 切塊使用時機

當下列任一條件成立，把 heavy server query 包進 `<Suspense fallback={...}>`：

- query ≥ 2 表 join 或 limit > 50 筆
- 量測 warm 中位數 > 300ms
- 該區塊可獨立於其他內容渲染（例如：邀請表單不依賴租戶列表）

切塊 pattern（page.tsx）：

```tsx
export default function Page() {
  return (
    <div>
      <Header />  {/* 立即送 */}
      <Suspense fallback={<TableSkeleton rows={5} />}>
        <HeavyDataTable />  {/* async server component */}
      </Suspense>
    </div>
  )
}

async function HeavyDataTable() {
  const data = await heavyQuery()
  return <Table rows={data} />
}
```

### 公開時段 API + 快取邊界

- 公開頁時段查詢透過 `/api/public/slots` Route Handler 拉取，伺服端用 `unstable_cache` 包覆並 tag = `publicSlotsTag(tenantId)`（位於 `src/lib/cache-tags.ts`）。
- Response 帶 `Cache-Control: public, s-maxage=60, stale-while-revalidate=300`，Vercel CDN edge cache 一份。
- 任何寫入 `availability_slots` 的 server action / cron 都必須呼叫 `revalidateTag(publicSlotsTag(tenantId))` 主動失效。
- 教練端 publish 後，學員端最遲 60 秒看到變化（CDN s-maxage 上限）。

### 量測流程

1. production URL，台灣 / Chrome 最新版
2. 連續操作 5 次，第 3、4、5 次中位為 warm hit
3. 寫進 `docs/s2-perf-measurements.md`
4. 超標路徑進 exception 清冊（含原因 + 處理時機）

### useSearchParams 邊界

凡是 client component 用 `useSearchParams()`，呼叫端必須包在 `<Suspense fallback={...}>` 內 — 否則 Next.js 15 PPR / 部分預渲染會悄悄退化。範例：`/[tenantSlug]/page.tsx` 包 `<SlotPicker>`、`/calendar/page.tsx` 包 `<CalendarPanel>`。

### RWD 慣例

- 目標 viewport：375 × 667（iPhone SE）為下限；768 × 1024（iPad mini）為平板分界。
- 行事曆週視圖在 ≤ 640px 自動切換為日視圖（`CalendarPanel` mount effect）。
- 詳細 audit 表：`docs/s2-rwd-audit.md`。

---

## 可用時段（Availability）

教練可選擇性地設定：

### 作息模板（templates）

- 每位 member 可有多個命名模板（「日常作息」「夏季作息」…）
- 每模板含 7 天 × 任意段數的 `start_time`–`end_time`
- 同一時刻只有一個模板「生效」（透過 `availability_template_assignments` 表的 `effective_from` 排序）
- 切換生效 = insert 新一筆 assignment，**不**刪歷史

### 不可用事件（unavailable_events）

- 每位 member 可任意時間區段標記為不可用（看醫生、休假、隨機）
- 與作息模板正交：模板給「日常可上課時段」，event 是「臨時打洞」

### Effective availability

`src/lib/availability.ts` 的 `effectiveAvailability` 純函式：

```
effectiveAvailability(date, template, events) =
  template.windowsFor(weekday)  // 該日 windows
  - events overlapping that day // 集合減法
```

- 無 template → 不限制（current behavior）
- Server actions (`createSlotAction` / `createRecurringRuleAction`) 與 cron `materialize-recurring` 都用此函式過濾
- 公開頁 `/api/public/slots` 不用：slot 是已過濾結果

### 撞 event 的既有 slot

教練建立 event 撞到既有 slot（含 pending/booked）時：
- Event 直接建立、不動 slot
- /calendar 主畫面該 slot 顯示 ⚠ 徽章；SlotPopover 紅黃提示
- 教練自行決定是否取消那些既有預約

---

## N 堂課 / 剩餘堂數模型（S4）

QuickReserve 把「單堂課」與「N 堂課」用同一張表（`customer_purchases`）表達：

- **單堂課** = `classes_total = 1` 的 purchase（class_count=1 package）
- **N 堂課** = `classes_total > 1` 的 purchase（class_count>1 package）

**購買流程：**
1. 學員瀏覽 `/[slug]/packages` 看可購買的 N 堂課
2. 提交申請（自報已付/未付）→ `customer_purchases` row, `approval_status='pending_review'`
3. 教練於 `/packages/pending` 審核：
   - 核准（畫面顯示「已核准」）→ status 變 `confirmed`，`expires_at` = approved_at + `package.expires_in_days * 24h`
   - 拒絕 → status 變 `rejected`，留下 `rejected_reason`
4. 預約消費：`book_with_purchase` RPC 自動找最快過期的 active purchase，increment `classes_used`，attach 到 booking 的 `purchase_id`

**取消與退費（取消期限唯一決定，2026-06-13）：**
- 退費僅由服務的 `cancel_deadline_hours` 決定——堂數在預約當下就扣，是否退回只看取消時機。
- 學員取消已確認的預約：在 `start_at − cancel_deadline_hours` 之前（含當下）可自己取消並退一堂；**超過期限資料庫直接擋下**（`PAST_CANCEL_DEADLINE`），只能送請假申請（預約流程 v2 P2，見下方「預約流程 v2 第 2 階段」）。
- 教練 / 管理者取消：**一律退**一堂，不受期限限制（開課後不可取消）。
- 團班 auto-cancel、關閉時段、教練同意請假退回 → 一律退。
- 學員臨時取消（Owner 代登，`late_cancel_booking`）→ **不退**，名額繼續佔用。
- 退回時原購買已過期 → 不退回原購買，改發 1 堂補堂（到期日＝當下＋平台設定的補堂寬限天數）。
- RPC 為伺服器端唯一真實來源；畫面只決定要不要顯示按鈕。

**未出席（no_show，2026-06-13）：**
- `checkin-reminder` cron 每分鐘掃描：`confirmed` + 未簽到 + slot 已結束的預約 → 標記 `no_show`（僅標籤，回應含 `noShowMarked`）。
- 純標籤、**不動 `classes_used`**：該堂在預約時已扣、因未在期限內取消而作廢。30 天下限避免首次執行掃描遠古資料。
- `/my-bookings` 顯示「未出席」徽章與「未出席 · 不退回」說明。
- P1 起改由 `mark_no_show_bookings()` 標記並寫入歷程（見下方「關鍵 RPC 函式」）。

**過期：**
- `expires_at` 為 null = 永久；非 null = 該時間後不可用於新預約
- 已扣的 classes_used 不退

## 團班（Group Class, S4）

`services` 表有三個欄位控制團班行為：

| 欄位 | 預設 | 意義 |
|---|---|---|
| `max_capacity` | 1 | 此 slot 最多多少人 |
| `min_attendance` | 1 | 開班人數：要 N 人才開課；≥ 2 才算團班，第一次達到時記成班（`availability_slots.formed_at`） |
| `cancel_deadline_hours` | 24 | 取消期限：學員在開課前 N 小時以前可自己取消／改期；開課前 N 小時仍未成班就 auto-cancel |

**1-on-1（預設）：** capacity=1 min=1 deadline 任意值（無 group 邏輯觸發）

**團班：** capacity=4 min=3 deadline=24h（預約流程 v2 P2 起）
- 預約一送出就是已確認（不再有「達開班人數才自動確認」）；第 3 個學員預約後 → 記成班時間 `formed_at`（只記一次，之後不撤銷）、寫歷程 `slot.formed`，通知學員與該時段教練「已成班，確定開課」
- 開課前 24h 仍未成班 → cron 取消 slot、退回堂數、通知所有人；**成過班的時段不再自動取消**
- 已成班、學員自己取消或改期會讓有效人數低於開班人數 → 擋下（`GROUP_MIN_LOCKED`），只能送請假申請；教練代改期不受此限
- 學員端未成班時寫「尚未成班（1/2）。M/D（週）HH:mm 前未達 N 人，這堂課會自動取消並退回 1 堂。」（時間點＝開課時間 − 取消期限）

**Slot lifecycle（2026-05-29 重寫,A-6）:**

```
available  = 0 active bookings
pending    = 1 ≤ count < max_capacity     ← 團班還可加人
booked     = count ≥ max_capacity         ← 滿了
```

Booking row state(`bookings.status` pending / confirmed / cancelled / completed / no_show)獨立於 slot state。P2 起 `book_with_purchase` 一律建立 `confirmed` 預約,團班有效人數(待確認＋已確認,`slot_active_count`)第一次達 `min_attendance` 時記 `formed_at`(`mark_slot_formed`);時段狀態一律由 `refresh_slot_status` 依已佔名額(`slot_taken_count`,含學員臨時取消)重算:0 → `available`、未滿 → `pending`、滿 → `booked`(已關閉的不動)。`cancel_booking` / `late_cancel_booking` / `reschedule_booking` / `close_slot` 之後都會重算。1-on-1 服務(max=1, min=1)外觀行為完全不變(count=1=max → 直接 booked)。

**公開頁 group capacity:**
- `/api/public/slots` 回傳 `max_capacity` + `current_bookings`
- `SlotPicker` 用 `TimeChip state='group'` 顯示 N/M(`max_capacity > 1` 才出現),滿了的 slot 由 status filter + count guard 雙重排除

**團班有人預約後的可見性（2026-11-27 修正）:**
- 問題：學員與訪客讀不到別人的預約，時段讀取規則又只開放 `available`，所以團班只要有 1 人預約（slot 變 `pending`），其他人就看不到、進不了這個時段，公開頁人數也永遠是 0。
- `/api/public/slots` 與 `/api/public/slot-days` 改呼叫資料庫函式 `public_bookable_slots(tenant_id, service_id, from, to)`：只回傳教練未停用、狀態 `available` 或 `pending`、尚未開課、未額滿的時段，已佔名額（`taken`，API 轉成 `current_bookings`）由資料庫算，不回傳任何學員資料。一次最多查 62 天。查詢失敗回 500，不回空清單。
- 已佔名額統一由 `slot_taken_count(slot_id)` 計算：未取消的預約＋學員臨時取消（`cancel_category = 'late_cancel'`）的已取消預約。
- 時段讀取規則 `slots_select`：非成員可讀 `available` 與 `pending` 的時段（`booked`、`cancelled` 仍讀不到；自己有預約的時段不論狀態都讀得到）。
- 預約確認頁 `/book/[slotId]` 的判斷順序：登入學員在這個時段已有未取消的預約 → 顯示「您已預約這個時段」；狀態不是 `available`／`pending`，或已佔名額 ≥ 名額上限 → 「時段已不可預約」；讀不到名額資料 → 「目前無法取得時段資料」並擋下。
- Migration：`20261126110000_group_slot_visibility_functions.sql`（函式，須先於程式上線）、`20261126110100_group_slot_visibility_policy.sql`（讀取規則）。

Cron 排程：auto-cancel 由 **Supabase pg_cron 每 5 分鐘**觸發（`20261125100000_booking_guard_fixes.sql`），過了取消期限後最多 5 分鐘內處理，不受 Vercel Hobby plan「只支援 daily」的限制。數不出人數（查詢失敗或逾時）時那一輪不取消，下一輪再判斷。P2 起挑時段的判斷搬進資料庫 `auto_cancel_unformed_slots()`：未關閉、還沒成過班、團班、還沒開課、已過「開課時間 − 服務當下的取消期限時數」。

## 取消原因、預約明細與歷程（預約流程 v2 P1）

規格：[`docs/superpowers/specs/2026-11-25-booking-flow-v2-design.md`](docs/superpowers/specs/2026-11-25-booking-flow-v2-design.md)；計畫：[`docs/superpowers/plans/2026-11-25-booking-flow-v2-p1-foundation.md`](docs/superpowers/plans/2026-11-25-booking-flow-v2-p1-foundation.md)。

**取消一律要填原因：**
- 學員取消：從常用原因選一個（清單取自 `platform_settings.customer_cancel_reasons`），補充說明欄位常駐；選「其他」時補充說明必填。送出的原因為「選項：補充說明」（沒填補充說明時只送選項；選「其他」時只送補充說明）。
- 教練取消：必填文字原因。對**待確認**的預約，按鈕與對話框是「**拒絕**」（取消類別「教練拒絕」）；對已確認的預約是「**取消**」（取消類別「教練取消」）。兩者一律退回 1 堂，學員收到的通知含原因。P2 起新預約一律已確認，「待確認」只剩轉換前的舊資料（與第 3 階段的單堂預約）。
- 對話框左側按鈕一律叫「返回」，避免與「取消預約」混淆。
- 學員取消：待確認開課前隨時可取消、一律退回；已確認只能在取消期限內自己取消（退回），**過了期限擋下、改送請假申請**；團班已成班且取消後會低於開班人數也擋下（P2，見「預約流程 v2 第 2 階段」）。開課後學員不可取消或改期。
- 每筆取消記錄 5 項：取消人、取消類別、原因、時間、堂數（已退回 1 堂／不退回／已轉到新預約；原購買已過期時學員端寫「已改發補堂 1 堂」）。改版前已取消的資料歸為「舊資料（未分類）」。P2 新增類別「請假」「學員臨時取消（教練代登）」。

**預約明細頁（教練端 `/bookings/[bookingId]`、學員端 `/my-bookings/[bookingId]`）：**
- 預約資料（上課時間、使用堂數、取消期限、改期關聯可互相點過去）＋取消紀錄＋歷程（`activity_log`，最新在上）。
- 學員端只出現「您／教練／系統」，不區分 Owner／助教，也不顯示教練名稱；教練端顯示「名稱（身分）」，查不到名稱時只顯示身分。
- 學員端從「我的預約」卡片的「查看明細」進入；教練端從預約管理每筆的「明細」進入。
- 時間一律以台灣時間顯示（`src/lib/taipei-time.ts`），不受伺服器或瀏覽器時區影響。切日（今天、本週、本月的起訖）也以台灣日界為準。

**助教只能操作自己時段的預約：**
- 預約管理清單與明細頁中，只有時段負責成員本人（或 Owner）看得到確認／拒絕／取消／代改期／處理請假按鈕與歷程；別人時段的預約只顯示說明。學員臨時取消只有 Owner。
- 真正的權限由資料庫函式把關（`cancel_booking`、`confirm_booking`、`late_cancel_booking`、`resolve_leave_request`、`close_slot` 等），平台管理員不可代為操作。
- 助教拒絕或取消預約、處理請假申請、關閉時段時通知 Owner。

## 預約流程 v2 第 2 階段（預約立即成立、請假申請、成班）

規格同上；計畫：[`docs/superpowers/plans/2026-11-26-booking-flow-v2-p2-cancel-reschedule-formation.md`](docs/superpowers/plans/2026-11-26-booking-flow-v2-p2-cancel-reschedule-formation.md)；資料庫：`20261203100000`～`20261203100400`（`bfv2_p2_*`；尚未在正式庫執行，上線時由 terry 執行）。

- **預約立即成立**：用堂數預約一送出就是「已確認」。確認頁按鈕「確認預約」，頁首「確認資訊後送出，預約立即成立。」；取消政策「開始前 N 小時以上可自己取消或改期，堂數退回；之後要送請假申請，由教練決定。」。上課時間晚於那筆購買的到期日時不能用那筆預約（`PURCHASE_EXPIRES_BEFORE_CLASS`）。
- **請假申請**（學員，`/my-bookings` 卡片與明細）：過了取消期限，或團班已成班、自己走會低於開班人數時，只能送請假申請。原因必填；可選「想改到哪個時段」（同課程、接下來 14 天還有名額）；不附時段時教練只能同意退回或不同意。審核中可撤回、撤回後可再送；被不同意過的預約不能再送；開課時仍未處理 → 系統視為不同意（`expire_leave_requests`，由 `checkin-reminder` 排程呼叫），到「課前提醒提前量」仍未處理會再提醒教練一次（`leave_requests_due_reminder`）。
- **教練處理請假**（Owner 或該時段的助教）：預約管理「請假申請」篩選、卡片標記、「處理請假」連到明細頁；明細頁單選「同意改期／同意退回／不同意」＋處理說明（不同意時必填）＋「送出處理」。同意改期只能改到學員附的時段，同意當下重新檢查名額與到期日。
- **學員臨時取消（教練代登）**：只有 Owner、只在預約明細頁、只在過了取消期限到開課前；原因必填、**不退回**、名額不再開放（`slot_taken_count` 照算）、學員收到通知並看到原因；被登記過的學員不能再預約同一個時段（`LATE_CANCEL_NO_REBOOK`）。
- **教練代改期**：`/bookings/[bookingId]/reschedule`，入口有預約明細、清單卡片「代改期」、行事曆時段視窗學員名單「代改期」。開課前都可以，不受學員的取消期限與團班門檻限制；新時段要同服務、未開課、有名額（可含其他成員的時段）；原因必填；按「確認改期」。助教只能操作自己時段的預約。改到別的教練的時段時，新時段的教練也會收到通知。
- **成班**：團班（開班人數 ≥ 2）有效人數第一次達開班人數記為已成班，之後不撤銷；成過班就不再自動取消。
- **關閉時段**：行事曆時段視窗「關閉時段」（`close_slot`），Owner 或該時段的助教；有預約時原因必填；每筆待確認／已確認的預約做一次教練取消、各退回 1 堂並通知學員；開課後或已有學員簽到不可關閉。
- **補堂**：退回時原購買已過期，改發 1 堂補堂（有到期日，`makeup_grace_days` 平台設定）。
- **學員卡片**：已取消卡片只寫「取消類別・誰決定的」（例：請假・教練同意、教練取消・關閉時段、臨時取消・教練登記、人數不足・系統自動取消），不顯示原因；堂數結果「已退回 1 堂／不退回／已改期／已改發補堂 1 堂」。「我的預約」上方 KPI 的「待回覆」仍保留（P2 新預約不會再是待確認）。
- **儀表板**：仍有「本週待確認」KPI 與「待確認預約」區塊，另多「待處理的請假申請」區塊（Owner 看全部，助教只看自己時段的）。
- **通知**（`src/lib/notify-booking.ts`、`src/lib/notify-leave.ts`）：「新預約申請」改為「新預約」（已成立）；新增「已成班，確定開課」（學員與該時段教練）、「教練幫您改期了」（學員）、「有預約改到您的時段」（新時段的教練；教練代改期或同意請假改期到別的教練的時段時；助教同意請假改到 Owner 的時段時，Owner 只收「助教同意了請假申請（改期）」那一則）、「預約已取消（不退回）」（學員臨時取消，給學員）、「助教關閉了時段」（給 Owner）、請假相關（教練收「請假申請」「請假申請尚未處理」；學員收「請假申請已同意（改期）／（退回）」「請假申請未獲同意」；助教處理時 Owner 收「助教同意了請假申請…」「助教不同意請假申請」）。推播設定頁學員端與教練端都多一列「請假申請」（`leave_request`）。

## 學員簽到機制（Student Check-in）

學員在課程時間窗（`start_at − 30 分鐘` 至 `end_at`）內可自助簽到；簽到即視為完課。

### 資料模型

- `bookings.checked_in_at` (`timestamptz`) — 簽到時間；`null` = 未簽到。
- `bookings.checked_in_by` (`uuid → auth.users`) — 簽到者（通常 = 學員本人；保留代簽彈性）。
- 簽到後 `bookings.status` 轉為 `completed`。
- `tenants.checkin_reminder_minutes` (`int`, default 15, range 1–180, `null` = 停用) — 課前提醒提前量，Owner 可在 `/settings/profile` 調整。

### RPC

`checkin_booking(p_booking_id uuid)` — 學員自助簽到。`SECURITY DEFINER`，內部依序驗證：呼叫者擁有權、booking 為 `confirmed`、尚未簽到（冪等保護）、`now()` 在時間窗內。成功後觸發 `checkin_done` 推播給開課教練。

### 通知類型

| type | 觸發 | 對象 |
|------|------|------|
| `checkin_done` | 學員完成簽到（RPC 內） | 開課教練 |
| `checkin_reminder` | 課前 N 分（cron） | 學員 |
| `checkin_missing` | `start_at` 已過、仍未簽到（cron） | 學員 + 開課教練 + 租戶 owner；團班時給教練/owner 的提醒**每 slot 彙整一則**（related_id = slot_id） |

### 排程架構

`/api/cron/checkin-reminder` 由 **Supabase pg_cron**（`* * * * *`，每分鐘）透過 `pg_net` 的 `net.http_get` 呼叫，繞開 Vercel Hobby 的每日 cron 限制。Route 沿用既有 `CRON_SECRET` Bearer 驗證。4 支排程路由（`/api/cron/*`）共用 `src/lib/cron-auth.ts` 的同一套檢查；環境沒設密鑰時一律拒絕，不會放行任何呼叫。

pg_cron 所需的 Vault secrets：`app_base_url`（應用 base URL）、`cron_secret`（與 `CRON_SECRET` env var 同值）。

資料庫內的排程共 3 個（正式站皆已設定）：

| 排程 | 頻率 | 做什麼 | Migration |
|------|------|--------|-----------|
| `checkin-reminder` | 每分鐘 | `public.checkin_reminder_due()` 回 true 才呼叫 `/api/cron/checkin-reminder` | `20260613100200_checkin_reminder_cron.sql`、`20261130160000_cron_gate_and_cleanup.sql`、`20261203100100_bfv2_p2_cron_gates.sql` |
| `auto-cancel-group-class` | 每 5 分鐘 | `public.group_auto_cancel_due()` 回 true 才呼叫 `/api/cron/auto-cancel-group-class` | `20261125100000_booking_guard_fixes.sql`、`20261130160000_cron_gate_and_cleanup.sql`、`20261203100100_bfv2_p2_cron_gates.sql` |
| `cleanup-cron-history` | 每天 11:17（UTC+8） | 刪除 `cron.job_run_details` 超過 7 天的紀錄（這張表不清會無限長大） | `20261130160000_cron_gate_and_cleanup.sql` |

**沒有要處理的就不打網站：** 兩個 `*_due()` 函式是「路由這一輪有沒有事要做」的摘要，條件刻意比路由寬（多抓 5 分鐘），函式內部出錯一律回 true（照舊呼叫）。
- `checkin_reminder_due()`：有「已確認、未簽到、開課時間 ≤ 現在＋3 小時 5 分、下課時間 ≥ 現在－30 天 5 分」的預約（涵蓋課前提醒、開課後未簽到提醒、課後標未出席）；P2 起另加「有審核中的請假申請、而且那堂課已進入課前提醒提前量（含已開課）」（路由多做開課時自動不同意、第二次提醒教練）。
- `group_auto_cancel_due()`：P2 起與 `auto_cancel_unformed_slots()` 挑時段的條件一致（時間各放寬 5 分鐘）：未關閉、還沒成過班、團體課（開班人數 ≥ 2）、還沒開課、已過「開課時間 − 取消期限時數」（拿掉原本的 48 小時限制）。
- **這兩支路由多處理一種情況時（放寬時間窗、多一種掃描），對應的函式要一起改，否則那種情況不會被呼叫到。**

**路由的保護（`checkin-reminder`、`auto-cancel-group-class`）：**
- 總時限：`checkin-reminder` 25 秒（`maxDuration` 30 秒）、`auto-cancel-group-class` 50 秒（`maxDuration` 60 秒），都比排程間隔短；每句查詢帶剩餘時間的中止訊號（`src/lib/cron-budget.ts`）。超時回 503 並標明停在哪一階段，沒做完的下一輪補（提醒有查重、標未出席往回掃 30 天、自動取消下一輪重新判斷）。例外：取消團體課的函式呼叫與取消後的通知不套時限，確保被取消的學員一定收到通知。
- 上一輪沒跑完就跳過：同一台主機上一輪還在跑時直接回 `{ skipped: true }`。跨主機沒有鎖定（不另建資料表），靠總時限比排程間隔短來保證不會越疊越多。
- 簽到提醒的查重：每一輪用一句查詢把相關的 `notification_log` 撈完，在記憶體比對後略過已發過的（`src/lib/checkin-reminder-dedup.ts`）；`pushToUser` 自己的逐筆查重保留當第二層。那一句查詢失敗時當成「都沒發過」照常送出，由逐筆查重把關，不會漏發。

**`materialize-recurring`（Vercel Cron 每天 00:30 UTC+8）：** 總時限 50 秒（`maxDuration` 60 秒），時限到了就不再處理下一條規則或下一個時段，回 503（已產生的保留，沒做完的隔天補，已存在的不會重建）。撞到其他時段（排他限制）是正常略過；其他新增失敗（`insert_failed`）或讀既有時段失敗（`read_failed`）時，其他規則照做，但整輪回 500。它由 Vercel 呼叫，回應不會出現在 `net._http_response`；要查有沒有正常產生，看 `availability_slots` 裡 `recurring_rule_id` 不是 null 的時段的 `created_at`。

---

## 站內通知

每一則通知不論有沒有推播出去（沒開推播、關掉那一類、沒設定推播金鑰），都會在 `notification_log` 留一筆，使用者可以在站內看到。

### 推播訂閱與共用裝置

- 一台裝置（一個 endpoint）同時只屬於一個帳號。
- 登出：`<LogoutForm>` 把這台裝置的 endpoint 帶給 `/api/logout`，伺服器在登出前刪掉目前登入者的那筆訂閱，瀏覽器端同時 unsubscribe；櫃檯等共用電腦換人登入後，不會再收到前一個人的推播。
- 換人啟用：`POST /api/push/subscribe` 遇到同一個 endpoint 還掛在別的帳號（前一人沒登出），先拿掉那一筆（RLS 只准動自己的列，這一步用最高權限連線，只限同 endpoint、非自己），再掛到目前登入者。
- 「推播通知已啟用」以伺服器端這台裝置是否屬於目前登入者為準（`GET /api/push/subscribe?endpoint=`），不是只看瀏覽器有沒有訂閱。

### 入口

| 角色 | 入口 | 清單頁 |
|------|------|--------|
| 教練 Owner / Staff | 側欄「通知」（顯示未讀數）；手機選單按鈕有未讀時顯示小紅點 | `/notifications` |
| 學員 | 頁首鈴鐺（顯示未讀數）；點開先列最近 5 則，再點「看全部通知」 | `/my-notifications` |

- 點一則通知會標為已讀，並前往該通知的連結（有連結時）。打開鈴鐺小視窗本身不會標為已讀。
- 新增欄位之前的舊紀錄沒有標題與內文，清單只顯示通知類型的名稱。

### 資料模型

- `notification_log.title` / `body` / `url`（皆可空）— 標題、內文、點了要去的站內路徑。`url` 有 check 限制，只能是 `/` 開頭的站內路徑（`//`、`/\` 開頭會被擋）。
- `status`：`sent`（至少一台裝置推播成功）／`failed`（推播都失敗）／`skipped`（沒有推播，只留站內紀錄）。
- 權限：讀取只有自己（與平台管理員）；新增只有後端（service role）；登入的使用者**只能改自己那幾筆的 `read_at`**，其他欄位改不到（欄位層級權限，`20261127120000`）。

### 程式入口

- `src/lib/push.ts` 的 `pushToUser` 是唯一的發送入口：同一事件已發過（`user_id` + `type` + `related_id` + `scheduled_for` 相同）就不再發也不再寫；其餘情況一定寫一筆紀錄。寫紀錄失敗只記 log，不會讓呼叫端的主要動作失敗。
- `src/lib/notification-events.ts` 是通知事件清單的唯一定義處（名稱、對象、是否「只留最新一則未讀」）。每週摘要只留最新一則未讀：寫入新的一則前，會把同類型的舊未讀標為已讀。
- `src/lib/notifications.ts`：`listInbox`（清單，最多 100 筆）、`countUnread`（未讀數）。
- 學員送出購買申請時，會通知該教練團隊的所有成員（類型 `package_request`，連到 `/packages/pending`）。

---

## 個人帳號設定

所有登入者皆可自助修改個人資料，頁面渲染在各自的後台框架內（保留側欄／頂列），網址依角色：

| 角色 | 網址 |
|------|------|
| 教練 Owner / Staff | `/settings/account` |
| 平台管理員 | `/platform/account` |
| 學員 | `/account` |

各介面側欄／頂列的 `AccountChip` 會連到對應網址。可修改的欄位：

| 欄位 | 說明 |
|------|------|
| **姓名** | 顯示於各介面側欄／頂部（透過 `AccountChip`）。儲存至 Supabase Auth `user_metadata.full_name`；學員另同步 `customers.display_name`（教練端學員清單的顯示來源）。 |
| **密碼** | 變更前需先輸入目前密碼驗證身分。 |
| **Email**（登入帳號） | 變更前需驗證目前密碼；目前以 service-role 管理員 API 即時變更，不寄確認信。 |

> **待辦**：待 email 寄信管道上線後，email 變更改走標準確認信流程。

---

## 教練介紹頁（S5）

教練在 `/settings/profile` 可以維護：
- **Hero 大頭照**（`tenants.avatar_url`）— 公開頁 hero 顯示成圓形 inset
- **完整 Bio**：TipTap 編輯器（粗體 / 斜體 / 標題 / 清單 / 連結），儲存前 server-side 用 `sanitize-html` 過濾白名單以外的標籤，公開頁輸出前再過濾一次（不信任資料庫內容）
- **介紹影片**：貼 YouTube / Vimeo URL，公開頁以 iframe 嵌入；解析只接受 youtube.com、youtu.be、vimeo.com 三個 host
- **照片 gallery**：最多 10 張（JPEG/PNG/WebP，單檔 ≤ 5 MB），存 `coach-media` Storage bucket，公開頁 grid 呈現

公開頁 `/<slug>` 自動讀取以上欄位 + 公開 photos。資料表：`tenants.{avatar_url, bio_html, intro_video_url}` + 新表 `tenant_photos`。

## Storage bucket `coach-media`（S5）

由 migration `20260526100004_storage_coach_media_bucket.sql` 建立：
- `public: true`（公開讀取，URL 無需 auth token）
- File size limit: 5 MB
- 允許 MIME: `image/jpeg`, `image/png`, `image/webp`

Storage RLS（policies on `storage.objects`）：
- SELECT：任何人可讀 `coach-media` bucket（公開瀏覽）
- INSERT / UPDATE / DELETE：路徑第一段必須是 caller 所擁有的 tenant id（用 `current_user_owner_tenant_ids()` helper）
- UPDATE 同時有 USING 與 WITH CHECK，防止 owner 把路徑改成別人租戶

照片上傳路徑：`<tenant_id>/photo-<uuid>.<ext>`；avatar 路徑：`<tenant_id>/avatar.<ext>`（覆寫式，最多遺留 1 個 orphan 跨副檔名）。

## Auth flow — `?redirect=` 處理（S5）

- `/login` 與 `/signup` 都接受 `?redirect=<path>` 參數
- **open-redirect 防護**：login／signup 兩個 server action 與 OAuth callback 共用 `src/lib/safe-path.ts` 的 `safePath()`，只放行：
  - 必須以 `/` 開頭
  - 不可以 `//` 開頭（protocol-relative bypass）
  - 不可以 `/\\` 開頭（WHATWG URL 反斜線 bypass —— 部分瀏覽器會把 `\` 正規化成 `/`，導致 `/\evil.com` 被解析為 `//evil.com`）
  - 任何位置都不可含控制字元（Tab、換行等 `\x00`–`\x1F`、`\x7F`），也不可含編碼後的控制字元（`%00`–`%1F`、`%7F`）—— 瀏覽器解析網址前會刪掉 Tab／換行，`/<Tab>/evil.com` 會變成 `//evil.com`
  - 開頭的 `/` 後面不可緊接 `%2F` 或 `%5C`（編碼過的 `/`、`\`）
- 未通過 safePath 的值會被 fallback 到 `/`
- 學員未登入點 slot → /book/X 被 layout 擋下 → redirect 到 `/login?redirect=/book/X`
- /signup 註冊成功後：
  - 若 Supabase 專案未啟用 email 確認（auto-signin），直接 redirect 到 `safePath(redirectTo)` target
  - 若啟用 email 確認（`data.session` 為 null），redirect 到 `/login?signedup=1&redirect=<encoded target>`，使用者登入後自動到 target
- 公開頁 `/<slug>` 與 `/<slug>/packages` 未登入時顯示 `AuthCta`（黃色 banner + 登入/註冊按鈕），按鈕帶 `redirect=current_url`

---

## 主題與字型（S6）

- **設計方向：** Direction C · Bold Stripe — B&W + 鮮黃 accent，運動健身房氣質
- **字型：**
  - Display: Anton（uppercase, condensed bold）
  - Sans: Space Grotesk
  - CJK: Noto Sans TC（中文混排，font-cjk class）
  - Mono: Space Mono（kicker / 標籤）
  - 全部由 npm 字型套件（fontsource）提供，建置時不連 Google；授權皆為 OFL-1.1，授權檔隨套件附帶（`node_modules/@fontsource*/*/LICENSE`）。套件版本鎖死在 `package.json`，避免字型檔漂移
    - 英數三套（`@fontsource/anton`、`@fontsource-variable/space-grotesk`、`@fontsource/space-mono`）：在 `src/app/layout.tsx` 經 `next/font/local` 載入套件內的 latin woff2，產生 `--font-display`／`--font-sans`／`--font-mono` 變數、`display: swap`；備用字型數值固定寫在 `src/app/fonts-fallback.css`
    - 中文（`@fontsource-variable/noto-sans-tc`）：由 `src/app/fonts-cjk.css` 載入（依 unicode-range 切塊，瀏覽器只下載用得到的切塊；不預載），並在 `body` 定義 `--font-cjk`。這個檔由 `scripts/generate-cjk-font-css.mjs` 產生，不要手改；升級套件後執行 `npm run fonts:generate` 重新產生並一起 commit
- **Token：** OKLCH light + dark 兩套，全程保留 shadcn token 名（`--primary`, `--accent`, `--secondary`, `--muted`, `--card`, `--border`, `--sidebar-*`）；`--radius: 0.75rem`
- **顏色搭配：**
  - Light: 白底 + 接近黑 primary + 鮮黃 accent（`oklch(0.91 0.19 102)`）
  - Dark: 深黑底 + 鮮黃 primary（accent 同色）+ 灰階階層

## Dark mode（S6）

- 使用 `next-themes@0.4.6`，`<html class="dark">` 控制
- 切換 UI：`<ThemeToggle>` 三態（日 / 夜 / 系統），位於：
  - 後台 sidebar 底部
  - Auth 頁 header 右側
- `prefers-color-scheme` 由 `enableSystem` 支援
- root layout `suppressHydrationWarning` 防 SSR hydration mismatch

## Design language（S6）

新增可重用 primitive：

- `<SectionHead kicker title eng hint right>` — 雙語標題（mono kicker / 中文 / 英文 + accent 底線）；統一所有 section 開頭
- `<PrimaryCta>` 與 `<PrimaryCtaLink>` — 黑底 + 鮮黃箭頭圈 CTA（主要行動點）
- `<Badge variant>` — 5 variant（yellow / black / outline / mutedOutline / neutral）+ `<StatusBadge status>` 4 狀態（pending → yellow / confirmed → black / cancelled → outline / completed → mutedOutline）
- `<QRMark>` — 自訂 logo SVG（鮮黃扇形 + 白圈）
- `<ThemeToggle>` — 三態 pill toggle
- `<Switch checked onCheckedChange>`（`src/components/ui/switch.tsx`）— 滑動開關（開＝黑底、關＝灰底），`role="switch"`；推播設定頁使用（2026-12-01）
- `<LogoutForm>`（`src/components/shell/logout-form.tsx`）— 各版面「登出」按鈕外層的表單，按鈕外觀由 children 決定；送出前解除這台裝置的推播訂閱（2026-12-08）

字型 className（globals.css 定義）：
- `font-display` 大標 Anton + CJK fallback
- `font-cjk` 中文段落 Noto Sans TC + Sans fallback
- `font-mono` 標籤 Space Mono + monospace fallback

## Design language — claudeDesign UI Alignment Plan 1（2026-05-27）

對齊 `claudeDesign/` 17 頁 mockup 的 Phase 1 已做完基礎層（schema + primitives + seed）：

**新增 schema:**
- `tenants.years_exp / established_year / city` — 公開頁 hero meta
- `service_packages.is_popular` — 公開頁 N 堂課 POPULAR 黃色 Pill
- `notification_preferences.channels` (jsonb event × `{web_push, in_app}` 矩陣) + `quiet_hours_start/end`。**Email 通道不做**（成本/流量考量,列 Phase 2 backlog）

**新增 primitives（11 個,含 Button 擴充）:**
- `<Button>` 擴 `fullWidth` + `withArrow="circle"|"inline"`
- `<Kicker>` — mono uppercase tracking-0.18em
- `<EmptyState>` — dashed border + icon + title + hint + cta
- `<KpiCard>` — label / value / unit / hint / icon / accent flag
- `<SubNav>` — settings 4 頁 segmented control
- `<AppShell>` — title / kicker / subnav / actions slot
- `<DateRibbon>` — 日期 chip row + slot count（公開頁/booking）
- `<TimeChip>` — 4 state（open / full / group / selected,含 N/M badge）
- `<RescheduleBanner>` — 改期模式黃 banner + 退出 link
- `<DateStrip>` — my-bookings 時間群組 header（today/thisWeek/later/past）
- `<NotificationMatrix>` — 事件 × {web_push, in_app} 矩陣（2026-12-01 移除，改為 `<NotificationSettingsForm>` 的開關清單）
- `<QuietHoursInput>` — 勿擾時段 time range + 啟用 toggle

**Seed:** `supabase/seed.sql` 增加 demo tenant + services + packages（auth-dependent 部分由既有 `scripts/seed-test-data.mjs` 負責）。

**Plan 2 已做完（Student 6 頁,2026-05-27）:**
- `/<slug>` 公開頁:Hero EST/YRS/city meta + Reschedule banner + DateRibbon + TimeChip slot picker + 黑底 selected slot recap bar + QRMark footer
- `/<slug>/packages`:按服務分組 + POPULAR yellow Pill + in-card 申請表單 + 付款狀態 segmented (claimed_paid / awaiting_payment)
- `/book/<slotId>`:大 display time slot card + 剩餘堂數 radio cards 含進度條 + EmptyState 無剩餘堂數 + 取消政策框
- `/login`、`/signup`:Kicker primitive + pill submit + signedup/invited banner
- `/my-bookings`:4 KpiCard 列(本週/待回覆/已出席/已取消) + DateStrip 群組 header + 改期 link

**Plan 3 已做完（Coach 後台 7 頁,2026-05-27）:**
- `/dashboard`:黑底 hero card + 右上半透明黃圓 + 4 KpiCard + Today timeline (NEXT UP 高亮) + Pending column + 條件式 Quick action card + Empty state preview
- `/calendar`:三視圖 tab (Week / List / Month) + 新 MonthView grid + Owner member filter chip(slot popover + conflict badge 既存,保留)
- `/services`:Tab 分類 (ALL / 1-ON-1 / GROUP) + ServiceCard 含 CAP/MIN/CXL 群班參數 + dashed 新增服務 placeholder
- `/customers`:GET 表單搜尋 + status 篩選 chips + Sheet drawer (booking 紀錄 + 剩餘堂數進度條)
- `/packages`:Tab 含草稿 + 按服務分組 + PackageCard (POPULAR pill / 草稿 badge) + dashed placeholder per group
- `/packages/pending`:4 KpiCard 列(總待審/等待最久/本週新進/本月通過,column 名是 approval_status='pending_review') + 第一筆 accent ring 強調
- `/notifications`:重寫為 notification_log inbox (取代 preferences wrapper) + 4 tabs + 24h 內 cosmetic 黃色側條(不持久化)

**Plan 4 已做完（Settings 4 頁,2026-05-27）:**
- 4 頁共用 SubNav segmented (公開頁 / 通知 / 作息 / 重複)
- `/settings/profile`:6 numbered sections + 新 Hero meta inputs (years_exp/established_year/city) + sticky 底部儲存列含 dirty 狀態指示
- `/settings/notifications`:**新建租戶側** — Web Push 訂閱卡 + 已訂閱裝置列表 + 9 events × 2 channels NotificationMatrix + QuietHoursInput + 儲存 server action(僅 web_push / in_app,**無 email 通道**)
- `/calendar/availability`:SubNav + 3 個 SectionHead-包覆 sections(TEMPLATES / EVENTS / PREVIEW)+ Card token polish(移除 hardcoded emerald/blue/amber)
- `/calendar/rules`:SubNav + 4 種重複類型 segmented control + 動態參數區 + 結束條件 segmented + dialog 視覺對齊 token

**Phase 2 backlog 全部完成（2026-05-29 一日 sweep）:**

| 條目 | Commit | 摘要 |
|---|---|---|
| 互動式剩餘堂數選擇 on /book | A-1 | `book_with_purchase` 加 4th arg `p_purchase_id`,radio 變 interactive,新 error `PURCHASE_INVALID` |
| zxcvbn password strength on signup | `382791e` | mitigation for HIBP 鎖在 Supabase Pro Plan;score≥2 threshold |
| signup invite banner 顯示 tenant_name | `42ef8e5` | 新公開 endpoint `/api/invite/resolve`,debounced fetch |
| `/notifications` persistent read state | `922e281` | `notification_log.read_at` + RLS UPDATE policy + per-row click + bulk mark-read |
| `/<slug>/packages` 部份付 + receipt note | `b5349a4` | CHECK 加 `partial_paid`,新 `receipt_note text`,coach pending 顯示 RECEIPT block |
| group slot lifecycle 修正 + capacity counter | `03944b3` | `book/cancel/reschedule` 三 RPC 重寫狀態機:`booked` 只在滿了才標、cancel 重算 pending vs available、reschedule 接受 pending 目的地。`/api/public/slots` 加 `current_bookings`,TimeChip `state='group'` |
| recurring rule live conflict-detection preview | `b96d027` | 抽 `computeRulePreview` helper,加 `previewRecurringRuleAction`(無 DB writes),dialog 用 300ms debounce |
| services drag-reorder | `53d7bb2` | `services.display_order` + dnd-kit + `reorderServicesAction`,只在 ALL tab+owner 啟用 |
| S7 audit report + P0 fixes | 多 commit | SECURITY DEFINER caller-guard 9/9 OK、cross-customer attack 阻擋、RPC revoke、3 個 Playwright booking flow |

**Email 通知**:Owner 決定不做(成本/流量),memory `project_claudedesign_ui_alignment.md` 已標,不在 backlog。

**Web Push**:復查確認已完整 wired(`PushOptIn` 元件 + `/api/push/subscribe` POST+DELETE + `public/sw.js` push+click handler + `notify-booking` 7 處呼叫 + 3 cron route:weekly-summary、checkin-reminder、auto-cancel-group-class),只剩手動驗(真 browser 訂閱 + 觸發 booking event 看 toast)。

下一階段:無立即 backlog,進入 maintenance / 新需求 explore 階段。

## 部署與分支流程

**功能分支 → `dev` → `master`**（2026-11-30 起）。平常的變更都先合進 `dev`，累積得差不多再由 `dev` 發一張 PR 到 `master` 上線，不再每合一張 PR 就部署一次正式站。

| 步驟 | 做什麼 | 會部署嗎 |
|------|--------|----------|
| 1 | 從 `dev` 開功能分支，PR 的目標分支（base）選 `dev` | 不會 |
| 2 | PR 的 CI 全過後合進 `dev` | 不會 |
| 3 | 要上線時，由 `dev` 發 PR 到 `master` | 不會 |
| 4 | 那張 PR 合進 `master` | **會**：Vercel 部署正式站；部署成功後自動跑一輪 E2E（`.github/workflows/e2e.yml`） |

- **只有 `master` 會部署**。`vercel.json` 的 `git.deploymentEnabled` 把其他分支與 PR 的部署全部關掉，**沒有預覽站（Preview）**。這個設定跟著分支走：從 `master` 或 `dev` 分出來的分支都會帶著。
- **PR 的檢查只剩 CI**（`.github/workflows/ci.yml`：lint、格式、型別、單元測試、資料庫測試、build）。以前 PR 上的「Vercel」建置檢查沒有了，所以 CI 的 build 步驟是唯一的建置檢查。對 `dev` 與對 `master` 的 PR 都會跑 CI。
- **要在合併前看畫面**：沒有預覽站，請在本機跑（`npm run dev`）。
- **Dependabot** 的 PR 目標分支是 `dev`。
- 緊急修正也走同一條路（功能分支 → `dev` → `master`）；`master` 不直接推。

### 資料庫沒有分 `dev` 與正式

`dev` 分支**沒有自己的資料庫**，全專案共用同一個正式資料庫。所以：

- `supabase/migrations/` 裡的 SQL **合進 `dev` 時不執行**，只在上線（`dev` → `master`）時由 terry 執行。
- 每個 migration 都要**新舊程式相容**：SQL 先執行、程式還是舊版時不能壞；程式先上線、SQL 還沒執行時也不能壞。做不到時，PR 說明要寫清楚上線順序。
- 一次上線可能累積好幾個 migration，`dev` → `master` 的 PR 說明要列出這次要執行哪些檔、順序如何。

### 資料庫測試（`npm run test:db`）

因為正式資料庫是共用的、SQL 只在上線時執行，新的 migration 平常沒辦法對真實資料庫測。`tests/db/` 用 **PGlite**（在 node 裡跑的 Postgres，資料只在記憶體）代替：每個測試檔開一個全新的資料庫，先跑 `tests/db/helpers/prelude.sql`（Supabase 的替身：角色、`auth`、`cron`、`net`、`vault`、`storage`），再依檔名順序跑 `supabase/migrations/` 全部檔，然後呼叫函式、檢查結果。

- **怎麼跑**：`npm run test:db`（設定檔 `vitest.db.config.ts`，只跑 `tests/db`）。不連任何真實資料庫、不讀 `.env.local` 或任何環境變數檔、不需要金鑰。每張 PR 的 CI 會在單元測試之後自動跑。`npm run test` 不包含這組。
- **現有的檢查**：
  - `migrations.test.ts`：全部 migration 依序跑得過；檔頭寫「可重複執行」或「只做一次」的檔跑完立刻再跑一次也過；檔頭標「尚未執行」的那一批，全部跑完後依序再跑一遍也過。
  - `event-signup.test.ts`：活動報名（`20261202100000`、`20261202100100`）的權限、防線與各函式。
  - `bfv2-p2-*.test.ts`：預約流程改版 v2 第 2 階段的各函式、只跑資料表時舊函式照常、函式前後比對、排程判斷。
- **共用工具**：
  - `helpers/pglite.ts`：`bootDatabase({ stopBefore, skip })` 開資料庫並跑 migration（可停在某個檔之前、可跳過某些檔，給「跑前跑後比對」用）、`runMigrationFile` 單獨跑一個檔。PGlite 做不到的句子（例如 `create extension pg_cron`）集中在 `REWRITES` 換成空動作並註明原因，**不改 migration 檔本身**。
  - `helpers/harness.ts`：切換身分（`SUPER`、`ANON`、`SERVICE`、`user(uid)`；`asWho` 照 Supabase 的做法換角色並設定登入資訊）、造資料（`createUser`、`createTenant`、`createMember`、`seedBookingBasics`、`createSlot`）、`Recorder`（流程一路往下跑、每條檢查記下結果）與 `registerChecks`（每條變成一個具名測試）。
- **替新的 migration 加檢查**：
  1. 新的 migration 放進 `supabase/migrations/` 後，`migrations.test.ts` 自動會跑它（檔頭寫「可重複執行」就會再跑一次）。PGlite 跑不過的句子，先確認是 PGlite 的限制，才加到 `REWRITES`。
  2. 要測函式行為：新增 `tests/db/<功能>.test.ts`，`await bootDatabase()`（要比對前後就用 `stopBefore`／`skip` 再 `runMigrationFile`），用 `harness.ts` 造資料、切身分。
  3. 依賴前面資料的一連串檢查：用 `new Recorder()` 搭配 `rec.run(async () => { … rec.ok(…)／rec.err(…)／rec.check(…) … })`，最後 `registerChecks(rec.results)`；獨立的檢查直接寫 `it(...)`。
  4. 檔名要以 `.test.ts` 結尾才會被 `npm run test:db` 收進來。
- **它驗不到什麼**（所以**不能取代上線前在真實資料庫的確認**）：
  - PGlite 的 Postgres 版本與正式庫不同，少數語法或行為可能有差異。
  - `pg_cron`、`pg_net`、`vault`、`storage` 都是替身：排程不會真的執行、不會真的打網址、密鑰與檔案儲存只是空殼。
  - 同一時間多人搶同一列（併發、鎖）沒辦法測。
  - 正式庫裡的既有資料長什麼樣子它看不到；資料轉換類的 migration 只驗得到測試自己造的資料。

---

## 平台管理員初始化

Plan 1 把第一位平台管理員設計成手動建立（intentional 安全邊界）：

```sql
-- 在 Supabase Dashboard → SQL Editor 跑
insert into public.platform_admins (user_id)
values ('YOUR-AUTH-USER-UUID')
on conflict (user_id) do nothing;
```

UUID 可以在 Supabase Dashboard → Authentication → Users 找到。

---

## 資料庫 Schema 概覽

13 個 migrations 建立的 11 個業務表：

```
身分群（5 表）
  tenants — 教練租戶
  tenant_members — Owner / Staff（多層 hierarchy 預留）
  platform_admins — 平台管理員
  customers — 學員 (1:1 auth.users)
  tenant_customers — 學員與租戶的橋接（資料隔離用）

服務 / 行事曆（3 表）
  services — 教練的服務項目
  recurring_rules — 重複規則設定
  availability_slots — 物化的時段（GIST EXCLUDE 防重疊）

預約（2 表）
  bookings — 預約紀錄（pending/confirmed/completed/no_show/cancelled）
  leave_requests — 請假申請（預約流程 v2 P2）；只能經由資料庫函式寫入
  （P2 另加欄位：availability_slots.formed_at 成班時間、customer_purchases.source_booking_id 補堂來源）

預約歷程與設定（3 表，預約流程 v2 P1）
  activity_log — 歷程：誰、何時、做了什麼、為什麼；只增不改，只由 security definer 函式寫入
  class_ledger — 堂數異動明細：每次扣堂 −1、退回 +1；customer_purchases.classes_used = −sum(delta)
  platform_settings — 平台層級可調整數值（例：學員常用取消原因）；由平台管理者以 SQL 維護

通知（3 表）
  push_subscriptions — Web Push 訂閱
  notification_preferences — 使用者偏好
  notification_log — 站內通知紀錄（標題 / 內文 / 站內連結 / 已讀時間）+ 去重；每則通知不論有沒有推播出去都留一筆
```

關鍵 RPC 函式：
- `book_with_purchase(slot_id, customer_id, notes, purchase_id?)` — 原子性預約建立 + 扣一堂剩餘堂數。`purchase_id` 為 null 時 fallback 至 oldest-expiring;有值時驗證 ownership + service 一致 + 仍有效,失敗 raise `PURCHASE_INVALID`(P0001)。SECURITY DEFINER 內部第一道 guard 驗 `auth.uid() = customer_id`,擋 cross-customer 攻擊。**P2 起**:預約一律建立為 `confirmed`(不再自動確認);上課時間晚於購買到期日 → `PURCHASE_EXPIRES_BEFORE_CLASS`;名額含學員臨時取消的預約;被登記學員臨時取消的學員不可再約同一時段(`LATE_CANCEL_NO_REBOOK`);團班第一次達開班人數記 `formed_at`;回傳 `(booking_id, booking_status, slot_formed)`
- `confirm_booking(booking_id)` — 教練確認（P2 起只剩轉換前的待確認舊資料會用到）
- `cancel_booking(booking_id, reason)` — **P1 起原因必填**（去除空白後不得為空、上限 500 字），並在同一交易寫入取消紀錄、`activity_log`、`class_ledger`;權限為學員本人、Owner、該時段的助教(平台管理員不可代操作)。**P2 起**:學員取消待確認 → 開課前都可、退回;學員取消已確認 → 過了取消期限(預約上的 `cancel_deadline_at`,剛好等於期限仍可)擋下 `PAST_CANCEL_DEADLINE`,團班已成班且取消後會低於開班人數擋下 `GROUP_MIN_LOCKED`(兩者都改送請假申請);教練取消或拒絕 → 開課後擋下 `SLOT_STARTED`,開課前一律退回;退回時原購買已過期改發 1 堂補堂;這筆預約有審核中的請假申請 → 申請失效;**重算 slot.status**(`refresh_slot_status`,依已佔名額);拒絕重複取消終結狀態(`cancelled`/`completed`/`no_show`)
- `late_cancel_booking(booking_id, reason)` — **P2 新增**,學員臨時取消・教練代登:只限 Owner、只在取消期限之後到開課之前(`NOT_IN_LATE_WINDOW`)、原因必填;取消類別 `late_cancel`、**不退回**(`forfeited`)、名額繼續佔用;審核中的請假申請失效
- `reschedule_booking(old_booking_id, new_slot_id, reason?)` — **P1 起教練代改期必填原因**,學員自己改期可不填;同一 tenant 內 atomically cancel old + create new;接受 `available` 或 `pending` 目的 slot(後者支援改期進團班),帶過原 purchase_id 不重複扣堂。**P2 起**:待確認的預約不可改期(`PENDING_CANNOT_RESCHEDULE`);學員自己改期受取消期限與團班門檻限制(同 `cancel_booking`),**教練代改期開課前都可以、不受這兩項限制**;新預約直接 `confirmed`,新時段達開班人數時記成班;新時段的上課時間不可晚於購買到期日。實際搬移在內部函式 `reschedule_booking_core`(同意請假改期也用它)
- `submit_leave_request(booking_id, reason, requested_slot_id?)` — **P2 新增**,學員送出請假申請:預約已確認、尚未開課,且已過取消期限或團班已成班、自己取消會低於開班人數;原因必填;可附一個想改去的時段(同教練團隊、同服務、未開課、有名額);同一筆同時只能有一筆審核中、被不同意過不能再送、撤回後可再送
- `withdraw_leave_request(request_id)` — **P2 新增**,學員在教練處理前撤回
- `resolve_leave_request(request_id, decision, note?)` — **P2 新增**,Owner 或該時段的助教處理:`approve_reschedule`(只能改到學員附的時段,當下重查名額、到期日)／`approve_refund`(預約取消、類別「請假」、退回)／`reject`(預約維持已確認,處理說明必填)
- `expire_leave_requests()`、`leave_requests_due_reminder()` — **P2 新增**,service_role only:開課時仍審核中 → 自動不同意;到課前提醒提前量仍未處理 → 回傳要再提醒教練一次的申請(由 `checkin-reminder` 路由呼叫)
- `close_slot(slot_id, reason?)` — **P2 新增**,關閉時段:Owner 或該時段的助教;開課後、已有學員簽到不可;有預約時原因必填;每筆待確認／已確認預約做一次教練取消並退回,時段關閉
- `auto_cancel_group_slot(slot_id)` — service_role only,團班 min_attendance 不足時 cron 用,refund 所有 bookings + 通知扇出;**P2 起**成過班的時段不取消,退回時原購買已過期改發補堂,審核中的請假申請失效
- `auto_cancel_unformed_slots()` — **P2 新增**,service_role only:挑出「到了開課時間 − 取消期限仍未成班」的團班時段逐一呼叫 `auto_cancel_group_slot`,排程路由改呼叫它
- `slot_formation_info(slot_id)` — **P2 新增**,回傳有效人數、開班人數、成班時間(畫面顯示「尚未成班（3/5）／已成班」用);只回給在這個時段有預約的學員、該租戶成員、平台管理員
- `slot_taken_count(slot_id)` — 回傳時段已佔名額（只有數字）;anon 與登入者皆可呼叫,預約確認頁用它判斷是否額滿
- `public_bookable_slots(tenant_id, service_id, from, to)` — 公開頁查詢用,回傳還能預約的時段與已佔名額,不含任何學員資料;anon 與登入者皆可呼叫
- `mark_no_show_bookings()` — service_role only(P1 新增),把課程已結束仍未簽到的已確認預約標為 `no_show` 並寫入 `activity_log`;只標記、不動堂數。取代排程直接改 `bookings` 的做法
- `checkin_reminder_due()`、`group_auto_cancel_due()` — 只給資料庫內排程用（anon、登入者不可呼叫），回答「這一輪有沒有東西要處理」;見「排程架構」
- `book_slot_atomic(slot_id, customer_id, notes)` — **legacy**,已從 `authenticated` revoke(`20260529100100`);data layer 受 `bookings.purchase_id NOT NULL` 卡死,實際 dead code,留定義但無 callers

---

## 除錯 Runbook — `error.digest` 怎麼查

Production 環境的 error boundary 為了不洩漏 stack trace 給使用者，只顯示一串雜湊碼（例如「錯誤代碼：2263577791」）。這串就是 Next.js 在 server 端記到 log 的 `error.digest`。

### 找對應 stack 的步驟

1. 在 Vercel Dashboard → 該專案 → Logs 篩選時間區間（出錯前後 5 分鐘）
2. 搜尋欄輸入 digest 串（去頭尾空白）
3. 第一筆命中的 log 會包含 stack trace、檔案路徑與行號
4. 若 production 找不到，確認時間區間與搜尋字串（2026-11-30 起沒有預覽站，只有 production 的 log）

### 常見類型

| 症狀 | 通常 root cause |
|---|---|
| Server Component render 時失敗 | 在 RSC 裡寫了 `onChange` / `onClick` / 用 `window` 等 client-only API |
| Build 後第一次造訪某動態路由 | 資料庫 RLS 或 PostgREST relationship 配置變動 |
| 偶發性 | 第三方 API 超時 / Supabase 連線拋例外 |

開發中 `process.env.NODE_ENV !== 'production'` 時，error boundary 會直接顯示 stack（見 `src/app/error.tsx`），免去查 digest。

---

## 測試覆蓋

| 種類 | 數量 | 範圍 |
|------|------|------|
| Unit | 20 | errors, safe-action, recurrence, conflicts |
| Integration（live Supabase） | 13 | RLS 隔離、EXCLUDE 約束、recurring rules、atomic booking、staff isolation |
| 資料庫（PGlite 本機模擬，`npm run test:db`） | 23 檔 | 全部 migration 可執行與可重跑、活動報名、預約流程 v2 第 2 階段、堂數調整與標未出席（`apply_class_delta`、`mark_no_show_bookings`）等（見「資料庫測試」） |

E2E（Playwright，`tests/e2e/`）：正式站部署後只跑 `.github/workflows/e2e.yml` 白名單裡的唯讀測試檔；會寫資料的檔不在白名單，要手動跑：
- `tests/e2e/booking-flow-v2-p1.spec.ts`（第 1 階段）＋ `tests/e2e/bfv2-fixture.ts`（測試資料的建立與清除）。
- `tests/e2e/booking-flow-v2-p2.spec.ts`（第 2 階段：請假、代改期、學員臨時取消、成班、關閉時段等 9 個案例）＋ `tests/e2e/bfv2-p2-fixture.ts`。**會寫正式資料庫**（建立／刪除 `bfv2e2e-p2-` 開頭的測試團隊與帳號，跑完斷言殘留為 0）；已寫好、**尚未執行**，要等第 2 階段 SQL 在正式庫執行並部署後才能跑，跑之前要先經 terry 同意，不可加進正式站白名單。

---

## 規格與計畫

- 規格：[`docs/superpowers/specs/2026-05-21-quickreserve-redesign-design.md`](docs/superpowers/specs/2026-05-21-quickreserve-redesign-design.md)
- 計畫：[`docs/superpowers/plans/`](docs/superpowers/plans/) — Plan 1 完整 task 分解；Plan 2-7 為小型 spec

完成的 7 個 git tags：
- `plan-1-foundation`
- `plan-2-services-and-calendar`
- `plan-3-recurring-and-bulk`
- `plan-4-booking-flow`
- `plan-5-staff-management`
- `plan-6-notifications`
- `plan-7-platform-and-polish`（最終）

---

## 已知限制 / 後續可做

- **金流**：尚未整合（Stripe / ECPay / LINE Pay）
- **多時區**：MVP 只支援 Asia/Taipei
- **多層助教**：DB schema 已預留 `parent_member_id`，UI 只支援一層
- **檔案匯入**：CSV / iCal / Google Calendar 同步未做
- **LINE 通知**：規格保留，目前只有 Web Push
- **Rate limit**：尚未串 Upstash，但 spec 已設計（L1 防護）
- **Sentry**：尚未串接，目前僅 `console.error`

---

## 授權 / 維護

Personal project, all rights reserved. terry@webplus.com.tw
