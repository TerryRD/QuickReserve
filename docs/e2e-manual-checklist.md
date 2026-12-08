# Manual E2E Checklist — 2026-05-28 Phase 1 ship

四個角色按表操作一遍,每項都有「應該看到什麼」可對。預計 30~45 分鐘走完。

> **Production URL:** https://quick-reserve-mu.vercel.app/
>
> **每個測試帳號密碼都是** `Test1234!`(由 `scripts/seed-test-data.mjs` 種出來)

---

## 通用驗收(每頁都要看)

每打開一頁,順手檢查:

- [ ] **黑白主軸** + 鮮黃 accent 只在「punctuation」(badge / kicker dot / 強調 underline / NEXT-UP / accent CTA / POPULAR pill / yellow side bar)
- [ ] **Direction C 字型** 載入:大標 `Anton`(英文 condensed)、CJK `Noto Sans TC`(粗體混合用 font-cjk)、mono `Space Mono`(kicker / 標籤 / time)
- [ ] **18px radius cards** + 陰影 `0 8px 24px -18px rgba(0,0,0,0.18)`
- [ ] **999px pill buttons** for primary CTA
- [ ] **Dark mode 切換**(畫面右上 ThemeToggle 三態:日/夜/系統)— 切過去不應該有「殘留亮色塊」或「文字看不清」
- [ ] **三斷點**(用 DevTools resize):desktop ≥1280 / tablet 768 / mobile 375 都不破版

---

## 🛠️ 平台管理員(`terry@webplus.com.tw`)

### `/platform/dashboard`
- [ ] 上方 mono kicker `PLATFORM · 平台後台`
- [ ] 大 display 標題「平台儀表板」
- [ ] **6 個 KpiCard 網格**(啟用租戶 / 使用者總數 / 預約紀錄總數 / 待確認預約 / 推播訂閱數 / 平台管理員)
- [ ] 待確認預約 > 0 時整張 card 有 `border-accent`(黃邊)(預約流程 v2 第 2 階段起新預約一送出就成立,這裡只剩改版前的舊資料與 seed 刻意保留的 1 筆)
- [ ] 左邊 sidebar:`QRMark` logo + 「QuickReserve · PLATFORM · 平台後台」mono 標
- [ ] sidebar 底部 ThemeToggle 三態切換正常

### `/platform/tenants`
- [ ] Kicker + display h1「租戶管理」
- [ ] 中間 InviteCoachForm 卡片正常
- [ ] 下方 SectionHead「TENANTS · ALL TENANTS」+ 租戶列表 table
- [ ] 點任一租戶 → `/platform/tenants/[id]` drill-in 正常

### `/platform/bookings`
- [ ] Kicker + display h1「全平台預約」
- [ ] **Pill 風格 segmented filter**(全部 / 待確認 / 已確認 / 已出席 / 未出席 / 已取消)— 點切換有 query param
- [ ] 旁邊 tenant filter dropdown 過濾
- [ ] Table 用 mono uppercase tracking 表頭、`StatusBadge` 4 狀態
- [ ] 沒資料時顯示 `EmptyState`(dashed 框 + Bell icon)

---

## 🏓 教練 Owner(`demo-coach-wang@example.com`)

### `/dashboard`(P3-1 重頭戲)
- [ ] **黑底 hero card** 佔 hero 區、右上半透明黃色大圓裝飾
- [ ] 上面 mono kicker `DASHBOARD · 日期 · 教練名`
- [ ] 大 display 早安/午安/晚安 + 教練名 + 黃圓點
- [ ] hero 內 3 顆按鈕:**黃 pill accent**「開啟今日行事曆」+ outline「建立可用時段」+ ghost「新增 N 堂課」
- [ ] hero 下方:**4 個 KpiCard**(本週待確認 / 本週時段 / 今日預約 / 本月新學員)
- [ ] **兩欄 layout**(lg 寬):左 Today timeline + 右 Pending column(上:待處理的請假申請;下:待確認預約)
- [ ] Today timeline:每個 row time 用 `font-display tabular-nums`,**NEXT UP row 黃底**,團班 row 右側 GROUP/N/M badge
- [ ] Pending column 的「**待處理的請假申請**」卡:列最多 3 筆(學員名 + 「請假申請」黃色 badge)+「查看全部請假申請 →」link;沒有時顯示「目前沒有請假申請」;助教只看到自己時段的
- [ ] Pending column 的「待確認預約」卡:列 3 筆 + 底下「查看全部待確認 →」link(seed 會有王教練的 1 筆示範資料)
- [ ] 條件式:本週時段 < 5 時下方出現 **muted-bg Quick Action card**
- [ ] 條件式:tenant.description 空時出現 **dashed EmptyState**

