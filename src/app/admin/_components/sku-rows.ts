// 開盒配卡、定價共用：從 /api/admin/boxes/[code]/skus 載入「一個品項一行」的清單

export type SkuRow = {
    skuId: number
    cardNumber: string
    name: string // 顯示名稱：有中文名用中文名，沒有用日文名
    nameJp: string // 日文官方卡名
    rarity: string
    pulledQty: number | null
    prefilled: boolean // 開出張數是一鍵預填、還沒確認
    price: number | null
    demand: number
    allocated: number
}

export type SkuBox = {
    code: string
    name: string
    status: string // DRAFT = 準備中（沒有公開給群友，可只填開出張數、直接導出露天）
    closeAt: string | null // 直接上露天的販售沒有截單時間
    allocatedAt: string | null
    emptyCount: number
    prefilledEmptyCount: number // 無人訂購、開出張數還是預填沒確認的品項數
    checkedOutCount: number
    unpricedLeftoverCount: number // 有庫存但還沒定價的品項數（群友買不到）；公布配卡前是 0
    rarities: string[] // 這盒有的稀有度（依匯入順序）
    rarityCounts: Record<string, number> // 每個稀有度的品項數
    pricesLockedAt: string | null // 價格定版時間；null = 尚未定版
}

export type SkuResult = { box: SkuBox | null; rows: SkuRow[]; error: string }

// 有人訂購的品項與卡盒基本資料
export async function loadSkus(code: string): Promise<SkuResult> {
    try {
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/skus`)
        const data = await res.json()
        return data.success ? { box: data.box, rows: data.rows, error: '' } : { box: null, rows: [], error: data.error }
    } catch (e) {
        console.error(e)
        return { box: null, rows: [], error: '載入失敗，請稍後再試' }
    }
}

// 無人訂購的品項（展開時才載入）；失敗回傳 null
export async function loadEmptySkus(code: string): Promise<SkuRow[] | null> {
    try {
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/skus?empty=1`)
        const data = await res.json()
        return data.success ? data.rows : null
    } catch (e) {
        console.error(e)
        return null
    }
}
