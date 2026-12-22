// 卡片管理「卡號範圍」勾選：用卡號最後一段數字比大小（MVB1-JP018 → 18）
// 輸入可以只打數字（18）或帶前綴（JP018、MVB1-JP018），都取最後一段數字；只填一格 = 只勾那一號；前後顛倒會自動對調

// 卡號（或輸入）最後一段數字；沒有數字時回傳 null
export function cardSerial(text: string): number | null {
    const m = text.trim().match(/(\d+)\D*$/)
    return m ? Number(m[1]) : null
}

// 範圍輸入 → [小, 大]；兩格都沒有數字時回傳 null
export function parseCardRange(from: string, to: string): [number, number] | null {
    const a = cardSerial(from)
    const b = cardSerial(to)
    if (a === null && b === null) return null
    const lo = a ?? b!
    const hi = b ?? a!
    return lo <= hi ? [lo, hi] : [hi, lo]
}

export function inCardRange(cardNumber: string, range: [number, number]): boolean {
    const n = cardSerial(cardNumber)
    return n !== null && n >= range[0] && n <= range[1]
}
