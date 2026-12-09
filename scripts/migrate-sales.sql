-- 拆表搬移：卡盒（型錄）與販售分開（v1.9.0）
-- boxes 的販售欄位 → sales；card_skus 的販售欄位 → sale_items；orders / pick_links 改掛 sale_id；audit_logs 加 sale_id
--
-- 執行方式（整份在同一個交易裡，任何一步失敗或檢查不過就整個退回，資料庫維持原樣）：
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/migrate-sales.sql
--   或 node scripts/migrate-sales.mjs .env.xxx（不需要裝 psql）
-- 執行前：開維護模式、在 Neon 建一個分支當備份
-- 執行後：npm run db:diff:xxx 應該沒有任何差異（結構與 prisma/schema.prisma 完全一致）
--
-- 每個卡盒建一筆販售，販售 id = 卡盒 id，訂單、分卡連結、操作紀錄直接對應；之後新建的販售 id 從最大值往後編
-- 已經搬過的資料庫（已有 sales 表）會在第一步失敗，不會重複搬

BEGIN;

-- 1. 建販售、販售品項
CREATE TABLE "sales" (
    "id" SERIAL NOT NULL,
    "box_id" INTEGER NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'PREORDER',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "status_before_archive" TEXT,
    "open_at" TIMESTAMP(3),
    "close_at" TIMESTAMP(3),
    "box_price" INTEGER,
    "allocated_at" TIMESTAMP(3),
    "ticket_seq" INTEGER NOT NULL DEFAULT 0,
    "prices_locked_at" TIMESTAMP(3),
    "leftover_closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sales_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "sale_items" (
    "id" SERIAL NOT NULL,
    "sale_id" INTEGER NOT NULL,
    "sku_id" INTEGER NOT NULL,
    "reference_price" INTEGER,
    "price_updated_at" TIMESTAMP(3),
    "stock_qty" INTEGER NOT NULL DEFAULT 0,
    "pulled_qty" INTEGER,
    "pulled_qty_prefilled" BOOLEAN NOT NULL DEFAULT false,
    "ruten_price" INTEGER,
    "ruten_image_url" TEXT,
    "ruten_exported_at" TIMESTAMP(3),
    "ruten_exported_qty" INTEGER,
    CONSTRAINT "sale_items_pkey" PRIMARY KEY ("id")
);

-- 2. 每個卡盒一筆販售（id 沿用卡盒 id），販售欄位照搬；舊資料都是開團預購
INSERT INTO "sales" (
    "id", "box_id", "kind", "status", "status_before_archive", "open_at", "close_at", "box_price",
    "allocated_at", "ticket_seq", "prices_locked_at", "leftover_closed_at"
)
SELECT "id", "id", 'PREORDER', "status", "status_before_archive", "open_at", "close_at", "box_price",
       "allocated_at", "ticket_seq", "prices_locked_at", "leftover_closed_at"
FROM "boxes";

SELECT setval(pg_get_serial_sequence('"sales"', 'id'), COALESCE((SELECT MAX("id") FROM "sales"), 0) + 1, false);

-- 3. 每個品項一筆販售品項（屬於它卡盒的那筆販售），價格、開出張數、露天資料照搬
INSERT INTO "sale_items" (
    "sale_id", "sku_id", "reference_price", "price_updated_at", "stock_qty", "pulled_qty", "pulled_qty_prefilled",
    "ruten_price", "ruten_image_url", "ruten_exported_at", "ruten_exported_qty"
)
SELECT c."box_id", s."id", s."reference_price", s."price_updated_at", s."stock_qty", s."pulled_qty", s."pulled_qty_prefilled",
       s."ruten_price", s."ruten_image_url", s."ruten_exported_at", s."ruten_exported_qty"
FROM "card_skus" s
JOIN "cards" c ON c."id" = s."card_id"
ORDER BY s."id";

-- 4. 訂單、分卡連結改掛販售；操作紀錄補上販售（有卡盒的紀錄都是那盒唯一一次販售的操作，型錄操作也一併補上，不影響查詢）
ALTER TABLE "orders" ADD COLUMN "sale_id" INTEGER;
UPDATE "orders" SET "sale_id" = "box_id";
ALTER TABLE "orders" ALTER COLUMN "sale_id" SET NOT NULL;

ALTER TABLE "pick_links" ADD COLUMN "sale_id" INTEGER;
UPDATE "pick_links" SET "sale_id" = "box_id";
ALTER TABLE "pick_links" ALTER COLUMN "sale_id" SET NOT NULL;

ALTER TABLE "audit_logs" ADD COLUMN "sale_id" INTEGER;
UPDATE "audit_logs" SET "sale_id" = "box_id" WHERE "box_id" IS NOT NULL;

-- 5. 檢查：筆數與內容一致，不一致就中止（整個交易退回）
DO $$
DECLARE
    n_boxes INT;
    n_sales INT;
    n_skus INT;
    n_items INT;
    bad INT;
