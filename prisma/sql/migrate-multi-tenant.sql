-- 一次性搬移：單店結構 → 多店（租戶）結構（v1.3.0 → 下一版）
-- 現有資料全部歸到一家預設店（slug = default，與 src/lib/shop.ts 的 DEFAULT_SHOP_SLUG 相同）
--
-- 執行時機：部署新版程式「之前」，先在 Neon 的 SQL Editor 執行本檔（整份一起執行）
--   1. 先在 test 分支執行、確認網站正常，再到正式的 main 分支執行
--   2. 執行完再跑一次 `npx prisma db push`，應該顯示資料庫已經同步（沒有任何變更）
-- 全部包在同一個交易裡：中間任何一步失敗會整個還原，不會只搬一半
-- 已經執行過的資料庫再執行一次會在第 1 步報錯（shops 已存在）並整個還原，不會重複搬移

BEGIN;

-- 1. 店家
CREATE TABLE "shops" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shops_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "shops_slug_key" ON "shops"("slug");

INSERT INTO "shops" ("id", "slug", "name") VALUES (gen_random_uuid()::text, 'default', '遊戲王群組預購');

-- 2. 店家成員：把 users 的暱稱、角色、狀態搬過來（加入時間 = 原本的帳號建立時間）
CREATE TABLE "shop_members" (
    "shop_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "group_nickname" TEXT,
    "role" TEXT NOT NULL DEFAULT 'PLAYER',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shop_members_pkey" PRIMARY KEY ("shop_id","user_id")
);
CREATE INDEX "shop_members_user_id_idx" ON "shop_members"("user_id");
ALTER TABLE "shop_members" ADD CONSTRAINT "shop_members_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "shop_members" ADD CONSTRAINT "shop_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "shop_members" ("shop_id", "user_id", "group_nickname", "role", "status", "created_at")
SELECT s."id", u."id", u."group_nickname", u."role", u."status", u."created_at"
FROM "users" u CROSS JOIN "shops" s
WHERE s."slug" = 'default';

-- 3. 卡盒：加上所屬店家；卡盒代號改為「同一家店內不重複」
ALTER TABLE "boxes" ADD COLUMN "shop_id" TEXT;
UPDATE "boxes" SET "shop_id" = (SELECT "id" FROM "shops" WHERE "slug" = 'default');
ALTER TABLE "boxes" ALTER COLUMN "shop_id" SET NOT NULL;
DROP INDEX "boxes_code_key";
CREATE UNIQUE INDEX "boxes_shop_id_code_key" ON "boxes"("shop_id", "code");
ALTER TABLE "boxes" ADD CONSTRAINT "boxes_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 4. 操作紀錄：加上所屬店家
ALTER TABLE "audit_logs" ADD COLUMN "shop_id" TEXT;
UPDATE "audit_logs" SET "shop_id" = (SELECT "id" FROM "shops" WHERE "slug" = 'default');
ALTER TABLE "audit_logs" ALTER COLUMN "shop_id" SET NOT NULL;
CREATE INDEX "audit_logs_shop_id_created_at_idx" ON "audit_logs"("shop_id", "created_at");

-- 5. 系統設定（只有一列）→ 店家設定（每家店一列）
CREATE TABLE "shop_settings" (
    "shop_id" TEXT NOT NULL,
    "maintenance" BOOLEAN NOT NULL DEFAULT false,
    "maintenance_message" TEXT,
    "maintenance_since" TIMESTAMP(3),
    "updated_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shop_settings_pkey" PRIMARY KEY ("shop_id")
);
ALTER TABLE "shop_settings" ADD CONSTRAINT "shop_settings_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "shop_settings" ("shop_id", "maintenance", "maintenance_message", "maintenance_since", "updated_by", "updated_at")
SELECT s."id", ss."maintenance", ss."maintenance_message", ss."maintenance_since", ss."updated_by", ss."updated_at"
FROM "site_settings" ss CROSS JOIN "shops" s
WHERE s."slug" = 'default' AND ss."id" = 1;

DROP TABLE "site_settings";

-- 6. users 只留 LINE 帳號資料（暱稱、角色、狀態已搬到 shop_members）
ALTER TABLE "users" DROP COLUMN "group_nickname", DROP COLUMN "role", DROP COLUMN "status";

COMMIT;