### `/calendar` 三視圖
- [ ] 切 `?view=week`:7 欄日期 grid + slot 卡片
- [ ] 切 `?view=list`:by-date 分組 list
- [ ] 切 `?view=month`:**新 MonthView** 6×7 grid + 每日小點 + 今日 highlight + 衝突警告 icon + 點 cell 跳該週 list
- [ ] **Slot popover** 點 slot 還能彈出 detail(誰預約了、刪除/編輯按鈕)
- [ ] **Owner filter chip**:URL 加 `?member=<staff-id>` 過濾,旁邊出現 dismissible chip
- [ ] 衝突 / 群班 N/M badge 視覺正常
- [ ] Slot popover(預約流程 v2 第 2 階段):團班顯示已預約人數與成班狀況;學員名單每列有「明細」「代改期」;開課前、沒有人簽到的時段有「關閉時段」(有預約時原因必填,關閉後各退回 1 堂並通知學員)
- [ ] **助教看別的教練的不可用時間**(看板第 8 題;上線 SQL `20261205100100_team_unavailable_times.sql` 執行後;先讓 Owner 登記一段不可用、時間內有 Owner 的時段):助教「檢視」勾選 Owner → 那個時段有 ⚠;點開只寫「此時段與不可用時間衝突。」,沒有原因;助教自己撞到的照舊帶原因;Owner 看助教的照舊帶原因
- [ ] **活動擋時段**(規格 §13.1;先建一場自己帶、開放報名的活動,活動期間各放一個沒人預約與有人預約的時段)
  - [ ] 週檢視:沒人預約的時段是斜線灰底、寫「不開放預約」;有人預約的顏色照舊、前面有 ⚠ 與黃框;滑過看得到活動名稱
  - [ ] 點開沒人預約的:狀態是灰色「不開放預約」+灰色說明;點開有人預約的:狀態照舊+黃色說明;按鈕(關閉、刪除、代改期)照舊
  - [ ] 列表檢視與週檢視的「+N」清單:沒人預約的小標是灰色「不開放預約」;有人預約的小標照舊、名稱前一個 ⚠(撞到不可用事件時也只有一個)
  - [ ] 月檢視沒有變
  - [ ] 同團隊別的教練同時間的時段不受影響;把活動取消後重新整理,標示消失
  - [ ] 「+ 新增時段」新增一個跟活動重疊的時段:視窗不關,顯示「已新增時段」、服務與日期時間、黃框提醒,按「知道了」關掉;再打開是空白表單。按外面或 Esc 關掉也一樣
  - [ ] 新增一個沒撞到活動的時段:照舊直接關、跳「已新增時段」
- [ ] **活動名單頁、編輯活動頁的已佔名額**:跟活動清單上的數字一致(待付款過了保留期限的不算)

### `/bookings` 與預約明細(預約流程 v2 第 2 階段)
- [ ] 篩選 7 顆:全部 / 待確認 / 已確認 / 請假申請 / 已出席 / 未出席 / 已取消
- [ ] 已確認、未開課的卡片有「取消」「代改期」;有審核中請假申請的卡片有標記與「處理請假」;待確認(只剩舊資料)有「確認」「拒絕」
- [ ] 清單卡片**沒有**「學員臨時取消」;Owner 在明細頁、過了取消期限到開課前才看得到
- [ ] 「代改期」→ `/bookings/<id>/reschedule`:只列同服務、未開課、有名額的時段(含其他成員的);原因必填;「確認改期」後 toast「已改期」
- [ ] 明細頁處理請假:單選「同意改期／同意退回／不同意」+ 處理說明(選不同意時必填)+「送出處理」;學員沒附時段時「同意改期」不能選
- [ ] 助教看別人時段的預約:沒有任何按鈕

