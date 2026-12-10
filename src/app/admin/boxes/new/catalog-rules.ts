// 加入型錄精靈的規則（純函式，規則見 catalog-rules.test.ts）
// - 代號一律由系統決定：wiki 寫的略號 → 卡表最多的卡號開頭 → 查詢打的簡稱；使用者不能自己取
// - 代號重複：名稱相同 = 同一盒（打開它或更新卡表）；名稱不同 = 別盒，自動在後面加 -2、-3…

export const CODE_RE = /^[A-Za-z0-9_-]{1,32}$/

type Row = { cardNumber: string; rarities: string[]; unknownRarities: string[]; nameZh?: string | null }

// 卡表最多的卡號開頭（RV02-JP001 → RV02）
export function cardPrefix(rows: Pick<Row, 'cardNumber'>[]): string | null {
    const counts = new Map<string, number>()
    for (const r of rows) {
        const p = r.cardNumber.split('-')[0].trim().toUpperCase()
        if (p && CODE_RE.test(p)) counts.set(p, (counts.get(p) ?? 0) + 1)
    }
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}

// 只打簡稱、不能自己改：轉大寫；不合格式回傳 null
export function codeFromQuery(query: string): string | null {
    const q = query.trim().toUpperCase()
    return CODE_RE.test(q) ? q : null
}

export function guessCode(wikiCode: string | null, rows: Pick<Row, 'cardNumber'>[], query: string): string | null {
    if (wikiCode && CODE_RE.test(wikiCode)) return wikiCode
    return cardPrefix(rows) ?? codeFromQuery(query)
}

const sameCode = (a: string, b: string) => a.toUpperCase() === b.toUpperCase()
const sameName = (a: string, b: string) => a.normalize('NFKC').trim().toLowerCase() === b.normalize('NFKC').trim().toLowerCase()

export type Duplicate<B> = { kind: 'same' | 'other'; box: B; next: string }

// 型錄裡已經有這個代號：名稱一樣是同一盒（same），不一樣是別盒（other，next = 自動編號的代號）
export function findDuplicate<B extends { code: string; name: string }>(code: string, name: string, boxes: B[]): Duplicate<B> | null {
    const box = boxes.find((b) => sameCode(b.code, code))
    if (!box) return null
    return { kind: sameName(box.name, name) ? 'same' : 'other', box, next: nextFreeCode(code, boxes.map((b) => b.code)) }
}

// 下一個沒用過的代號：RV02 → RV02-2 → RV02-3…（太長時截短原代號，總長不超過 32）
export function nextFreeCode(code: string, used: string[]): string {
    for (let n = 2; ; n++) {
        const suffix = `-${n}`
        const candidate = code.slice(0, 32 - suffix.length) + suffix
        if (!used.some((u) => sameCode(u, candidate))) return candidate
    }
}

// 卡表摘要：幾張卡、幾個品項（卡 × 稀有度）、不認得的稀有度
export function rowsSummary(rows: Row[]) {
    return {
        cards: rows.length,
        items: rows.reduce((s, r) => s + r.rarities.length, 0),
        unknown: [...new Set(rows.flatMap((r) => r.unknownRarities))],
    }
}

export function chunk<T>(list: T[], size: number): T[][] {
    const out: T[][] = []
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
    return out
}

// 匯入進度（0～100）：建立型錄 10%、查中文卡名 10～85%、匯入卡表 85～100%
export function progressPercent(step: 'create' | 'zh' | 'import' | 'done', zhDone = 0, zhTotal = 0) {
    if (step === 'create') return 5
    if (step === 'zh') return 10 + Math.round((zhTotal > 0 ? zhDone / zhTotal : 1) * 75)
    if (step === 'import') return 90
    return 100
}
