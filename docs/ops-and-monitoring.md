# 維運、自動化檢查與告警設定手冊

本專案內建四項**皆可在免費額度內運行、且不浪費 Neon／Vercel 流量**的維運機制。除 CI 外，其餘項目皆為「選填環境變數／Secrets」啟用：**未設定時自動安靜略過**，不影響網站功能，也相容公開 repo（例如朋友自架站）。

| 機制 | 程式／設定位置 | 額外吃 Neon？ | 額外吃 Vercel？ |
| :--- | :--- | :---: | :---: |
| 1. 自動化 CI | `.github/workflows/ci.yml` | 0 | 0 |
| 2. 錯誤追蹤與日誌留存（Sentry） | `src/sentry.*.config.ts`、`src/instrumentation*.ts`、`next.config.ts` | 0 | 0（出錯才送事件） |
| 2b. 輕量錯誤通知（Discord Webhook，可選備援） | `src/lib/core/alert.ts`、`src/lib/core/api-error.ts` | 0 | 平常 0（出錯才發 1 次） |
| 3. 每日排程警報（Healthchecks.io） | `src/app/api/cron/audit-cleanup/route.ts`、`src/lib/core/healthcheck.ts` | 0（搭 03:00 排程） | 0（同次請求送 ping） |
| 4. 每週異地備份（PG 18 → R2） | `.github/workflows/db-backup.yml` | 極低（03:01 搭順風車） | 0（跑在 GitHub Actions） |

> 💡 **為什麼刻意不設「每 5 分鐘存活探測 `/api/health`」？**
> 全站請求都會經過 `src/proxy.ts` 查維護狀態（會連資料庫）。每 5 分鐘探測一次除了每月多出約 8,640 次 Vercel 請求，也容易讓 Neon 無法休眠而燒光免費 Compute Hours。已有「錯誤即時通知 ＋ 每日排程心跳」即涵蓋主要風險。

---

## 快速上手：從零啟用設定順序（約 8 分鐘）

每一步彼此獨立、做完一步就多一層保護；依這個順序做最順手（細節見下方各章節）：

