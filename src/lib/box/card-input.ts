// 後台新增 / 編輯單張卡的欄位驗證：去除頭尾空白、稀有度保留大小寫
// 稀有度至少要選一種（N 是普卡，是實際的稀有度，不拿來當「沒選」的預設值）
// 匯入卡表（/api/admin/import）也用同一組上限，兩邊存得進去的資料一致
export const MAX_CARD_NUMBER = 50
export const MAX_NAME = 100
export const MAX_RARITY = 20
export const MAX_RARITIES = 20

// name：日文官方卡名（必填）；nameZh：中文卡名（選填，空白存成 null）
export type CardInput = { cardNumber: string; name: string; nameZh: string | null; imageUrl: string | null; rarities: string[] }

// 回傳 { input } 或 { error }；partial = 編輯時只驗證有傳的欄位；itemMode = 周邊商品用語
export function parseCardInput(body: unknown, partial = false, itemMode = false): { input: Partial<CardInput> } | { error: string } {
    const b = (body ?? {}) as Record<string, unknown>
    const input: Partial<CardInput> = {}
    const numLabel = itemMode ? '編號' : '卡號'
    const nameLabel = itemMode ? '商品名稱' : '卡名'
    const imgLabel = itemMode ? '商品圖' : '卡圖'
    const varLabel = itemMode ? '款式' : '稀有度'

    if (!partial || b.cardNumber !== undefined) {
        const cardNumber = typeof b.cardNumber === 'string' ? b.cardNumber.trim() : ''
        if (!cardNumber) return { error: `請填寫${numLabel}` }
        if (cardNumber.length > MAX_CARD_NUMBER) return { error: `${numLabel}限 ${MAX_CARD_NUMBER} 字` }
        input.cardNumber = cardNumber
    }
    if (!partial || b.name !== undefined) {
        const name = typeof b.name === 'string' ? b.name.trim() : ''
        if (!name) return { error: `請填寫${nameLabel}` }
        if (name.length > MAX_NAME) return { error: `${nameLabel}限 ${MAX_NAME} 字` }
        input.name = name
    }
    if (!partial || b.nameZh !== undefined) {
        const nameZh = typeof b.nameZh === 'string' ? b.nameZh.trim() : ''
        if (nameZh.length > MAX_NAME) return { error: `中文卡名限 ${MAX_NAME} 字` }
        input.nameZh = nameZh || null
    }
    if (!partial || b.imageUrl !== undefined) {
        const imageUrl = typeof b.imageUrl === 'string' ? b.imageUrl.trim() : ''
        if (imageUrl && !/^https?:\/\/\S+$/.test(imageUrl)) return { error: `${imgLabel}需為 http(s) 網址` }
        input.imageUrl = imageUrl || null
    }
    if (!partial || b.rarities !== undefined) {
        if (b.rarities !== undefined && !Array.isArray(b.rarities)) return { error: `${varLabel}格式錯誤` }
        const list = (Array.isArray(b.rarities) ? (b.rarities as unknown[]) : [])
            .filter((r): r is string => typeof r === 'string' && r.trim() !== '')
            .map((r) => r.trim())
        const rarities = [...new Set(list)]
        if (rarities.some((r) => r.length > MAX_RARITY)) return { error: `${varLabel}限 ${MAX_RARITY} 字` }
        if (rarities.length > MAX_RARITIES) return { error: `${varLabel}最多 ${MAX_RARITIES} 種` }
        if (rarities.length === 0) return { error: `請選擇${varLabel}（至少一種）` }
        input.rarities = rarities
    }
    return { input }
}
