# 專案工作約定（Antigravity）

本專案的共用工作約定維護於 `CLAUDE.md`，以下直接引用，所有規則同樣適用：

@[CLAUDE.md](./CLAUDE.md)

## 推送朋友站提醒（重點重申）
- 推到 `main`、朋友站、或執行任何資料庫 `db push` 前，都必須先取得使用者明確同意。
- 每次完成 `origin main` 推送後，**務必主動提醒並詢問使用者要不要一起推朋友站**（若本次有 `prisma/schema.prisma` 改動，一併提醒朋友站需先 `npm run db:diff:friend` → `npm run db:push:friend`，再 `git push friend main` → `npm run deploy:friend`）。