BEGIN
    SELECT COUNT(*) INTO n_boxes FROM "boxes";
    SELECT COUNT(*) INTO n_sales FROM "sales";
    IF n_boxes <> n_sales THEN
        RAISE EXCEPTION '販售筆數 % 和卡盒筆數 % 不一致', n_sales, n_boxes;
    END IF;

    SELECT COUNT(*) INTO n_skus FROM "card_skus";
    SELECT COUNT(*) INTO n_items FROM "sale_items";
    IF n_skus <> n_items THEN
        RAISE EXCEPTION '販售品項筆數 % 和品項筆數 % 不一致', n_items, n_skus;
    END IF;

    -- 販售欄位逐欄比對
    SELECT COUNT(*) INTO bad
    FROM "boxes" b JOIN "sales" s ON s."id" = b."id"
    WHERE s."box_id" <> b."id"
       OR s."status" IS DISTINCT FROM b."status"
       OR s."status_before_archive" IS DISTINCT FROM b."status_before_archive"
       OR s."open_at" IS DISTINCT FROM b."open_at"
       OR s."close_at" IS DISTINCT FROM b."close_at"
       OR s."box_price" IS DISTINCT FROM b."box_price"
       OR s."allocated_at" IS DISTINCT FROM b."allocated_at"
       OR s."ticket_seq" IS DISTINCT FROM b."ticket_seq"
       OR s."prices_locked_at" IS DISTINCT FROM b."prices_locked_at"
       OR s."leftover_closed_at" IS DISTINCT FROM b."leftover_closed_at";
    IF bad > 0 THEN
        RAISE EXCEPTION '有 % 筆販售的欄位和卡盒不一致', bad;
    END IF;

    SELECT COUNT(*) INTO bad
    FROM "card_skus" k
    JOIN "cards" c ON c."id" = k."card_id"
    LEFT JOIN "sale_items" i ON i."sku_id" = k."id" AND i."sale_id" = c."box_id"
    WHERE i."id" IS NULL
       OR i."reference_price" IS DISTINCT FROM k."reference_price"
       OR i."price_updated_at" IS DISTINCT FROM k."price_updated_at"
       OR i."stock_qty" IS DISTINCT FROM k."stock_qty"
       OR i."pulled_qty" IS DISTINCT FROM k."pulled_qty"
       OR i."pulled_qty_prefilled" IS DISTINCT FROM k."pulled_qty_prefilled"
       OR i."ruten_price" IS DISTINCT FROM k."ruten_price"
       OR i."ruten_image_url" IS DISTINCT FROM k."ruten_image_url"
       OR i."ruten_exported_at" IS DISTINCT FROM k."ruten_exported_at"
       OR i."ruten_exported_qty" IS DISTINCT FROM k."ruten_exported_qty";
    IF bad > 0 THEN
        RAISE EXCEPTION '有 % 個品項的販售資料沒有正確搬到販售品項', bad;
    END IF;

    SELECT COUNT(*) INTO bad FROM "orders" o LEFT JOIN "sales" s ON s."id" = o."sale_id" WHERE s."id" IS NULL;
    IF bad > 0 THEN
        RAISE EXCEPTION '有 % 筆訂單對不到販售', bad;
    END IF;

    SELECT COUNT(*) INTO bad FROM "pick_links" p LEFT JOIN "sales" s ON s."id" = p."sale_id" WHERE s."id" IS NULL;
    IF bad > 0 THEN
        RAISE EXCEPTION '有 % 筆分卡連結對不到販售', bad;
    END IF;

    RAISE NOTICE '檢查通過：卡盒 / 販售 % 筆，品項 / 販售品項 % 筆', n_sales, n_items;
END $$;

-- 6. 拿掉舊的關聯與欄位
ALTER TABLE "orders" DROP CONSTRAINT "orders_box_id_fkey";
DROP INDEX "orders_box_id_user_id_key";
DROP INDEX "pick_links_box_id_idx";

ALTER TABLE "orders" DROP COLUMN "box_id";
ALTER TABLE "pick_links" DROP COLUMN "box_id";

ALTER TABLE "boxes" DROP COLUMN "allocated_at",
DROP COLUMN "box_price",
DROP COLUMN "close_at",
DROP COLUMN "leftover_closed_at",
DROP COLUMN "open_at",
DROP COLUMN "prices_locked_at",
DROP COLUMN "status",
DROP COLUMN "status_before_archive",
DROP COLUMN "ticket_seq",
ADD COLUMN "category" TEXT NOT NULL DEFAULT 'YGO',
ADD COLUMN "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "card_skus" DROP COLUMN "price_updated_at",
DROP COLUMN "pulled_qty",
DROP COLUMN "pulled_qty_prefilled",
DROP COLUMN "reference_price",
DROP COLUMN "ruten_exported_at",
DROP COLUMN "ruten_exported_qty",
DROP COLUMN "ruten_image_url",
DROP COLUMN "ruten_price",
DROP COLUMN "stock_qty";

-- 7. 新的索引與外鍵（名稱與 Prisma 產生的一致）
CREATE INDEX "sales_box_id_idx" ON "sales"("box_id");
CREATE INDEX "sale_items_sku_id_idx" ON "sale_items"("sku_id");
CREATE UNIQUE INDEX "sale_items_sale_id_sku_id_key" ON "sale_items"("sale_id", "sku_id");
CREATE UNIQUE INDEX "orders_sale_id_user_id_key" ON "orders"("sale_id", "user_id");
CREATE INDEX "audit_logs_sale_id_action_type_idx" ON "audit_logs"("sale_id", "action_type");
CREATE INDEX "pick_links_sale_id_idx" ON "pick_links"("sale_id");

ALTER TABLE "sales" ADD CONSTRAINT "sales_box_id_fkey" FOREIGN KEY ("box_id") REFERENCES "boxes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_sku_id_fkey" FOREIGN KEY ("sku_id") REFERENCES "card_skus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
