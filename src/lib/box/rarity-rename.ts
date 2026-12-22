// 批次改稀有度名稱（例：勾選的卡的 SE 改成 SER）的規則（純邏輯，實際寫入在 /api/admin/boxes/[code]/rarity-rename）
// - 品項（CardSku）直接改名：訂單、價格、開出張數、露天照片都跟著品項走，不會遺失
//   已經有人訂的照改（確認視窗先列出來），訂單會跟著顯示新名稱
// - 同一張卡已經有新名稱的稀有度時無法改名（同卡同稀有度只能有一個品項）：
//   舊的沒人訂（含已取消）→ 確認後刪除舊的（它的價格、露天照片等設定會一起刪掉，確認視窗先列出）
//   舊的有人訂 → 不能合併，略過並列出，請手動處理
import { MAX_RARITY } from './card-input'

export type RenameSku = {
    id: number
    rarity: string
    tickets: number // 訂購紀錄數（含已取消）
    referencePrice: number | null
    rutenPrice: number | null
    rutenImageUrl: string | null
    pulledQty: number | null
    onHandQty?: number // 手上現貨（刪掉會一起消失）
    rutenLocked?: boolean // 導出張數或露天已賣大於 0：不能刪（露天上還有賣場、或要留賣出紀錄）
}
export type RenameCard = { cardNumber: string; skus: RenameSku[] }

export type RarityRenamePlan = {
    rename: { skuId: number; cardNumber: string; tickets: number }[]
    // 刪除舊品項（同卡已有新名稱、舊的沒人訂）；loses：會一起刪掉的設定
    merge: { skuId: number; cardNumber: string; loses: string[] }[]
    // 同卡已有新名稱、舊的有人訂或上過露天：略過
    blocked: { cardNumber: string; tickets: number; ruten?: boolean }[]
}

// 新名稱：去頭尾空白、保留大小寫（和單張卡編輯一樣）
export function parseRarityName(raw: unknown): { rarity: string } | { error: string } {
    const rarity = typeof raw === 'string' ? raw.trim() : ''
    if (!rarity) return { error: '請填寫稀有度' }
    if (rarity.length > MAX_RARITY) return { error: `稀有度限 ${MAX_RARITY} 字` }
    return { rarity }
}

// 刪除舊品項時會一起消失的設定（給確認視窗看）
export function losesOf(s: RenameSku): string[] {
    return [
        s.referencePrice !== null && '定價',
        s.rutenPrice !== null && '露天價',
        s.rutenImageUrl && '露天實卡照',
        s.pulledQty !== null && '開出張數',
        (s.onHandQty ?? 0) > 0 && `手上現貨 ${s.onHandQty} 張`,
    ].filter((x): x is string => !!x)
}

export function planRarityRename(cards: RenameCard[], from: string, to: string): RarityRenamePlan {
    const plan: RarityRenamePlan = { rename: [], merge: [], blocked: [] }
    if (from === to) return plan
    for (const c of cards) {
        const old = c.skus.find((s) => s.rarity === from)
        if (!old) continue
        if (!c.skus.some((s) => s.rarity === to)) plan.rename.push({ skuId: old.id, cardNumber: c.cardNumber, tickets: old.tickets })
        else if (old.tickets > 0 || old.rutenLocked) plan.blocked.push({ cardNumber: c.cardNumber, tickets: old.tickets, ...(old.rutenLocked ? { ruten: true } : {}) })
        else plan.merge.push({ skuId: old.id, cardNumber: c.cardNumber, loses: losesOf(old) })
    }
    return plan
}

// ---------- 批次刪除稀有度（只處理勾選的卡，實際寫入在 /api/admin/boxes/[code]/rarity-delete） ----------
// - 卡上還有其他稀有度 → 只刪這個稀有度的品項（它的定價、露天照片等設定一起刪，確認視窗先列出）
// - 卡上只有這一種稀有度 → 整張卡刪除（卡至少要有一種稀有度）
// - 這個稀有度有人訂過（含已取消）→ 略過，保留號碼牌紀錄
// - 這個稀有度上過露天（導出張數或露天已賣大於 0）→ 略過，露天上還有賣場或要留賣出紀錄
// 遊戲王卡盒的露天導出紀錄不擋（與單張卡移除稀有度相同）
export type DeleteCard = RenameCard & { id: number }

export type RarityDeletePlan = {
    removeSku: { skuId: number; cardNumber: string; loses: string[] }[]
    deleteCard: { cardId: number; cardNumber: string; loses: string[] }[]
    blocked: { cardNumber: string; tickets: number; ruten?: boolean }[]
}

export function planRarityDelete(cards: DeleteCard[], rarity: string): RarityDeletePlan {
    const plan: RarityDeletePlan = { removeSku: [], deleteCard: [], blocked: [] }
    for (const c of cards) {
        const target = c.skus.find((s) => s.rarity === rarity)
        if (!target) continue
        if (target.tickets > 0 || target.rutenLocked) plan.blocked.push({ cardNumber: c.cardNumber, tickets: target.tickets, ...(target.rutenLocked ? { ruten: true } : {}) })
        else if (c.skus.length === 1) plan.deleteCard.push({ cardId: c.id, cardNumber: c.cardNumber, loses: losesOf(target) })
        else plan.removeSku.push({ skuId: target.id, cardNumber: c.cardNumber, loses: losesOf(target) })
    }
    return plan
}
