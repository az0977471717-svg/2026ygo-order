@AGENTS.md

# 給 Claude 的工作約定

## AI 記憶（Claude、Codex、Antigravity 共用）
- 記憶在 `.ai-memory/`：開工前先讀 `.ai-memory/MEMORY.md` 目錄，挑相關的記憶檔讀全文。它是本機 junction，實際存在私有的 ai-memory repo（`personal/ygo`），不進本專案 git，因為朋友站 repo 是公開的；新電腦由 ai-memory 的 `scripts/setup.ps1` 建立。不存在時就略過，不要自己建一般資料夾。
- 學到值得保留的事就寫進去：一檔一事，frontmatter 有 `name`（等於檔名）、`description`（一行，含關鍵字）、`metadata.type`（user/feedback/project/reference），再到 `MEMORY.md` 加一行 `- [標題](檔名.md) — 摘要`。有同主題就更新，不要重複；日期寫絕對日期；不記帳密與個資。

## 溝通與流程
- 用繁體中文回覆。
- 新功能、審查後的修正：先提出做法（新畫面先畫 UI/UX 稿給使用者看），等使用者確認再動手。
- 在 `wizard` 分支開發並 commit；使用者說了才推 test（`git push origin wizard:test`）。
- 推到 main、朋友站、任何資料庫 db push，都要使用者明確同意。
- commit 訊息用中文，格式 `feat(main):…` / `fix(main):…`，結尾加 Co-Authored-By 行。

## 少印輸出（省 token）
- 讀程式只讀要改的那幾行：先 grep 定位，再小範圍讀，不整段印。
- 改完不回印檔案或 diff，只看成功或錯誤。
- build / 測試 / lint 的輸出導到檔案，只看結尾結果或錯誤。
- git 加 `-q`，不回顯長 commit 訊息；grep 限制行數。

## 推送與發版
- 推送前一定跑 `npm run build`（dev、tsc、lint、測試抓不到預先渲染錯誤）。
- lint 必須 0 個問題（2026-12-20 已清零）；外部網址的 `<img>` 用單行 eslint-disable 並註明原因，底線開頭的變數視為刻意不用。
- 不要對整個既有檔案跑 prettier（repo 沒有統一格式化，會產生巨大 diff）。
- 沒有 migrations 資料夾：schema 改動用 `prisma db push`。上線前先推到每個資料庫再部署讀新欄位的程式：
  - 正式站：`npm run db:diff:prod` 確認 → `npm run db:push:prod`
  - 朋友站：`npm run db:diff:friend` → `npm run db:push:friend`
  - 會刪欄位、改格式的破壞性改動要先寫搬移腳本並備份。
- 每次上線 main：升版本（`npm version x.y.0 --no-git-tag-version`）、commit `chore(main):版本 x.y.0`、打標籤 `vx.y.0`、`git push origin main vx.y.0`。
  - 只有小修正（例如幾行樣式、文案，加上測試或腳本）時升修訂號 x.y.z（例 2.8.0 → 2.8.1），其餘照舊升 x.y.0。
- 推完 `origin main` 後，**主動提醒並詢問使用者要不要一起推朋友站**（未經使用者明確同意不自行推）。
- 朋友站：`git push friend main` → `npm run deploy:friend`（有 schema 改動時先 `db:diff:friend` → `db:push:friend`）。不要繞過朋友那邊的存取控管。
- 上線出問題要退版：照 `docs/rollback.md`。schema 改動「先加後刪、分兩次上線」，破壞性改動前先手動跑一次備份。

## 產品用語與規則
- 群友看得到的文字稱「店長」（不用「站長」「管理員」）；後台、角色名稱、程式註解仍用「管理員」。
- 長時間操作的「這盒正在做」功能，畫面不用「鎖」這個詞，也不提供強制解除。
- 系統是記帳本，不處理金流：「結帳」是確認金額，不是已付款。
- 卡盒流程：預購 → 截單 → 店長開盒配卡 → 公布配卡 → 定價、定版 → 剩卡（群內剩卡加購、露天）→ 封存。
- 截單到公布配卡之間：群友不能下單、取消或申請退卡（沒有「截單後加購」）。
- 退卡申請：只在公布配卡後、配到的卡，期限是價格定版當天 23:59；過期由店長「代為退卡」。定版後買的剩卡不給反悔期。
- 剩卡加購期限不做進系統，由店長在群內公布，手動關閉或轉露天。
- 部分欄位（box_price、stock_qty、orders.box_qty、SETTLED 等）刻意保留給未來的整盒販售，不要建議刪除。

## 測試環境
- 本機 dev：`npx next dev -p 3100`，測試登入 `/api/auth/test-login`（暱稱＋身分）。
- 走查腳本打本機 API、用測試庫；測試卡盒代號用 Z 開頭（例如 ZCUT12345）。
