// 後台辨認卡盒用的規則：卡盒清單分組、搜尋、匯入卡表時檢查卡號開頭（顏色依狀態，見 box-status 的 getBoxStatusBadge）
// 前台與後台共用；此檔不可 import prisma，因為瀏覽器端也會使用

type BoxLike = { code: string; name: string; status: string; allocatedAt?: string | Date | null; leftoverClosedAt?: string | Date | null }

// ---------- 分組 ----------
// - 進行中：準備中、預購中、加購中、配卡中、剩卡加購（群內還在賣、還在開盒配卡）
// - 已結束：群內已經不賣了（剩卡停售、已結算），只剩結帳、露天、退卡等收尾
// - 已封存：已結團（大廳不顯示）
export type BoxGroup = 'ACTIVE' | 'ENDED' | 'ARCHIVED'

export const BOX_GROUPS: { key: BoxGroup; label: string; defaultOpen: boolean }[] = [
    { key: 'ACTIVE', label: '進行中', defaultOpen: true },
    { key: 'ENDED', label: '已結束', defaultOpen: false },
    { key: 'ARCHIVED', label: '已封存', defaultOpen: false },
]

export function boxGroup(box: BoxLike): BoxGroup {
    if (box.status === 'ARCHIVED') return 'ARCHIVED'
    if (box.status === 'SETTLED') return 'ENDED'
    if (box.status === 'ALLOCATING' && box.allocatedAt && box.leftoverClosedAt) return 'ENDED'
    return 'ACTIVE'
}

// 依代號或名稱搜尋（不分大小寫、忽略前後空白）；空字串回傳全部
export function filterBoxes<T extends BoxLike>(boxes: T[], query: string): T[] {
    const q = query.trim().toLowerCase()
    if (!q) return boxes
    return boxes.filter((b) => b.code.toLowerCase().includes(q) || b.name.toLowerCase().includes(q))
}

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