### `/services`
- [ ] 上方 **segmented tab pill**(全部 / 一對一 / 團班)— 按 max_capacity 過濾
- [ ] 2~3 欄 grid + 每張 `ServiceCard`:大 display 服務名 + 價格大字 + 副 description
- [ ] 群班 service card 底部多一條 **CAP / MIN / CXL 3 欄參數區**(`max_capacity` / `min_attendance` / `cancel_deadline_hours`)
- [ ] 最後一格 **dashed 新增服務 placeholder** card(點開 ServiceFormDialog)

### `/customers`(P3-4 大頭)
- [ ] GET-form 搜尋(姓名 / 電話 substring),有 q 時旁邊出現「✕ 清除」
- [ ] **Status filter chip**(全部 / 啟用 / 封鎖)— 每個 chip 旁顯示 count
- [ ] 列表 row 卡片:左 avatar 圓圈含 initial + 名字 + StatusBadge(封鎖時)+ 統計(BOOKINGS / BALANCE / LAST SEEN)
- [ ] 點任一 row → **右側 Sheet drawer 滑出**
- [ ] Drawer 內:PACKAGES section 每筆剩餘堂數顯示「N/M 堂」+ **進度條** + 期限;BOOKINGS section 列最近 10 筆 + StatusBadge;ACTIONS 區 BlockButton 還在

### `/packages`
- [ ] **segmented tab**(全部 / 一對一 / 團班 / 草稿)
- [ ] **按服務分組** — 每組 SectionHead + 內含 2~3 欄 PackageCard grid
- [ ] PackageCard:`is_popular` 顯示 **黃色 POPULAR pill** 右上角;`is_active=false` 顯示 outline「草稿」badge
- [ ] 每組最後 **dashed 新增 N 堂課 placeholder**(點開預選該 service)

### `/packages/pending`
- [ ] 上方 **4 KpiCard 列**(總待審 / 等待最久 / 本週新進 / 本月通過)— 總待審 > 0 時 accent border
- [ ] **第一筆 PurchaseRow 有 accent ring + 黃色 tint**(強調最舊)
- [ ] 確認 / 拒絕按鈕還能用(本來就有的 action)

### `/notifications`(P3-7 重寫;2026-11 改為站內通知清單)
- [ ] **這是通知清單不是設定頁**
- [ ] 側欄項目叫「**通知**」(鈴鐺圖示),有未讀時右側顯示未讀則數
- [ ] 手機:選單按鈕有未讀時顯示小紅點;打開選單後「通知」旁有未讀則數
- [ ] **4 個 tab**(全部 / 預約 / 購課 / 系統)按 type prefix 過濾;tab 上只有中文
- [ ] 每則顯示**標題 + 內文 + 時間**;畫面上沒有英文代碼、通道或狀態字樣
- [ ] 沒有內文的舊通知:只顯示通知名稱
- [ ] **未讀:左側黃色側條 + 字重粗**(由 `read_at` 決定);已讀較淡
- [ ] 點一則未讀 → 標為已讀、未讀數減少,有連結時前往該頁
- [ ] 「全部標為已讀(N)」可用;沒有未讀時不顯示
- [ ] 右上「推播偏好」outline button 跳 `/settings/notifications`
- [ ] EmptyState 顯示「沒有通知」when filter 沒結果
- [ ] 學員送出購買申請 → 教練這頁出現「新的購買申請」,點了到 `/packages/pending`

### `/settings/profile`
- [ ] 上方 Kicker + h1 + **SubNav**(公開頁 / 通知 / 作息 / 重複)4 個 pill,當前 active
- [ ] **6 個 numbered sections**:左 64px 黑圓 + 編號(01 BASIC / 02 HERO META / 03 CONTACT / 04 ABOUT / 05 VIDEO / 06 GALLERY),右 fields
- [ ] **02 HERO META 三欄輸入**:執業年資 / 創立年份 / 城市(P1 新 column)
- [ ] **底部 sticky save bar**:`fixed bottom-0` 對齊 sidebar `md:left-[240px]`,顯示 「已同步 / 有未儲存的變更」+ 取消 + 儲存 pill button
- [ ] 改任何欄位 → bar 變「未儲存」+ accent 圓點;儲存後變回同步
- [ ] 儲存後刷新 → 公開頁 `/<slug>` hero meta line(EST / YRS / TAIPEI)出現

