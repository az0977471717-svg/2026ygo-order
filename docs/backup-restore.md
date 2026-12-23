# 資料庫異地備份與還原手冊

本專案透過 GitHub Actions（`.github/workflows/db-backup.yml`）每週日台灣時間 **03:01** 自動執行 `pg_dump`（PostgreSQL 18），將壓縮後的備份檔上傳至獨立的 **Cloudflare R2 私有 bucket**。

- **不消耗 Vercel 額度**：全程在 GitHub Actions 執行。
- **幾乎不額外喚醒 Neon**：排程時間緊接在每日 03:00 的 `/api/cron/audit-cleanup` 之後，趁 Neon 尚未休眠時完成。
- **隨時可手動留快照**：可在 GitHub Actions → `Database Backup` → `Run workflow` 手動觸發（建議每次重大改版或破壞性 `db:push` 前按一次）。
- **朋友站公開 repo 安全相容**：若未設定備份 Secrets，工作流會自動略過並顯示綠燈。

---

## 一、首次啟用設定（只需做一次）

### 1. 在 Neon 建立「唯讀」備份帳號（不要把 `neondb_owner` 放進 GitHub）

到 Neon 主控台的 **SQL Editor**（選正式分支 `main`）執行以下指令，建立只能讀取資料的備份角色（把 `換成32字以上隨機密碼` 換成真實強密碼）：

```sql
CREATE ROLE backup_ro WITH LOGIN PASSWORD '換成32字以上隨機密碼';
GRANT pg_read_all_data TO backup_ro;
```

組合出 `BACKUP_DATABASE_URL`：
- 從 Neon 主控台複製 `main` 分支的 **Direct connection（非 `-pooler`）** 連線字串，將帳號與密碼替換成 `backup_ro` 與剛設的密碼：
  ```text
  postgresql://backup_ro:<密碼>@<主機-不含pooler>.aws.neon.tech/neondb?sslmode=require
  ```
- ⚠️ `pg_dump` 應使用 **Direct** 連線，不要使用 `-pooler` 連線池主機。

### 2. 在 Cloudflare R2 建立「私有」備份 bucket

> ⚠️ **絕對不要**跟露天照片的公開 bucket 共用：資料庫備份內含會員 LINE 資訊。

1. 到 Cloudflare Dashboard → **R2 Object Storage** → **Create bucket**，例如命名 `ygo-db-backups`。
2. **不要開啟 Public Access / r2.dev / 自訂公開網域**（維持完全私有）。
3. 進到這個 bucket → **Settings → Object lifecycle rules** → 新增一條規則：
   - Prefix：`backups/`
   - Action：Delete uploaded objects after **90 days**（每週 1 份約保留 12～13 份；也可改 30 或 60 天）。
4. 到 **R2 → Manage R2 API Tokens → Create API Token**：
   - Permissions：**Object Read & Write**
   - Specify bucket(s)：**只勾選 `ygo-db-backups`**
   - 記下 `Access Key ID`、`Secret Access Key` 與 R2 Endpoint（`https://<帳號ID>.r2.cloudflarestorage.com`）。

### 3. 在 GitHub 填入 Secrets

到你的私人 GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**：

| Secret 名稱 | 必填 | 說明 |
| :--- | :---: | :--- |
| `BACKUP_DATABASE_URL` | ✅ | 步驟 1 建立的 `backup_ro` Direct 連線字串 |
| `BACKUP_R2_ENDPOINT` | ✅ | `https://<帳號ID>.r2.cloudflarestorage.com` |
| `BACKUP_R2_BUCKET` | ✅ | 私有備份 bucket 名稱（例：`ygo-db-backups`） |
| `BACKUP_R2_ACCESS_KEY_ID` | ✅ | 步驟 2 產生的專用 Access Key ID |
| `BACKUP_R2_SECRET_ACCESS_KEY` | ✅ | 步驟 2 產生的專用 Secret Access Key |
| `ALERT_WEBHOOK_URL` | 選填 | Discord Webhook 網址（備份失敗時發告警，可共用正式站同一個） |
| `BACKUP_HEALTHCHECK_URL` | 選填 | Healthchecks.io 的每週檢查 Ping URL（Period 設 7 days） |

設定完後，到 GitHub → **Actions → Database Backup → Run workflow** 手動跑一次，確認綠燈且在 R2 bucket 的 `backups/` 下看得到 `.dump` 檔。

---

## 二、還原流程（與演練步驟）

建議啟用後**先對一個空的新分支（例如 Neon 暫時開的 `restore-test` 分支）演練一次**，確認真的能還原。

### 步驟 1：下載備份檔
從 Cloudflare R2 的私有 bucket（`ygo-db-backups/backups/`）下載要還原的 `.dump` 檔到本機（例如 `C:\temp\weekly-20261223-030100.dump`）。

### 步驟 2：準備一個空的 PostgreSQL 18 資料庫
- 在 Neon（或其他 PostgreSQL 18 雲端服務）建立一個**全新空資料庫／空分支**，取得它的 **owner Direct 連線字串**（不含 `-pooler`）。

### 步驟 3：執行 `pg_restore`（可用 Docker，本機免裝 PostgreSQL）

在 PowerShell 執行（先將目標資料庫連線字串設在暫時環境變數，避免進指令紀錄）：

```powershell
$env:RESTORE_DB_URL = "postgresql://neondb_owner:<密碼>@<新主機-不含pooler>.aws.neon.tech/neondb?sslmode=require"

docker run --rm `
  -e RESTORE_DB_URL=$env:RESTORE_DB_URL `
  -v "C:\temp:/in:ro" `
  postgres:18-alpine `
  sh -ec 'pg_restore --no-owner --no-privileges --clean --if-exists -d "$RESTORE_DB_URL" "/in/weekly-20261223-030100.dump"'
```

### 步驟 4：驗證資料與切換正式站
1. 檢查資料表筆數（`users`、`boxes`、`orders`、`order_card_tickets`、`audit_logs`）是否與備份當時一致。
2. 若為正式緊急還原：
   - 到 Vercel 專案 → **Settings → Environment Variables**，將 `DATABASE_URL` 換成新資料庫的 **pooled（`-pooler`）** 連線字串。
   - 重新部署（Redeploy），驗證大廳、登入、後台訂單與財務頁面皆正常。
3. 刪除本機下載的暫存 `.dump` 檔（內含會員資料，請勿留置）。
