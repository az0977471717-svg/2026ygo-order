// 稀有度共用設定：常見稀有度（由低到高）與排序
// 卡盒頁的稀有度 tag、後台卡片管理的稀有度下拉選單都用這份，順序一致

// OF = Overframe（wiki 寫成「Prismatic Secret(Overframe)」），當成獨立品項
export const COMMON_RARITIES = ['N', 'NR', 'R', 'SR', 'UR', 'UTR', 'SER', 'HR', 'PSER', 'QCSER', 'CR', 'GR', 'ESR', 'UPR', 'OF']

// 常見稀有度依上面的順序；其他稀有度排在後面，彼此維持原本的先後
export function rarityRank(rarity: string) {
    const i = COMMON_RARITIES.indexOf(rarity.toUpperCase())
    return i === -1 ? COMMON_RARITIES.length : i
}

export function sortRarities<T>(list: T[], get: (item: T) => string): T[] {
    return [...list].sort((a, b) => rarityRank(get(a)) - rarityRank(get(b)))
}
