# 上線出問題時的回滾手冊

上線後發現問題，先照「一、先判斷」決定要退什麼，再照對應的步驟做。原則：**先讓網站恢復正常，再慢慢修**。

---

## 一、先判斷（30 秒）

| 狀況 | 做法 |
|---|---|
| 只有畫面或程式壞了，這版**沒有**改資料庫結構 | 照「二、程式退版」 |
| 這版**有**改資料庫結構（`db:push`），但只是**加**欄位、加表 | 照「二、程式退版」；資料庫不用動（舊程式不會讀新欄位） |
| 這版刪了欄位、改了欄位格式，或跑了搬移腳本 | 照「三、資料庫結構退回」 |
| 資料被寫壞、誤刪 | 照「四、資料還原」 |

不確定這版有沒有改結構：`git diff v上一版 v這一版 -- prisma/schema.prisma`。

---

## 二、程式退版

### 正式站（Vercel，自己的帳號）

1. 到 Vercel → 專案 → **Deployments**，找到上一個正常的正式部署（Production）。
2. 點右邊「⋯」→ **Instant Rollback**（幾秒內生效，不會重新建置）。
   - 免費（Hobby）方案只能退回**前一個**正式部署；要退更早的版本，用下面第 4 步的 `git revert` 重新部署。
3. 打開大廳、登入、後台訂單、財務頁確認正常。
4. 讓 git 跟線上一致（**不要強推**）：
   ```
   git checkout main
   git revert --no-edit <出問題的 commit>   # 多個 commit 就由新到舊逐一 revert
   npm run build
   git push origin main
   ```
5. 注意：Instant Rollback 之後，Vercel **不會**自動把新的推送設成正式版。第 4 步推上去的部署完成後，到 Deployments 對它按 **Promote to Production**（或在專案頁按 **Undo Rollback**），之後的推送才恢復自動上線。
6. 修好後照平常流程升修訂號（x.y.z）上線。

### 朋友站（朋友的 Vercel，我們看不到主控台）

朋友站沒有 Instant Rollback 可按，只能用 git 退版：

```
git checkout main          # 已經照上面第 4 步 revert 好的 main
git push friend main
npm run deploy:friend      # 等部署完成並回報結果
```

急的話也可以請朋友在他的 Vercel 按 Instant Rollback，再照上面推 git 讓兩邊一致。

---

## 三、資料庫結構退回

本專案沒有 migrations，結構改動退不回來是最大的風險，所以**事前**照下面的規則，出事時就不用動資料庫：

### 事前規則（每次改 schema 都要遵守）

1. **先加後刪，分兩次上線**：
   - 第一次：只加新欄位或新表（有預設值或可為空），新程式開始讀寫新欄位；舊程式還是能照跑。
   - 第二次（新版穩定後）：才刪舊欄位、改格式。
2. **破壞性改動前先備份**：到 GitHub Actions → `Database Backup` → **Run workflow** 手動留一份快照（見 `docs/backup-restore.md`），並在 Neon 記下當下時間（時間點還原用）。
3. 刪欄位、改格式要先寫搬移腳本（`scripts/migrate-*.mjs`），並保留「反向」的做法說明。

### 出事時

- **只加了欄位**：資料庫不用動，照「二、程式退版」即可。
- **刪了欄位或改了格式**：
  1. 先照「二、程式退版」讓網站跑回舊程式——但舊程式需要的欄位已經不在，可能還是會壞。
  2. 把 `prisma/schema.prisma` 退回上一版（`git checkout v上一版 -- prisma/schema.prisma`），`npm run db:diff:prod` 看要加回什麼，確認後 `npm run db:push:prod`（朋友站用 `:friend`）。
  3. 欄位加回來了但資料是空的：從第 2 點事前的備份或 Neon 時間點還原把資料補回（見「四」）。

---

## 四、資料還原

- **剛剛才壞（Neon 保留的歷史時間內）**：Neon 主控台 → **Branches** → 從出事前的時間點建立新分支（Restore / Point-in-time），確認資料後把正式站的 `DATABASE_URL` 換過去並 Redeploy；或只把需要的資料表匯回原本的資料庫。可回溯的時間長度依 Neon 方案而定，先到主控台確認。
- **超過 Neon 的保留時間**：照 `docs/backup-restore.md` 的「二、還原流程」，用 R2 上每週的備份還原（最多會少掉一週的資料）。

---

## 五、每次上線前的檢查（避免要回滾）

- [ ] `npm run build` 通過（CLAUDE.md 規定）
- [ ] schema 只加不刪；要刪的話已拆成第二次上線，並先手動備份
- [ ] 已打版本標籤（`vx.y.z`），要退時才知道退到哪一版
- [ ] 先推 test 驗過