1. **建 Discord Webhook（1 分鐘）**：私人頻道 → **編輯頻道 → 整合 → Webhook → 新建 Webhook → 複製網址**（後面 Vercel、Healthchecks.io、GitHub 都可以共用這條）。
2. **註冊 Sentry 並拿 4 個值（3 分鐘）**：到 [sentry.io](https://sentry.io) 建 **Next.js** 專案，記下：
   - **DSN**（`Settings → Projects → 專案 → Client Keys (DSN)`）
   - **Org slug**（網址裡的組織代稱）與 **Project slug**（專案設定頁的 Project Slug）
   - **Auth Token**（左上角頭像 → `User Settings → Auth Tokens → Create New Token`，勾 `project:releases` 與 `org:read`）
3. **註冊 Healthchecks.io（2 分鐘）**：建 1 個 Check（Period `1 day`、Grace Time `1 hour`）→ **Integrations → Discord** 貼步驟 1 的 Webhook → 複製 **Ping URL**。
4. **把值一次填進 Vercel（2 分鐘）**：專案 → **Settings → Environment Variables**（勾 **Production**，順便確認原本的 `CRON_SECRET` 也有設）：
   - `NEXT_PUBLIC_SENTRY_DSN`、`SENTRY_ORG`、`SENTRY_PROJECT`、`SENTRY_AUTH_TOKEN`
   - `ALERT_WEBHOOK_URL`（步驟 1 的 Discord Webhook）、`ALERT_SITE_NAME`（例：`正式站`）
   - `HEALTHCHECK_CRON_URL`（步驟 3 的 Ping URL）
5. **部署生效並驗證**：推上線或到 Vercel 按 **Redeploy**（一定要重新部署，環境變數與 Source Map 上傳才會生效），再依[第五節](#五設定完成後的驗證方式全部做完約-3-分鐘)跑一次驗證確認全通。
6. **（選做，可稍後補上）每週異地備份**：照 [`docs/backup-restore.md`](./backup-restore.md) 建 Neon 唯讀帳號、私有 R2 bucket 與 5 個 GitHub Secrets，到 GitHub Actions 手動跑一次驗證。

---

## 一、自動化 CI（無需設定，推上 GitHub 即生效）

- **檔案**：`.github/workflows/ci.yml`
- **觸發時機**：推送到 `main`、`test`，開 Pull Request，或於 GitHub Actions 手動觸發（同分支新推送會自動取消舊任務，省額度）。
- **執行步驟**：
  1. `npm ci`
  2. `npx prisma generate`（使用假 `DATABASE_URL`，不連真實資料庫）
  3. `npx next typegen`（產生 Next.js 路由型別）
  4. `npm run lint`（ESLint，要求 0 問題）
  5. `npx tsc --noEmit`（TypeScript 型別檢查）
  6. `npm run test`（Vitest 單元測試）
- **發版防呆提醒**：若該次變更包含 `prisma/schema.prisma`、`scripts/migrate-*` 或 `.env.example`，會在 Actions 執行摘要自動列出上線前提醒。
- **為什麼不在 CI 跑 `next build`**：卡盒頁預先渲染會查資料庫，避免把資料庫連線放進 CI Secrets；`next build` 由本機推送前手動執行與 Vercel 部署時把關。

### 整合測試與 CDP 巡檢（較慢，不在每次推送跑）

- **檔案**：`.github/workflows/integration.yml`，約 20～30 分鐘；私人 repo 每月免費 2,000 分鐘，所以只在下面三種時候跑：
  1. **手動**：GitHub → Actions →「整合測試與 CDP 巡檢」→ **Run workflow**（上線 main 前建議跑一次；可勾選要不要跑 CDP）。
  2. **推到 test 時 commit 訊息含 `[full-ci]`**（不含就整個略過，不吃額度）。
  3. **每週一 04:00**（台灣時間）在 main 自動跑一次。
- **環境**：GitHub 提供的臨時 PostgreSQL 18（`prisma db push` 建表，跑完就丟），網站跑正式建置（`npm run build` → `next start`）；不連 Neon、不需要任何 Secrets。
- **失敗時**：到該次執行頁面下方 **Artifacts** 下載截圖、CDP 報告與伺服器日誌（保留 14 天）。
- 負載測試（`npm run load`）不放 CI：要打真的 Vercel test 站才準，需要時手動跑。

---

## 二、線上錯誤追蹤與 30 天日誌留存（Sentry 免費版，推薦）

解決 Vercel 免費版 Logs 短期就過期的問題：保留 **30 天**完整錯誤堆疊、自動合併同類錯誤與發生次數、同時收錄伺服器端 `console.warn` / `console.error` 與前端瀏覽器錯誤，並在建置時上傳 Source Map 還原成 TypeScript 原始檔名與行號。

- **省額度與隱私預設**：
  - `tracesSampleRate: 0`（關閉效能追蹤，只專注收錯與錯誤日誌，不拖慢網站也不燒配額）
  - 關閉 Session Replay（不錄製群友畫面、縮小前端 bundle）
  - 關閉個資與敏感欄位收集（`dataCollection` 關閉 `userInfo`、`cookies`、`httpHeaders`、`httpBodies`、`urlQueryParams`、`databaseQueryData`）
  - 沒設 `NEXT_PUBLIC_SENTRY_DSN` 時完全停用；沒設 `SENTRY_AUTH_TOKEN` 時自動跳過 Source Map 上傳（本機、CI、朋友站零影響）

### 推薦搭配方式（最實用、全免費）

- **Sentry（`NEXT_PUBLIC_SENTRY_DSN` + Source Map）**：負責「**留存 30 天完整錯誤紀錄**」——晚上要修 bug 時，打開就能看發生次數、時間分佈、前後端堆疊（還原成 `.ts` 原始行號）與伺服器 `console.warn` / `console.error`。
- **Discord Webhook（`ALERT_WEBHOOK_URL`）**：負責「**手機即時跳通知**」——出事幾秒內就在私人 Discord 頻道看到提醒，再點進 Sentry 查詳細堆疊（不受 Sentry 免費版整合限制）。
- 如果你習慣直接收 **Sentry 的 Email 通知**，Vercel 也可以不填 `ALERT_WEBHOOK_URL`。

### 首次設定步驟（照順序點即可）

1. 到 [sentry.io](https://sentry.io/) 免費註冊（選 **Developer** 免費方案，每月 5,000 筆錯誤、保留 30 天）。
2. 建立專案：點 **Create Project** → 平台選 **Next.js** → 輸入專案名稱（例如 `card-preorder`）→ 建立。
3. 取得要填進 Vercel 的 **4 個值**：
   - **`NEXT_PUBLIC_SENTRY_DSN`**：左側 **Settings → Projects → 你的專案 → Client Keys (DSN)**，複製整條 `https://...@....ingest...sentry.io/...`。
   - **`SENTRY_ORG`**：看網址列 `https://<org>.sentry.io/...` 或 `sentry.io/organizations/<org>/` 裡的 `<org>`（英文代稱）。
   - **`SENTRY_PROJECT`**：看專案設定頁的 **Project Slug**（例如 `card-preorder`）。
   - **`SENTRY_AUTH_TOKEN`**：點左上角頭像 → **User Settings → Auth Tokens → Create New Token**，權限至少勾 **`project:releases`** 與 **`org:read`**，建立後立刻複製（只會顯示一次）。
4. 到 Vercel 專案 → **Settings → Environment Variables**，把這 4 個變數加上（建議先勾 **Production**；若測試站也想分開收錯，可同樣勾 **Preview**，Sentry 會自動用 `environment` 區分 `production` 與 `preview`）：

| 變數名稱 | 必填 | 說明 |
| :--- | :---: | :--- |
| `NEXT_PUBLIC_SENTRY_DSN` | 啟用時填 | Sentry 專案 DSN（前後端共用，未設即停用） |
| `SENTRY_ORG` | 上傳 Source Map 時填 | Sentry Organization slug |
| `SENTRY_PROJECT` | 上傳 Source Map 時填 | Sentry Project slug |
| `SENTRY_AUTH_TOKEN` | 上傳 Source Map 時填 | 建置上傳 Source Map 用的 Token（上傳完自動刪除 `.map` 檔，不公開原始碼） |

5. 到 Vercel → **Deployments**，對最新一筆部署點 **Redeploy**（一定要重新部署，新的環境變數才會生效，且建置時會自動上傳 Source Map）。

---

## 二（搭配／備選）、Discord Webhook 即時推播

讓 API 500、資料庫斷線、頁面崩潰在**幾秒內跳到你手機的 Discord**（可與 Sentry 同時開啟：Discord 負責即時響鈴，Sentry 負責留存 30 天詳細堆疊）。

### 設定步驟

1. 在 Discord 建立一個只有自己看得到的私人伺服器與文字頻道（例如 `#系統告警`）。
2. 進頻道設定 → **整合（Integrations）→ Webhook → 新建 Webhook → 複製 Webhook 網址**。
3. 到 Vercel 專案 → **Settings → Environment Variables** 新增：

| 變數名稱 | 必填 | 範例值 | 說明 |
| :--- | :---: | :--- | :--- |
| `ALERT_WEBHOOK_URL` | 啟用時填 | `https://discord.com/api/webhooks/...` | 剛複製的 Discord Webhook 網址（僅接受官方 Discord `https://` 網址） |
| `ALERT_SITE_NAME` | 選填 | `正式站` / `測試站` | 通知標題用的站名；沒設時自動用 Vercel 正式網域 |

4. 到 Vercel **Redeploy** 生效。

### 保護與防洗版機制
- **不報一般商業規則錯誤**：繼承 `UserFacingError` 的錯誤（例如庫存不足、已截單）不會觸發通知。
- **不送個資與機密**：自動剝除網址 query string（避免 OAuth code / 參數外洩）、遮罩連線字串密碼與 Bearer Token、防止 `@everyone` / `@here` 標記。
- **5 分鐘節流**：同一個錯誤指紋 5 分鐘內最多通知 1 次，避免資料庫短暫中斷時頻道洗版。
- **不拖慢主請求**：API 端透過 `after()` 背景送出、3 秒逾時；失敗只記 `console.error`。

---

## 三、每日排程存活回報（Healthchecks.io）

Vercel 每日台灣時間 03:00（`vercel.json` 設 UTC `19:00`）會自動呼叫 `/api/cron/audit-cleanup`，清除過期的操作紀錄、過期分卡連結與 30 天前的下單送出紀錄。

如果忘記設 `CRON_SECRET`（會靜默回 401）或排程沒跑／執行失敗，靠 Healthchecks.io 的「逾時未報到即告警（dead-man's switch）」立刻抓出來。

### 設定步驟

1. 確認 Vercel 已設定 `CRON_SECRET`（至少 32 字元隨機字串；沒設時排程一律回 401）。
2. 註冊免費的 [Healthchecks.io](https://healthchecks.io/)，建立一個 Check：
   - **Name**：例如 `YGO 預購每日清除排程`
   - **Period**：`1 day`
   - **Grace Time**：`1 hour`（排程 03:00 跑，超過 04:00 沒收到回報就會告警）
3. 在 Healthchecks.io 的 **Integrations** 新增 **Discord**，貼入跟第二節相同的 Discord Webhook 網址（所有告警集中在同一頻道）。
4. 複製這個 Check 的 **Ping URL**（格式：`https://hc-ping.com/<uuid>`），填進 Vercel 的 Environment Variables：

| 變數名稱 | 必填 | 範例值 | 說明 |
| :--- | :---: | :--- | :--- |
| `HEALTHCHECK_CRON_URL` | 啟用時填 | `https://hc-ping.com/11111111-...` | 排程成功送 GET、失敗送 `/fail` 立刻告警；沒設即略過 |

5. 重新部署（Redeploy）後，隔天 03:00 跑完即可在 Healthchecks.io 看到首次綠燈紀錄。

---

## 四、每週資料庫異地備份與還原

每週日台灣時間 **03:01**（搭每日 03:00 排程剛喚醒 Neon 的順風車）自動以官方 `postgres:18-alpine` 容器跑 `pg_dump`，驗證備份檔完整性後上傳至獨立的 **Cloudflare R2 私有 bucket**；重大改版或破壞性 `db:push` 前也可在 GitHub Actions 手動點擊 `Run workflow` 立即留快照。

完整設定步驟（Neon 唯讀角色 `backup_ro`、R2 私有 bucket 與 Lifecycle、GitHub Secrets、以及 `pg_restore` 還原演練）請見：
👉 [`docs/backup-restore.md`](./backup-restore.md)

---

## 五、設定完成後的驗證方式（全部做完約 3 分鐘）

設好環境變數並 **Redeploy** 後，建議立刻各驗證一次，確定真的會響：

### 1. 驗證 Discord Webhook 通道正常
在 PowerShell 跑這行（把網址換成你的 Webhook），Discord 頻道應該立刻跳出一則測試訊息：

```powershell
Invoke-RestMethod -Method Post `
  -Uri "https://discord.com/api/webhooks/你的ID/你的TOKEN" `
  -ContentType "application/json" `
  -Body '{"content":"✅ 測試告警通道正常"}'
```

### 2. 驗證 Sentry 與 Source Map 有接通
- **確認 Source Map 上傳成功**：到 Sentry → 左側 **Settings → Projects → 你的專案 → Source Maps**，能看到最新建置產生的 artifacts 即表示還原 `.ts` 行號已就緒。
- **確認收得到錯誤**：部署完打開你的網站，按 `F12` 開啟瀏覽器主控台執行 `setTimeout(() => { throw new Error('Sentry 前端測試錯誤') }, 0)`；約 10～30 秒後到 Sentry → **Issues** 應會看到這筆錯誤（確認後點 **Delete / Resolve** 清掉即可）。

### 3. 驗證每日清除排程 ＋ Healthchecks.io 亮綠燈
在 PowerShell 手動打一次正式站的排程端點（完全安全，只會清過期暫存資料與超過保留天數的舊紀錄）：

```powershell
Invoke-RestMethod -Method Get `
  -Uri "https://你的正式網址/api/cron/audit-cleanup" `
  -Headers @{ Authorization = "Bearer 你的CRON_SECRET" }
```

看到回傳 `success: true`，同時打開 Healthchecks.io 看到該 Check 變成 **Up（綠燈）**，就表示 `CRON_SECRET` 與存活回報都設定成功。

### 4. 驗證每週異地備份
到 GitHub repo → **Actions → Database Backup → Run workflow** 手動跑一次，確認綠燈且在 R2 私有 bucket 的 `backups/` 裡看得到 `.dump` 檔。

---

## 六、平常收到錯誤通知時怎麼查＆處理（SOP）

1. **收到 Discord 告警（或 Sentry 通知）**：先看錯誤代碼與發生頻率
   - `P1001` / `P1002` / `P1017`：多半是 Neon 休眠喚醒或瞬間網路抖動。若幾分鐘內只有 1 筆、沒有再報，通常群友重試就好了。
   - `P1008` / `P2028` / `P2024`：資料庫查詢逾時、交易逾時或連線池滿（多發生在開搶尖峰）。
   - 其他未預期錯誤：程式 bug，需要排查。
2. **打開 Sentry 查細節（30 天內隨時查得到）**：
   - 左側 **Issues**：看錯誤發生總次數、時間分佈、環境（`production` / `preview`）。
   - 點進該筆 Issue 看 **Stack Trace**：直接定位出錯的 `.ts` 檔名與行號。
   - 切到左側 **Explore → Logs**：看同一時間點伺服器印出的 `console.warn` / `console.error` 上下文。
3. **修完上線後**：在該筆 Sentry Issue 按右上角 **Resolve**。如果以後同一個 bug 又冒出來，Sentry 會自動把它重新打開（Regression）並通知你。

---

## 七、開新站／復用此專案時的快速檢查清單

日後把這個專案拿去新開一站時，按順序確認即可一次帶齊所有維運能力：

- [ ] **Vercel（基本）**：`DATABASE_URL`、`SESSION_SECRET`、`LINE_CHANNEL_ID`、`LINE_CHANNEL_SECRET`、`ADMIN_LINE_USER_IDS`、`CRON_SECRET`、`SITE_URL`（以及選用的 `R2_*`）
- [ ] **Vercel（錯誤追蹤與排程監控）**：`NEXT_PUBLIC_SENTRY_DSN`、`SENTRY_ORG`、`SENTRY_PROJECT`、`SENTRY_AUTH_TOKEN`、`HEALTHCHECK_CRON_URL`、`ALERT_WEBHOOK_URL`、`ALERT_SITE_NAME`
- [ ] **GitHub Actions（異地備份）**：`BACKUP_DATABASE_URL`（唯讀 Direct 連線）、`BACKUP_R2_*`（4 個私有 bucket 變數）、選填 `ALERT_WEBHOOK_URL` 與 `BACKUP_HEALTHCHECK_URL`
- [ ] **驗證確認**：依第五節逐一驗證 Discord、Sentry、排程綠燈與手動備份，並用 Neon 測試分支演練一次 `pg_restore`
