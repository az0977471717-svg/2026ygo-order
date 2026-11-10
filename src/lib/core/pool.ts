// 限制同時進行的數量，依序處理一批非同步工作（前後端共用）
// 例：runPool(urls, 4, async (url) => { ... }) 同時最多 4 個；任何一個丟出錯誤，整批就失敗（要容錯請在 fn 內 catch）
export async function runPool<T>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<void>) {
    let next = 0
    const worker = async () => {
        while (next < items.length) await fn(items[next++])
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker))
}
