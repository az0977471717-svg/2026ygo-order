// 多人同時編輯：儲存時帶上「載入時看到的值」（expected），伺服器在交易裡比對目前的值，
// 有人剛改過就整批不存、回 409，並帶那幾項目前的值，畫面只更新那幾列（不會無聲蓋掉對方）
// 用在定價（/prices）、露天改價（/ruten PUT）；開盒配卡（/allocation）有自己的版本（多帶預填旗標）
// 這裡只放純函式（加測試）；丟出的錯誤在 stale-conflict.ts（伺服器專用）

// 請求裡的 expected：沒帶 = undefined（舊版頁面，照舊直接覆寫）；null = 載入時沒有值；其他要是整數
// 格式不對回傳 'invalid'
export function parseExpected(raw: unknown): number | null | undefined | 'invalid' {
    if (raw === undefined) return undefined
    if (raw === null) return null
    return typeof raw === 'number' && Number.isInteger(raw) ? raw : 'invalid'
}

// 載入後被改過的品項（有帶 expected、而且跟目前的值不同）
export function staleItems<T extends { skuId: number; expected?: number | null }>(items: T[], current: Map<number, number | null>): T[] {
    return items.filter((i) => i.expected !== undefined && (current.get(i.skuId) ?? null) !== i.expected)
}

// 「以下品項剛被其他人改過，這次沒有儲存：JP001 SR（你看到：未定價，現在：$300）」
export function staleMessage(
    stale: { skuId: number; expected?: number | null }[],
    current: Map<number, number | null>,
    label: (skuId: number) => string,
    show: (v: number | null) => string
): string {
    return `以下品項剛被其他人改過，這次沒有儲存：${stale
        .map((s) => `${label(s.skuId)}（你看到：${show(s.expected ?? null)}，現在：${show(current.get(s.skuId) ?? null)}）`)
        .join('、')}`
}
