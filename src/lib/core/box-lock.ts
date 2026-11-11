import 'server-only'

import type { Prisma } from '@/generated/prisma/client'

// 同一個卡盒一次只做一件事：在交易一開始鎖住該卡盒的資料列（SELECT ... FOR UPDATE）
// 會動到價格、結帳、配卡的操作都先呼叫這個函式，同一卡盒的這些操作會依序執行，
// 後面的操作一定看得到前面的結果（例如改價看得到剛完成的結帳、解除定版看得到剛結帳的玩家）
// 回傳交易內讀到的最新狀態，呼叫端應以此重新檢查（不要沿用交易外讀到的舊值）
// 只鎖這一個卡盒，不同卡盒之間互不影響；交易結束（commit / rollback）時自動釋放

export type LockedBox = {
    id: number
    status: string
    openAt: Date
    closeAt: Date
    allocatedAt: Date | null
    pricesLockedAt: Date | null
    leftoverClosedAt: Date | null
}

export async function lockBox(tx: Prisma.TransactionClient, boxId: number): Promise<LockedBox | null> {
    const rows = await tx.$queryRaw<LockedBox[]>`
        SELECT id,
               status,
               open_at AS "openAt",
               close_at AS "closeAt",
               allocated_at AS "allocatedAt",
               prices_locked_at AS "pricesLockedAt",
               leftover_closed_at AS "leftoverClosedAt"
        FROM boxes
        WHERE id = ${boxId}
        FOR UPDATE`
    return rows[0] ?? null
}

// 交易中的商業規則錯誤：拋出後交易回滾，訊息直接回給使用者（預設 409，輸入有誤時用 400）
export class BoxConflict extends Error {
    constructor(
        message: string,
        public status: 400 | 409 = 409
    ) {
        super(message)
    }
}
