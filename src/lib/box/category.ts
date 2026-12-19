// 商品行為模式（Box.mode）與分類（Box.category）的統一設定檔（前後端共用，不可 import prisma）
// 行為模式與分類分開：
// - mode 決定系統行為與介面（CATALOG 卡盒型錄 vs ITEM 周邊商品），不靠猜 category
// - category 決定篩選分組、中文名稱、是否支援遊戲王 wiki 匯入、預設露天類別碼

export type BoxMode = 'CATALOG' | 'ITEM'

export const BOX_MODES: readonly BoxMode[] = ['CATALOG', 'ITEM'] as const
export const DEFAULT_BOX_MODE: BoxMode = 'CATALOG'

// 周邊商品的預設單一規格（存在 card_skus.rarity）：只有單一款式時，露天標題自動省略這四個字
export const SINGLE_VARIANT = '單一款式'

// 露天常用類別編號
export const RUTEN_CATEGORY_YGO = '000500140001' // 玩具公仔 → 紙牌遊戲 → 遊戲王
export const RUTEN_CATEGORY_ACCESSORY = '000500140020' // 玩具公仔 → 紙牌遊戲 → 紙牌週邊

export const RUTEN_CATEGORY_PRESETS = [
    { code: RUTEN_CATEGORY_YGO, label: '遊戲王（紙牌遊戲 → 遊戲王）' },
    { code: RUTEN_CATEGORY_ACCESSORY, label: '紙牌週邊（紙牌遊戲 → 紙牌週邊）' },
] as const

export type CategoryDef = {
    code: string
    label: string
    defaultMode: BoxMode
    hasWikiImport: boolean // 遊戲王日版專屬（遊戯王カードWiki、Yugipedia、百鴿、官網）
    rutenCategory: string
}

export const BOX_CATEGORIES: Record<string, CategoryDef> = {
    YGO: {
        code: 'YGO',
        label: '遊戲王卡盒',
        defaultMode: 'CATALOG',
        hasWikiImport: true,
        rutenCategory: RUTEN_CATEGORY_YGO,
    },
    ACCESSORY: {
        code: 'ACCESSORY',
        label: '周邊商品',
        defaultMode: 'ITEM',
        hasWikiImport: false,
        rutenCategory: RUTEN_CATEGORY_ACCESSORY,
    },
}

// 建立周邊時的常見種類快選（點一下帶入名稱與建議代號，仍可自行修改）
// 周邊常用品名（新增商品時點一下帶入名稱，手機少打字）：只是填字，不是分類也不是標籤，不會另外存
export const ITEM_NAME_SUGGESTIONS = ['第一層卡套', '外層卡套', '卡盒', '備牌盒', '桌墊', '卡本'] as const

// 周邊商品的常用款式快選（純顏色／表面類，手機少打字；刻意不放「單一款式」與「60入/100入」避免被當成標籤拆成多筆）
export const COMMON_VARIANTS = ['黑', '白', '透明', '霧面', '紅', '藍'] as const

export function isBoxMode(v: unknown): v is BoxMode {
    return v === 'CATALOG' || v === 'ITEM'
}

export function isKnownCategory(v: unknown): v is keyof typeof BOX_CATEGORIES {
    return typeof v === 'string' && v in BOX_CATEGORIES
}

// 限定合法配對：CATALOG 只能配型錄類（如 YGO），ITEM 只能配周邊類（如 ACCESSORY）
export function isValidModeCategory(mode: BoxMode, category: string): boolean {
    const def = BOX_CATEGORIES[category]
    return !!def && def.defaultMode === mode
}

export type ItemVariantInput = {
    skuId?: number
    name: string // 留空代表「單一款式」（僅 1 列時合法）
}

// 解析並驗證周邊商品的款式清單（前後端共用）：
// - 只有 1 列時：可留空（底層存成 SINGLE_VARIANT），也可以取名字（手打「單一款式」視同留空）
// - 有 2 列以上時：每一列都要有名字、不可重複、不可手打保留字「單一款式」
export function normalizeItemVariants(
    input: readonly ItemVariantInput[],
    maxLen = 20,
    maxCount = 20
): { rows: { skuId?: number; rarity: string }[] } | { error: string } {
    if (input.length === 0) return { error: '至少需要一列款式' }
    if (input.length > maxCount) return { error: `款式最多 ${maxCount} 種` }

    if (input.length === 1) {
        const trimmed = input[0].name.trim()
        if (trimmed.length > maxLen) return { error: `款式名稱限 ${maxLen} 字` }
        const rarity = !trimmed || isSingleVariant(trimmed) ? SINGLE_VARIANT : trimmed
        return { rows: [{ ...(input[0].skuId !== undefined ? { skuId: input[0].skuId } : {}), rarity }] }
    }

    const seen = new Set<string>()
    const out: { skuId?: number; rarity: string }[] = []
    for (const row of input) {
        const trimmed = row.name.trim()
        if (!trimmed) return { error: '有 2 列以上款式時，每一列都要填寫名稱' }
        if (trimmed.length > maxLen) return { error: `款式名稱限 ${maxLen} 字` }
        if (isSingleVariant(trimmed)) return { error: `有 2 列以上款式時，不能使用「${SINGLE_VARIANT}」當名稱` }
        if (seen.has(trimmed)) return { error: `款式名稱「${trimmed}」重複了` }
        seen.add(trimmed)
        out.push({ ...(row.skuId !== undefined ? { skuId: row.skuId } : {}), rarity: trimmed })
    }
    return { rows: out }
}