### `/settings/notifications`(P4-2 新建)
- [ ] SubNav active 在「通知」
- [ ] 上方 **Web Push 訂閱卡**(PushOptIn)+ 啟用按鈕(瀏覽器同意 push 權限後 endpoint 寫進 push_subscriptions)
- [ ] **已訂閱裝置列表**:看到 UA-parsed 裝置名 + 「最後使用」+ 移除 button
- [ ] **推播的事件**:每個事件一個滑動開關(新預約 / 預約已確認／已成班 / 預約取消 / 預約改期 / 請假申請 / 購買申請 / 每週摘要);沒有「站內」欄、沒有「購買申請結果」
- [ ] **勿擾時段**用開關啟用(打開帶 22:00 到 07:00)+ 兩個 time input,跨午夜可設;說明是「勿擾時段內不推播,通知仍會出現在站內的通知清單」
- [ ] Owner 才看得到「課前簽到提醒」,位置在勿擾時段之後、儲存列之前;是滑動開關(不是勾選框),切換後立刻存
- [ ] 「儲存設定」按鈕 → toast「已儲存通知偏好」+「已儲存 HH:MM:SS」;重新整理後開關狀態不變

### `/calendar/availability`
- [ ] SubNav active 「作息」
- [ ] **3 個 SectionHead 區段**(01 TEMPLATES / 02 EVENTS / 03 PREVIEW)
- [ ] 模板 cards 18px radius + token-coloured 啟用 badge(accent 黃,不是 emerald)
- [ ] 不可用事件 list 跟既有 dialog 正常
- [ ] 預覽展開後 chip 用 mono + muted-bg(不是綠)

### `/calendar/rules`
- [ ] SubNav active 「重複」
- [ ] 規則 card:每筆有 icon block + mono freq kicker(WEEKLY · 每週 / BIWEEKLY · 雙週 / MONTHLY · 每月 / CUSTOM · 自訂)
- [ ] 「新增規則」dialog 內 **segmented 4 chip type**(可看到 code label like `WKLY`)+ weekday picker token-coloured + **3 種結束條件 pill**(COUNT / UNTIL / INFINITE)
- [ ] 預覽 / 衝突 callout 已 retokenize(無 blue-50 / red-50)

---

## 🤝 教練 Staff(`demo-staff-ming@example.com`)

(隸屬於林教練)

- [ ] 登入後 chrome 還是 tenant sidebar
- [ ] `/dashboard` 跟 Owner 一樣但 KPI 數字只算自己
- [ ] `/calendar`:**看不到「成員 filter」**(只有 Owner 有此功能)
- [ ] `/settings/profile`:**進不去**(redirect 或 forbidden — 只有 Owner 能改租戶資料)
- [ ] `/settings/notifications`:可用,設自己的 notification preferences
- [ ] `/notifications` inbox 可用
- [ ] `/services` `/customers` `/packages` `/packages/pending` 都能看,但 mutation 動作(刪除 service、確認 purchase 等)可能受限 — 看具體 server action 行為

---

## 👤 學員 Customer(`demo-student-ming@example.com`)

### 公開頁 `/demo-wang-coach`(P2-1 大頭)
未登入也可瀏覽。
- [ ] **Hero**:`Badge variant="yellow" COACH` + `/slug` mono · 大 display 英文 slug(uppercase Anton)+ 黃圓點 · CJK 中文名 + 「教練 / COACH」mono 副標
- [ ] **Hero meta line**(若 Section 02 填過):`EST 2018 · 7 YRS · TAIPEI · 內湖`
- [ ] **Avatar + subtitle 配對排版**
- [ ] **Contact pills** row(Mail / Phone / LINE / Note,visible 時),mono 字體,secondary bg
- [ ] **AuthCta**(若 logged out):「登入預約」`PrimaryCtaLink` + 「建立帳號」outline
- [ ] **BIO** + **VIDEO**(若 tenant.intro_video_url 有設) + **GALLERY** sections
- [ ] **Services** section(muted bg) — 3 欄 service cards
- [ ] **SlotPicker**:`DateRibbon` 橫向 chip row + `TimeChip` 4 state(open / full / group / selected)
- [ ] **選到時段 → 黑底 selected slot recap bar 出現**(大 display 時段 + 服務 + 「前往預約」accent button)
- [ ] **Footer**:`QRMark` + mono 文字 + 購買堂數/我的預約/登入 navi

