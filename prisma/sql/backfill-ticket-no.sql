-- 一次性補資料：號碼牌改為「同一次送出共用一個號碼」之前建立的明細，ticket_no 都是 0
-- 依「同一張訂單、同一個建立時間」視為同一次送出，每盒依送出先後重新編號 1, 2, 3...
-- 執行時機：先 `npx prisma db push` 新增欄位，再執行本檔；重複執行不會影響已編號的資料

WITH grouped AS (
    SELECT t.id, o.box_id,
           MIN(t.id) OVER (PARTITION BY t.order_id, t.created_at) AS first_id
    FROM order_card_tickets t
    JOIN orders o ON o.id = t.order_id
    WHERE t.ticket_no = 0
),
numbered AS (
    SELECT g.id,
           COALESCE((SELECT MAX(t2.ticket_no) FROM order_card_tickets t2 JOIN orders o2 ON o2.id = t2.order_id WHERE o2.box_id = g.box_id), 0)
           + DENSE_RANK() OVER (PARTITION BY g.box_id ORDER BY g.first_id) AS no
    FROM grouped g
)
UPDATE order_card_tickets t
SET ticket_no = n.no
FROM numbered n
WHERE n.id = t.id;

-- 每盒的號碼牌計數器接續目前最大號碼
UPDATE boxes b
SET ticket_seq = COALESCE((
    SELECT MAX(t.ticket_no)
    FROM order_card_tickets t
    JOIN orders o ON o.id = t.order_id
    WHERE o.box_id = b.id
), 0);