// 簡化版字串清單驗證（相容只傳名稱陣列的情境）；合法回傳空字串
export function validateItemVariants(variants: string[]): string {
    const res = normalizeItemVariants(variants.map((name) => ({ name })))
    return 'error' in res ? res.error : ''
}

// 周邊品項是否鎖定（只看進行中、尚未結束的上架：有導出過露天、或有設定上架數量）：
// 已結束（ARCHIVED）的上架不鎖定，避免上架結束後商品或停產款式被永久鎖死
export type RutenActivityItem = {
    pulledQty: number | null
    rutenExportedAt: Date | string | null
    sale?: { status: string } | null
}

export function summarizeRutenActivity(saleItems: readonly RutenActivityItem[]): {
    activeQty: number
    activeExported: boolean
    locked: boolean
} {
    let activeQty = 0
    let activeExported = false
    for (const i of saleItems) {
        if (i.sale?.status === 'ARCHIVED') continue
        if ((i.pulledQty ?? 0) > 0) activeQty += i.pulledQty ?? 0
        if (i.rutenExportedAt !== null) activeExported = true
    }
    return { activeQty, activeExported, locked: activeExported || activeQty > 0 }
}

// 周邊商品能不能刪除：只有進行中的上架已導出到露天才擋（露天上可能已經刊登，刪了會對不上帳）；
// 只填了上架數量、還沒導出的可以刪，數量跟著清掉（移除款式仍用 hasRutenActivity，數量也算）
export function isItemDeleteLocked(saleItems: readonly RutenActivityItem[]): boolean {
    return summarizeRutenActivity(saleItems).activeExported
}

export function hasRutenActivity(saleItems: readonly RutenActivityItem[]): boolean {
    return summarizeRutenActivity(saleItems).locked
}

export function isItemSkuLocked(sku: {
    ticketCount?: number
    saleItems?: readonly RutenActivityItem[]
}): boolean {
    return (sku.ticketCount ?? 0) > 0 || hasRutenActivity(sku.saleItems ?? [])
}

export function isItemMode(box: { mode?: string | null } | string | null | undefined): boolean {
    if (!box) return false
    return typeof box === 'string' ? box === 'ITEM' : box.mode === 'ITEM'
}

export function hasWikiImport(box: { mode?: string | null; category?: string | null } | null | undefined): boolean {
    if (!box || isItemMode(box)) return false
    return BOX_CATEGORIES[box.category ?? 'YGO']?.hasWikiImport ?? false
}

export function categoryLabel(category: string): string {
    return BOX_CATEGORIES[category]?.label ?? category
}

export function defaultRutenCategory(box: { mode?: string | null; category?: string | null } | null | undefined): string {
    if (box?.category && BOX_CATEGORIES[box.category]) {
        return BOX_CATEGORIES[box.category].rutenCategory
    }
    return isItemMode(box) ? RUTEN_CATEGORY_ACCESSORY : RUTEN_CATEGORY_YGO
}

export function isSingleVariant(rarity: string): boolean {
    return rarity.trim() === SINGLE_VARIANT
}

// 代號不重複：重複時在尾端加 -2、-3…（上限 32 字，符合 isValidBoxCode）
export function uniqueBoxCode(base: string, existingCodes: Iterable<string>): string {
    const used = new Set([...existingCodes].map((c) => c.toUpperCase()))
    const clean = base.trim().toUpperCase().slice(0, 32)
    if (!clean || !used.has(clean)) return clean
    for (let n = 2; n < 1000; n++) {
        const suffix = `-${n}`
        const candidate = `${clean.slice(0, 32 - suffix.length)}${suffix}`
        if (!used.has(candidate)) return candidate
    }
    return clean
}

// 周邊商品自動料號：找現有純數字編號的最大值 + 1，補零成 3 碼（例：001、002…）
export function nextAutoItemCode(existingNumbers: Iterable<string>): string {
    const used = new Set<string>()
    let max = 0
    for (const raw of existingNumbers) {
        const t = raw.trim()
        used.add(t)
        if (/^\d{1,6}$/.test(t)) {
            const n = Number(t)
            if (n > max) max = n
        }
    }
    for (let n = max + 1; n < 1_000_000; n++) {
        const candidate = String(n).padStart(3, '0')
        if (!used.has(candidate)) return candidate
    }
    return String(Date.now())
}
