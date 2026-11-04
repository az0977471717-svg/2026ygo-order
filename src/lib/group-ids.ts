// 依某個值把 id 分組，例如「同價格的品項」「同張數的品項」
// 用途：同一個值的資料合併成一次 updateMany，品項很多時也只需要少數幾次查詢
// 例：groupIdsBy(items, (i) => i.price, (i) => i.skuId) → Map { 100 => [1, 2], 200 => [3] }
export function groupIdsBy<T, K>(items: T[], keyOf: (item: T) => K, idOf: (item: T) => number): Map<K, number[]> {
    const groups = new Map<K, number[]>()
    for (const item of items) {
        const key = keyOf(item)
        const ids = groups.get(key)
        if (ids) ids.push(idOf(item))
        else groups.set(key, [idOf(item)])
    }
    return groups
}