### 公開頁改期模式 `/demo-wang-coach?reschedule=<bookingId>`
- [ ] 上方出現 **黃色 RescheduleBanner** + Calendar icon + 退出 link
- [ ] 標題改成「改期模式 · 選好新時段送出後，原預約會取消，新預約立即成立」
- [ ] 原預約已不能自己改期(過了取消期限、團班剛好達開班人數、已送請假申請…)時,一進來就顯示說明並提供回預約明細的連結,不讓學員選時段
- [ ] 選到新時段時 recap bar 的 CTA 文字變「**改期到此時段**」
- [ ] 改期模式下點任一張服務卡（含原本那張）、換日期、切月份，黃色 RescheduleBanner 都還在；送出後「我的預約」裡原預約變成已改期、只多一筆新預約，剩餘堂數不變（不會多扣一堂）
- [ ] 改期確認頁（`/book/<slotId>?reschedule=<bookingId>`）按左上教練名稱回教練頁，仍在改期模式；改期中時段已被約走時，提示卡的「回教練頁」也仍在改期模式；登入過期時，登入後回到同一個改期確認頁

### `/demo-wang-coach/packages`
- [ ] 按服務分組,每組 SectionHead
- [ ] `is_popular` 的 N 堂課顯示 **黃色 POPULAR pill 含 Star icon** 右上角
- [ ] 點「購買這個 N 堂課」→ **in-card 表單展開**(不是 modal)
- [ ] **付款狀態 segmented**(2 chips:claimed_paid / awaiting_payment)— 第 3 種「部份付」現在沒有(deferred)

### `/book/<slotId>`(P2-3)
- [ ] **大 display slot card**:`EEEE, MMM dd` mono kicker + 大字時間 + CJK 服務名/時長
- [ ] 有剩餘堂數時:**radio cards 每張顯示「remaining/total 堂」+ 進度條**(注:目前是 read-only,RPC 自動選最舊的)
- [ ] 沒有剩餘堂數時:**dashed EmptyState** + Package icon + 「去購買堂數」CTA 跳 `/<slug>/packages`
- [ ] **Cancellation policy frame**(muted-40 bg + mono kicker)正常顯示 `cancel_deadline_hours`:「開始前 N 小時以上可自己取消或改期，堂數退回；之後要送請假申請，由教練決定。」
- [ ] 頁首說明「確認資訊後送出，預約立即成立。」;送出按鈕是「**確認預約**」(不是「送出預約申請」);送出後在我的預約顯示「已確認」
- [ ] 到期日早於上課時間的堂數卡標「到期日早於上課時間，這堂課不能用」,不能選
- [ ] **被活動擋住的時段**(先在教練端建一場開放報名的活動,複製活動期間某個時段的 `/book/<slotId>` 連結):打開看到卡片「無法預約／這個時間不能預約／這個時間有活動，不能預約」,沒有表單;登出後打開一樣看到這張卡片(不先導去登入);改期模式 `?reschedule=` 也一樣

### `/login`(P2-4)
- [ ] **Split layout** — 左 form + 右 SidePanel(灰底 + 大 display 「登入　WELCOME BACK」+ 編號 lines)
- [ ] **`<Kicker>STEP 01 · LOGIN`** 在 form 上方
- [ ] h1「歡迎回來」font-display + cjk
- [ ] **Pill submit button** with inline arrow(`withArrow="inline"`)+ 旁邊「建立帳號」outline pill
- [ ] 帶 `?signedup=1` 進來 → 頂端出現 **accent 黃 banner**「SIGNED UP · 註冊成功!」

### `/signup`
- [ ] 跟 login 相同的 split + Kicker pattern
- [ ] 帶 `?invite=<token>` → 出現 accent banner「INVITED」(目前沒顯示 tenant_name,deferred)
- [ ] Submit 後跳 `/login?signedup=1` 或自動 sign-in

