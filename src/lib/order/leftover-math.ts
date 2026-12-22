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

// 退掉一張已配到的卡之後，這個品項是不是「超配」：公布後調低開出張數會出現配到的人比開出張數多
// （例：開 2 張配給 A、B，之後改成開 1 張）；這時退掉的卡只是填補超配缺口，不能遞補、也不算剩卡
// pulled = null（沒填開出張數）視為不超配，照原本規則遞補
export function isOverAllocated({ pulled, allocatedAfter }: { pulled: number | null; allocatedAfter: number }) {
    return pulled !== null && allocatedAfter >= pulled
}

// 公布後開出張數增加時，最多可以補給排隊的張數（指定不遞補的卡不補）
// rutenUsed：露天已賣、群內現貨賣掉用掉的預購剩卡（lib/inventory/inventory-math leftoverUsed），實體已經不在手上，不能再配給排隊；
// 先算成用掉指定不遞補的卡（跟群友買走剩卡一樣），超過的部分才另外扣
export function queueRoom({ pulled, allocated, released, rutenUsed = 0 }: { pulled: number; allocated: number; released: number; rutenUsed?: number }) {
    const free = Math.max(0, pulled - allocated)
    const room = free - Math.min(Math.max(0, released), free)
    return Math.max(0, room - Math.max(0, rutenUsed - Math.max(0, released)))
}

// 從操作紀錄依先後重播出每個品項「指定不遞補、還沒被買走」的張數
// - release：管理員代為退卡、選不遞補（退的是已配到的卡）→ +1
// - sold：剩卡加購 / 管理員代加買走了這個品項 → 先抵掉指定不遞補的張數
//   （有人排隊時，剩卡只會是指定不遞補的卡；沒人排隊時抵掉哪一張都一樣，之後也不會再有人排隊）
// - decrease：公布後調低開出張數（例如指定不遞補的那張在露天賣掉了）→ 與 sold 相同，先抵掉指定不遞補的張數
//   （拿掉的通常是剩卡、不是已配給群友的卡；不抵掉的話之後追加開盒會少算空位、跳過排隊的群友）
// - reset：重新公布配卡，全部重新依號碼牌分配，之前的指定失效
export type ReleaseEvent =
    | { kind: 'release'; skuId: number }
    | { kind: 'sold'; items: { skuId: number; qty: number }[] }
    | { kind: 'decrease'; skuId: number; qty: number }
    | { kind: 'reset' }

export function remainingReleased(events: ReleaseEvent[]): Map<number, number> {
    const left = new Map<number, number>()
    for (const e of events) {
        if (e.kind === 'reset') left.clear()
        else if (e.kind === 'release') left.set(e.skuId, (left.get(e.skuId) ?? 0) + 1)
        else {
            const items = e.kind === 'decrease' ? [{ skuId: e.skuId, qty: e.qty }] : e.items
            for (const { skuId, qty } of items) {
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

// 公布後開出張數增加時，從排隊的號碼牌挑出要補的（lib/order/leftover fillAfterIncrease 一次撈出所有品項的排隊再交給這裡）
// - take：品項 → 這次最多補幾位（已算好 min(增加張數, queueRoom)），依這個順序回傳
// - excluded：品項 → 不遞補的玩家（退過這張已配到的卡）
// - 每個品項依號碼牌、再依 id 先後挑，與單品項的 backfillCandidates 順序相同
// 回傳每個品項挑到的號碼牌 id（沒挑到的品項不列）
export type WaitingTicket = { id: number; skuId: number; ticketNo: number; userId: string }

export function pickBackfill(
    waiting: WaitingTicket[],
    take: Map<number, number>,
    excluded: Map<number, Set<string>>,
): { skuId: number; ticketIds: number[] }[] {
    const sorted = [...waiting].sort((a, b) => a.ticketNo - b.ticketNo || a.id - b.id)
    const picked = new Map<number, number[]>()
    for (const t of sorted) {
        const limit = take.get(t.skuId) ?? 0
        if (limit <= 0) continue
        if (excluded.get(t.skuId)?.has(t.userId)) continue
        const ids = picked.get(t.skuId) ?? []
        if (ids.length >= limit) continue
        ids.push(t.id)
        picked.set(t.skuId, ids)
    }
    const result: { skuId: number; ticketIds: number[] }[] = []
    for (const skuId of take.keys()) {
        const ids = picked.get(skuId)
        if (ids && ids.length > 0) result.push({ skuId, ticketIds: ids })
    }
    return result
}
