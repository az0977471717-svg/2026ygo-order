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

---

## 二、線上錯誤追蹤與 30 天日誌留存（Sentry 免費版，推薦）

解決 Vercel 免費版 Logs 短期就過期的問題：保留 **30 天**完整錯誤堆疊、自動合併同類錯誤與發生次數、同時收錄伺服器端 `console.warn` / `console.error` 與前端瀏覽器錯誤，並在建置時上傳 Source Map 還原成 TypeScript 原始檔名與行號。

- **省額度與隱私預設**：
  - `tracesSampleRate: 0`（關閉效能追蹤，只專注收錯與錯誤日誌，不拖慢網站也不燒配額）
  - 關閉 Session Replay（不錄製群友畫面、縮小前端 bundle）
  - 關閉個資與敏感欄位收集（`dataCollection` 關閉 `userInfo`、`cookies`、`httpHeaders`、`httpBodies`、`urlQueryParams`、`databaseQueryData`）
  - 沒設 `NEXT_PUBLIC_SENTRY_DSN` 時完全停用；沒設 `SENTRY_AUTH_TOKEN` 時自動跳過 Source Map 上傳（本機、CI、朋友站零影響）

### 設定步驟

1. 註冊免費的 [sentry.io](https://sentry.io/)，建立一個 **Next.js** 專案。
2. 記下以下四個值：
   - **DSN**：Project Settings → Client Keys (DSN)
   - **Org slug**：網址 `sentry.io/organizations/<org>/` 中的 `<org>`
   - **Project slug**：專案的英文代稱（例如 `card-preorder`）
   - **Auth Token**：Account Settings → Auth Tokens → Create New Token（權限勾選 `project:releases` 與 `org:read`，供 Vercel 建置時上傳 Source Map）
3. 到 Vercel 專案 → **Settings → Environment Variables** 新增：

| 變數名稱 | 必填 | 說明 |
| :--- | :---: | :--- |
| `NEXT_PUBLIC_SENTRY_DSN` | 啟用時填 | Sentry 專案 DSN（前後端共用，未設即停用） |
| `SENTRY_ORG` | 上傳 Source Map 時填 | Sentry Organization slug |
| `SENTRY_PROJECT` | 上傳 Source Map 時填 | Sentry Project slug |
| `SENTRY_AUTH_TOKEN` | 上傳 Source Map 時填 | 建置上傳 Source Map 用的 Token（上傳完自動刪除 `.map` 檔，不公開原始碼） |

4. （推薦）在 Sentry 專案的 **Alerts** 設定通知規則（Email 或 Discord），新錯誤發生立刻收到通知，晚上點連結直接看還原後的 `.ts` 行號與次數。
5. 重新部署（Redeploy）即生效。

---

## 二（備選）、輕量 Discord Webhook 即時通知

如果不想申請 Sentry 帳號，或只想單純用私人 Discord 頻道收即時告警，也可單獨設定以下變數（若已用 Sentry 發通知，Vercel 可留空 `ALERT_WEBHOOK_URL` 避免重複通知）：

### 設定步驟

1. 在 Discord 建立一個只有自己看得到的私人伺服器與文字頻道（例如 `#系統告警`）。
2. 進頻道設定 → **整合（Integrations）→ Webhook → 新建 Webhook → 複製 Webhook 網址**。
3. 到 Vercel 專案 → **Settings → Environment Variables** 新增：

| 變數名稱 | 必填 | 範例值 | 說明 |
| :--- | :---: | :--- | :--- |
| `ALERT_WEBHOOK_URL` | 啟用時填 | `https://discord.com/api/webhooks/...` | 剛複製的 Discord Webhook 網址（僅接受官方 Discord `https://` 網址） |
| `ALERT_SITE_NAME` | 選填 | `正式站` / `測試站` | 通知標題用的站名；沒設時自動用 Vercel 正式網域 |

4. 重新部署（Redeploy）即生效。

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

## 五、開新站／復用此專案時的快速檢查清單

日後把這個專案拿去新開一站時，按順序確認即可一次帶齊所有維運能力：

- [ ] **Vercel（基本）**：`DATABASE_URL`、`SESSION_SECRET`、`LINE_CHANNEL_ID`、`LINE_CHANNEL_SECRET`、`ADMIN_LINE_USER_IDS`、`CRON_SECRET`、`SITE_URL`（以及選用的 `R2_*`）
- [ ] **Vercel（錯誤追蹤與排程監控）**：`NEXT_PUBLIC_SENTRY_DSN`、`SENTRY_ORG`、`SENTRY_PROJECT`、`SENTRY_AUTH_TOKEN`、`HEALTHCHECK_CRON_URL`（以及備選的 `ALERT_WEBHOOK_URL`、`ALERT_SITE_NAME`）
- [ ] **GitHub Actions（異地備份）**：`BACKUP_DATABASE_URL`（唯讀 Direct 連線）、`BACKUP_R2_*`（4 個私有 bucket 變數）、選填 `ALERT_WEBHOOK_URL` 與 `BACKUP_HEALTHCHECK_URL`
- [ ] **演練確認**：手動跑一次 GitHub Actions `Database Backup`，並用 Neon 測試分支演練一次 `pg_restore`