### `/my-bookings`(P2-6)
- [ ] 上方 **4 KpiCard 列**(本週 / 待回覆 / 已出席 / 已取消)— 待回覆 > 0 時 accent border
- [ ] 中間「我的教練」聚合區
- [ ] 下方按時間群組,每組 header 用 **`<DateStrip>` primitive**(今日 / 本週 / 之後 / 已過)+ count
- [ ] 每筆 booking card:date strip + status badge + 服務名 + 時間 + **改期 link**(active booking 才有)
- [ ] **改期 link 帶 `?service=<id>&reschedule=<bookingId>` 跳教練 `/<slug>`**
- [ ] 團班卡片:未成班寫「尚未成班（2/3）。M/D（週）HH:mm 前未達 3 人，這堂課會自動取消並退回 1 堂。」;已成班寫「已成班，確定開課。」
- [ ] 過了取消期限的已確認預約:沒有「改期」「取消預約」,改顯示「已過取消期限，取消或改期需要教練同意。」+「**請假申請**」按鈕
- [ ] 請假申請對話框:請假原因必填;「想改到哪個時段」(選填,同課程、接下來 14 天有名額);送出後卡片寫「已送出請假申請，等教練回覆。教練在開課前沒處理，就視為不同意。」+「撤回」
- [ ] 已取消卡片只寫「取消類別・誰決定的」(例:請假・教練同意、教練取消・關閉時段、臨時取消・教練登記)+ 堂數結果(已退回 1 堂／已改發補堂 1 堂／不退回／已改期),不顯示原因
- [ ] 上方 KPI「待回覆」仍在(第 2 階段新預約不會是待確認,通常是 0)

### `/account/notifications`(舊路徑 `/settings/notifications` 已被 tenant 用)
- [ ] 可達(P4 route fix 後)
- [ ] PushOptIn + 推播的事件(每個事件一個開關:預約已確認／已成班 / 預約取消 / 預約改期 / 請假申請 / 購買申請結果 / 每週摘要;沒有「新預約」「購買申請」)+ 勿擾時段開關 + 「儲存設定」;與教練端同一套元件

### 頁首鈴鐺 + `/my-notifications`(2026-11 新增)
- [ ] 學員每一頁的頁首都有鈴鐺;有未讀時顯示未讀則數
- [ ] 點鈴鐺 → 跳出小視窗,列最近 5 則(標題 + 內文 + 時間);**打開不會把通知標為已讀**
- [ ] 點其中一則 → 標為已讀、前往相關頁面
- [ ] 點「看全部通知」→ `/my-notifications`
- [ ] `/my-notifications`:列全部通知 + 「全部標為已讀」+ 「推播偏好」跳 `/account/notifications`
- [ ] 沒有通知時顯示「沒有通知」

---

## 跨角色 / 安全驗收

- [ ] 學員試打 `/dashboard` → 應該 redirect to `/login?redirect=/dashboard`
- [ ] 學員試打 `/platform/dashboard` → 同上 redirect
- [ ] 學員試打 `/packages` → redirect(P4 middleware fix 後不會 500)
- [ ] 學員試打 `/account/notifications` → 自己可以,但 unauth 也 redirect 到 login
- [ ] 未登入試打 `/my-notifications` → redirect 到 login
- [ ] 助教試打 `/settings/profile` → forbidden
- [ ] 教練 A 試打教練 B 的 `/dashboard` → 看到自己的(因為 dashboard 走 session,自動帶自己的 tenant)

## 已知限制(不必驗,看到不要當 bug)

- `/book` 剩餘堂數 radio 是視覺只讀(RPC 強制選最舊到期的 — Phase 2)
- `/signup?invite=` banner 沒顯示 tenant_name(沒 public endpoint — Phase 2)
- Web Push 真實訂閱(瀏覽器 permission + push)目前只有 UI 殼,不會實際 push — Phase 2
- Calendar slot popover 沒有 live conflict-detection inline(Phase 2)

## 找到 bug 怎麼回報

格式建議:

```
[頁面] /dashboard
[斷點] mobile 375
[模式] dark
[期望] hero card 黑底 + 右上黃圓裝飾
[實際] 黃圓沒看到
[備註] Chrome 128 / Windows
[screenshot] [貼圖]
```

我這邊就能 reproduce + fix。
