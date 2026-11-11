// 剩卡與「管理員指定不遞補」的計算（純函式，有單元測試；資料由 lib/order/leftover 從資料庫讀出來再交給這裡）
//
// 名詞：
// - 沒人拿的卡（free）＝ 開出張數 − 已配到張數
// - 排隊（waiting）＝ 沒配到、還有機會遞補的號碼牌（規則見 lib/order/leftover）
// - 指定不遞補（released）＝ 管理員代為退卡時選「不遞補，轉成剩卡」、還沒被買走的張數
//   這幾張不留給排隊的人，直接算剩卡（群內剩卡加購、露天導出）
//
// 剩卡 ＝ 沒人拿的卡 − 留給排隊的張數；留給排隊的張數 ＝ min(排隊人數, 沒人拿的卡 − 指定不遞補)

export function leftoverQty({ pulled, allocated, waiting, released }: { pulled: number; allocated: number; waiting: number; released: number }) {
    const free = Math.max(0, pulled - allocated)
    const kept = Math.min(Math.max(0, released), free)
    return free - Math.min(waiting, free - kept)
}

// 公布後開出張數增加時，最多可以補給排隊的張數（指定不遞補的卡不補）
export function queueRoom({ pulled, allocated, released }: { pulled: number; allocated: number; released: number }) {
    const free = Math.max(0, pulled - allocated)
    return free - Math.min(Math.max(0, released), free)
}

// 從操作紀錄依先後重播出每個品項「指定不遞補、還沒被買走」的張數
// - release：管理員代為退卡、選不遞補（退的是已配到的卡）→ +1
// - sold：剩卡加購 / 管理員代加買走了這個品項 → 先抵掉指定不遞補的張數
//   （有人排隊時，剩卡只會是指定不遞補的卡；沒人排隊時抵掉哪一張都一樣，之後也不會再有人排隊）
// - reset：重新公布配卡，全部重新依號碼牌分配，之前的指定失效
export type ReleaseEvent = { kind: 'release'; skuId: number } | { kind: 'sold'; items: { skuId: number; qty: number }[] } | { kind: 'reset' }

export function remainingReleased(events: ReleaseEvent[]): Map<number, number> {
    const left = new Map<number, number>()
    for (const e of events) {
        if (e.kind === 'reset') left.clear()
        else if (e.kind === 'release') left.set(e.skuId, (left.get(e.skuId) ?? 0) + 1)
        else {
            for (const { skuId, qty } of e.items) {
                const n = left.get(skuId)
                if (n === undefined) continue
                const rest = n - qty
                if (rest > 0) left.set(skuId, rest)
                else left.delete(skuId)
            }
        }
    }
    return left
}
