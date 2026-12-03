// 卡圖（群友卡盒頁卡名旁的縮圖，一張卡一張）的共用設定（前後台共用，此檔不可 import prisma）
// - 上傳前在瀏覽器縮到長邊 CARD_IMAGE_MAX_EDGE、轉 JPEG（約 100KB）；縮圖顯示 80px 寬、點開放大也夠清楚
// - 之後若要依稀有度放不同的圖（例：UR、SER 卡框不同），可以在品項加一個欄位、有就優先顯示，卡圖當預設

export const CARD_IMAGE_MAX_EDGE = 800
export const CARD_IMAGE_MAX_BYTES = 1024 * 1024
