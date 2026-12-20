// 大批退卡（核准退卡申請、代為退卡）分批處理：每批一個交易
// 一張退卡約 6～7 次查詢（取消、記紀錄、查開出張數、算已配、找遞補、遞補），一次處理上百張可能超過交易時限整批失敗；
// 分批後每批各自完成，中途失敗時前面的批次已生效，回報處理了幾張、請重新整理後處理剩下的
// 遞補要依序一張張算才正確，所以批次內仍逐張處理、批次間依同樣的順序（呼叫端排好的 id 順序）

// 25 張一批：本機打 Neon 每張約 0.27 秒（一批約 7 秒），Vercel 與 Neon 同區會快很多，都遠低於交易時限 20 秒
export const RETURN_CHUNK = 25

export type ReturnTally = { count: number; promoted: number; leftover: number; overfilled: number }

export const emptyTally = (): ReturnTally => ({ count: 0, promoted: 0, leftover: 0, overfilled: 0 })

export const addTally = (a: ReturnTally, b: ReturnTally): ReturnTally => ({
    count: a.count + b.count,
    promoted: a.promoted + b.promoted,
    leftover: a.leftover + b.leftover,
    overfilled: a.overfilled + b.overfilled,
})

export function chunkIds<T>(ids: T[], size = RETURN_CHUNK): T[][] {
    const out: T[][] = []
    for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size))
    return out
}

// 依序跑每一批；某批失敗就停下，回傳已完成的合計與錯誤（error = null 表示全部完成）
export async function runReturnChunks(
    ids: number[],
    runChunk: (part: number[]) => Promise<ReturnTally>,
    size = RETURN_CHUNK
): Promise<{ tally: ReturnTally; error: unknown }> {
    let tally = emptyTally()
    for (const part of chunkIds(ids, size)) {
        try {
            tally = addTally(tally, await runChunk(part))
        } catch (error) {
            return { tally, error }
        }
    }
    return { tally, error: null }
}

// 中途失敗、前面已處理一部分時的訊息
export const partialReturnMessage = (verb: string, done: number, total: number, reason: string) =>
    `已${verb} ${done} 張，其餘 ${total - done} 張沒有處理（${reason}），請重新整理後再處理剩下的`
