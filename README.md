# 遊戲王群組預購

遊戲王卡片的群組預購與號碼牌系統：群友用 LINE 登入預購，管理員開盒後依號碼牌自動配卡，並處理剩卡加購、定價結帳、退卡、退款與補收。

操作方式請看網站內的「使用說明」頁（`/help`）。這份文件說明**如何自己架設一套**。

## 技術棧

| 項目 | 使用的服務 / 套件 |
|---|---|
| 網站框架 | Next.js 16（React、TypeScript）、Tailwind CSS |
| 資料庫 | PostgreSQL（Neon），以 Prisma 7 存取 |
| 部署 | Vercel |
| 登入 | LINE Login |

以上服務在一般群組的使用量下都在免費額度內。

## 架設步驟

需要準備四個帳號，**都用你自己的**：GitHub、Neon、Vercel、LINE Developers。資料庫和主機都在你的帳號底下，其他人看不到你的會員、訂單與金額。

### 1. 取得程式碼

把這個專案 fork 或複製到你自己的 GitHub 帳號。

### 2. 建立資料庫（Neon）

1. 到 [neon.tech](https://neon.tech) 建立專案。
2. **Region 選 `AWS Asia Pacific (Singapore)`**（`ap-southeast-1`）。資料庫離網站主機太遠會造成操作逾時，見「常見問題」。
3. 在專案的 Connection Details 複製連線字串：選 **Pooled connection**（主機名稱含 `-pooler`），這就是 `DATABASE_URL`。

> 連線字串含資料庫密碼，不要貼給任何人或放進 git。

### 3. 建立 LINE 登入（LINE Developers）

1. 到 [LINE Developers](https://developers.line.biz/console/) 建立 Provider（名稱會顯示在群友的登入畫面，例如你的團名）。
2. 在 Provider 底下建立 **LINE Login** channel，App types 勾選 **Web app**。
3. 在 Basic settings 記下 **Channel ID** 和 **Channel secret**。
4. 同一頁最下方的 **Your user ID** 是你自己的 LINE userId（`U` 開頭），步驟 5 會用到。
5. Callback URL 等網站部署好、知道網址後再回來填（步驟 6）。

### 4. 部署網站（Vercel）

1. 到 [vercel.com](https://vercel.com) 選 Add New → Project，匯入步驟 1 的 GitHub 專案。
2. 在 Environment Variables 填入：

| 變數 | 說明 |
|---|---|
| `DATABASE_URL` | 步驟 2 的 Neon 連線字串 |
| `SESSION_SECRET` | 登入 cookie 的簽章金鑰，**至少 32 字元的隨機字串**，例如執行 `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` 產生 |
| `LINE_CHANNEL_ID` | 步驟 3 的 Channel ID |
| `LINE_CHANNEL_SECRET` | 步驟 3 的 Channel secret |
| `ADMIN_LINE_USER_IDS` | 管理員的 LINE userId，多位用逗號分隔；這些帳號登入時自動成為管理員 |
| `CRON_SECRET` | 每天清除超過保留期限的操作紀錄、過期分卡連結與舊下單送出紀錄用，隨機字串（產生方式同 `SESSION_SECRET`）；沒設時排程回 401、不會清除，不影響其他功能 |
| `R2_*`（選用） | 露天商品照片上傳用的 Cloudflare R2，5 個變數見 `.env.example`；沒設時其他功能照常，只有上傳照片會提示尚未設定 |
| `SITE_URL`（選用） | 網站正式網址（LINE 分享預覽圖要完整網址）；沒設時自動用 Vercel 正式網域 |
| `NEXT_PUBLIC_SENTRY_DSN`、`SENTRY_*`（選用） | Sentry 免費版錯誤追蹤（30 天留存、還原 `.ts` 行號與伺服器錯誤日誌），見 [`docs/ops-and-monitoring.md`](docs/ops-and-monitoring.md)；沒設即完全停用 |
| `ALERT_WEBHOOK_URL`、`ALERT_SITE_NAME`、`HEALTHCHECK_CRON_URL`（選用） | 輕量 Discord 錯誤通知與每日排程存活回報，見 [`docs/ops-and-monitoring.md`](docs/ops-and-monitoring.md)；沒設即略過 |

3. 部署前先完成步驟 5（建立資料表），否則第一次部署會失敗。
4. 部署完成後，到 Project → Settings → Functions → **Function Region 改成 Singapore（sin1）**，再重新部署一次。預設的美國東岸離新加坡的資料庫太遠。

### 5. 建立資料表

本機需要安裝 [Node.js](https://nodejs.org)（20 版以上）。

```bash
npm install
# 建立 .env，填入 DATABASE_URL（格式見 .env.example）
npx prisma db push
```

`db push` 會依 `prisma/schema.prisma` 在資料庫建立所有資料表。這個專案**不使用 migration 檔**，之後有新增欄位也是用 `db push`（見「更新」）。

### 6. 完成 LINE 設定

1. 回到 LINE Developers 的 channel → LINE Login 分頁，Callback URL 填：
   `https://你的網址/api/auth/line/callback`
   （網址是 Vercel 給的 `xxx.vercel.app`，或你自己綁定的網域）
2. 把 channel 狀態從 **Developing 改成 Published**。還在 Developing 時，只有 channel 的管理員能登入，群友會登入失敗。

### 7. 第一次登入

用 `ADMIN_LINE_USER_IDS` 裡的 LINE 帳號登入，會自動成為管理員，就能進後台建立卡盒。之後群友登入會是「待核准」，由管理員在後台的「👥 會員」分頁核准。

## 自訂網站名稱

目前網站名稱寫在程式裡，要改成你的團名請修改這些地方：

| 檔案 | 內容 |
|---|---|
| `src/app/layout.tsx` | 瀏覽器分頁標題「遊戲王群組預購」 |
| `src/app/lobby.tsx` | 大廳標題「🃏 遊戲王群組團購大廳」 |
| `src/app/privacy/page.tsx` | 隱私權政策的標題與內文 |
| `src/app/terms/page.tsx` | 使用條款的標題 |

使用條款與隱私權政策是通用寫法（付款、取貨都寫「依群組公告」），可以視需要調整內容並更新頁面上的日期。

## 測試環境（選用）

想先試功能、不影響正式資料時：

1. 在 Neon 專案建立一個 branch（例如 `test`），取得它的連線字串。
2. 在 Vercel 的 Environment Variables，針對 **Preview** 環境另外設定：
   - `DATABASE_URL`：test branch 的連線字串
   - `TEST_LOGIN`：`true`（停用 LINE 登入，改用測試登入頁，可以切換管理員 / 群友身分）
   - `TEST_LOGIN_PASSCODE`：測試登入的通行碼，**部署後必填，建議 12 字以上的亂數**。沒設時測試登入會整個停用（否則拿到網址的人都能以管理員登入、用你的 R2 上傳檔案）。只有本機 `npm run dev` 可以不設
3. 推送到 `main` 以外的分支，Vercel 會部署成 Preview 網址，用的就是測試資料庫。

> `TEST_LOGIN` 絕對不要設定在正式（Production）環境。

## 更新

從原專案取得新版本後：

1. 看 `prisma/schema.prisma` 有沒有變動。有的話，**部署前**先更新正式資料庫：
   - 先執行 `npm run db:diff:prod`（唯讀）看會執行哪些變更，確認沒有刪除資料的項目，再執行 `npm run db:push:prod`。
   - 這兩個指令讀的是 `.env.prod`（見下方「本機開發」），不用改 `.env`。
   - 順序很重要：程式用到資料庫還沒有的欄位時，Vercel 的部署會失敗。
2. 推送到 `main`，Vercel 自動部署。

有風險的更新可以先在後台的「🛠️ 系統」分頁開啟「系統維護」，部署完自己測過再關閉。

## 維運、告警與備份（選用）

專案內建四項免費額度內即可運作、不浪費 Neon 與 Vercel 流量的維運機制（未設定環境變數或 Secrets 時自動略過）：

- **自動化 CI**（`.github/workflows/ci.yml`）：推送到 `main` / `test` 或開 PR 時自動跑 ESLint、TypeScript 型別檢查與 Vitest 單元測試，並在改到 `schema.prisma`／搬移腳本／`.env.example` 時顯示發版提醒。
- **錯誤追蹤與 30 天日誌（Sentry 免費版）**：涵蓋前後端錯誤與伺服器 `console.warn`/`error`、自動還原 TypeScript 原始行號與統計次數；另提供輕量 Discord Webhook 備選通知。
- **每日排程存活回報（Healthchecks.io）**：監控每日 03:00 清除排程是否成功執行，漏設 `CRON_SECRET` 或逾時沒跑即自動警報。
- **每週資料庫異地備份（PostgreSQL 18 → 私有 R2）**：每週日 03:01 自動備份（並可手動點按鈕留改版快照），附完整還原演練步驟。

詳細設定方式請見：
- 維運與告警設定手冊：[`docs/ops-and-monitoring.md`](docs/ops-and-monitoring.md)
- 資料庫備份與還原手冊：[`docs/backup-restore.md`](docs/backup-restore.md)

## 本機開發

```bash
npm install
cp .env.example .env   # 填入測試資料庫的連線字串等設定
npm run dev            # http://localhost:3000（停止：在同一個終端機按 Ctrl + C）
npm test               # 單元測試（Vitest，只測 src/lib 等不碰資料庫的邏輯）
```

`src/lib` 依功能分資料夾：

| 資料夾 | 內容 |
|---|---|
| `core/` | 基礎設施：資料庫（prisma）、登入 session、目前使用者、店家（多租戶）、測試登入模式、API 錯誤訊息、系統維護、卡盒鎖、共用小工具 |
| `box/` | 卡盒與卡表：卡盒階段（box-status）、大廳快取（catalog）、匯入卡表、卡片欄位、刪卡、稀有度、顯示名稱、讀 wiki、查中文卡名 |
| `order/` | 下單、配卡、結帳：下單規則（place-order）、剩卡與遞補（leftover）、費用計算（bill）、我的訂單規則、退款補繳、分卡清單 |
| `returns/` | 退卡申請與審核 |
| `ruten/` | 露天：CSV 與價格公式、R2 照片儲存、瀏覽器縮圖 |
| `members/` | 會員清除 |

每個檔案看第一行就知道能在哪裡用：

- `import 'server-only'`：只能在伺服器用（資料庫、登入 session、R2 金鑰、外部網站讀取等）。前台元件引用時 build 會直接失敗。
- `import 'client-only'`：只能在瀏覽器用（`core/me.ts`、`ruten/image-compress.ts`）。
- 沒有標記：前後台共用的純邏輯（`box/box-status`、`order/bill`、`ruten/ruten`、`box/card-import` 等），不可 import prisma；單元測試主要測這一類。

新增檔案時放進對應功能的資料夾；測試檔（`*.test.ts`）放在被測檔案旁邊。

本機請連測試資料庫，不要連正式的。`.env` 裡設 `TEST_LOGIN=true` 可以不經 LINE 直接用測試登入。

正式環境的設定（正式的 `DATABASE_URL`、R2）另外放在 `.env.prod`，格式同 `.env`，只有 `npm run db:diff:prod`、`npm run db:push:prod` 會讀。不要把正式設定放進 `.env`，也不要命名成 `.env.production`（Next.js 會自動讀，本機 `next build` 會連到正式資料庫）。兩個檔都被 git 排除。

露天照片存在 Cloudflare R2，需要設定 `R2_ENDPOINT`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`、`R2_BUCKET`、`R2_PUBLIC_URL`（測試與正式各用自己的 bucket、API 金鑰與公開網址，bucket 的 CORS 要允許網站來源的 GET、PUT）。

## 常見問題

**操作時出現「處理時間太久，被資料庫中斷（交易逾時）」**
通常是網站主機和資料庫不在同一個地區，每次查詢都要跨洲。確認 Vercel 的 Function Region 是 Singapore（sin1），而 Neon 的資料庫也在新加坡。

**Vercel 部署失敗，訊息提到某個欄位（column）不存在**
程式更新新增了欄位，但資料庫還沒 `db push`。照「更新」的步驟 1 處理後重新部署。

**群友按 LINE 登入後失敗**
確認 LINE channel 已經是 Published，且 Callback URL 和網站網址完全一致（`https`、網域、路徑都要對）。
