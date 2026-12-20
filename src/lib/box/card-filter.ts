// 卡盒頁卡表的篩選（純函式，可測試；畫面在 app/box/[code]/box-order.tsx）
// - kw：卡號或卡名（已轉小寫、去頭尾空白；空字串 = 不篩）
// - rarities：只看這些稀有度（空陣列 = 不篩）
// - pickedOnly：只看已選（張數 > 0）的品項；null = 不篩
//   「只看已選」時由呼叫端把 kw、rarities 傳空的，列出所有已選的卡
type FilterSku = { id: number; rarity: string }
type FilterCard = { cardNumber: string; skus: FilterSku[] }

export function filterCards<C extends FilterCard>(
    cards: C[],
    opts: {
        kw: string
        rarities: string[]
        pickedOnly: Record<number, number> | null
        matchesName: (card: C, kw: string) => boolean
    }
): C[] {
    const { kw, rarities, pickedOnly, matchesName } = opts
    return cards
        .filter((card) => !kw || card.cardNumber.toLowerCase().includes(kw) || matchesName(card, kw))
        .map((card) => ({
            ...card,
            skus: card.skus.filter(
                (sku) => (rarities.length === 0 || rarities.includes(sku.rarity)) && (!pickedOnly || (pickedOnly[sku.id] ?? 0) > 0)
            ),
        }))
        .filter((card) => card.skus.length > 0)
}
