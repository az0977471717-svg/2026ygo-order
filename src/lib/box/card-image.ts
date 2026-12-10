// 卡圖（群友卡盒頁卡名旁的縮圖，一張卡一張）的共用設定（前後台共用，此檔不可 import prisma）
// - 上傳前在瀏覽器縮到長邊 CARD_IMAGE_MAX_EDGE、轉 JPEG（約 100KB）；縮圖顯示 80px 寬、點開放大也夠清楚
// - 之後若要依稀有度放不同的圖（例：UR、SER 卡框不同），可以在品項加一個欄位、有就優先顯示，卡圖當預設

export const CARD_IMAGE_MAX_EDGE = 800
export const CARD_IMAGE_MAX_BYTES = 1024 * 1024

// 群友卡盒頁顯示哪張圖：有上傳卡圖就用卡圖；沒有時改用這張卡的露天實卡照（開盒後拍的，依品項順序取第一張有照片的）
// 都沒有就不顯示。露天上架以實卡照為主，沒拍照的品項先用卡圖當參考圖，可以換實卡照（lib/ruten/ruten exportImage）
export function displayCardImage(imageUrl: string | null, skus: { rutenImageUrl: string | null }[]): string | null {
    return imageUrl ?? skus.find((s) => s.rutenImageUrl)?.rutenImageUrl ?? null
}
