// 後台辨認卡盒用的規則：匯入卡表時檢查卡號開頭（卡盒清單的分頁與搜尋見 box-sales）
// 前台與後台共用；此檔不可 import prisma，因為瀏覽器端也會使用

// ---------- 匯入卡表：卡號開頭跟卡盒代號不同 ----------
// 卡號通常是「卡盒代號-JPxxx」（例：IMPH-JP001）；匯入的卡沒有一張以這個卡盒的代號開頭時，很可能是開錯卡盒
// 代號沒有英文字母（例：1307）時不檢查，回傳 null；不同時回傳讀到的卡號開頭（最多 3 個，依張數多到少）
export function cardPrefixMismatch(boxCode: string, cardNumbers: string[]): string[] | null {
    if (!/[a-z]/i.test(boxCode) || cardNumbers.length === 0) return null
    const code = boxCode.toUpperCase()
    const counts = new Map<string, number>()
    for (const n of cardNumbers) {
        const prefix = n.split('-')[0].trim().toUpperCase()
        if (prefix === code) return null
        if (prefix) counts.set(prefix, (counts.get(prefix) ?? 0) + 1)
    }
    if (counts.size === 0) return null
    return [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([p]) => p)
}
