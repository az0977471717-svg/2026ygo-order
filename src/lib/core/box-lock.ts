import 'server-only'

import type { Prisma } from '@/generated/prisma/client'
import { UserFacingError } from '@/lib/core/user-facing-error'

// 同一次販售一次只做一件事：在交易一開始鎖住該販售的資料列（sales，SELECT ... FOR UPDATE）
// 會動到價格、結帳、配卡的操作都先呼叫這個函式，同一次販售的這些操作會依序執行，
// 後面的操作一定看得到前面的結果（例如改價看得到剛完成的結帳、解除定版看得到剛結帳的玩家）
// 回傳交易內讀到的最新狀態，呼叫端應以此重新檢查（不要沿用交易外讀到的舊值）
// 只鎖這一次販售，不同販售之間互不影響；交易結束（commit / rollback）時自動釋放

export type LockedBox = {
    id: number
    status: string
    openAt: Date | null
    closeAt: Date | null
    allocatedAt: Date | null
    pricesLockedAt: Date | null
    leftoverClosedAt: Date | null
}

// saleId：販售 id（sales.id）；名稱沿用 lockBox，因為使用者眼中鎖的仍是「這一盒」
export async function lockBox(tx: Prisma.TransactionClient, saleId: number): Promise<LockedBox | null> {
    const rows = await tx.$queryRaw<LockedBox[]>`
        SELECT id,
               status,
               open_at AS "openAt",
               close_at AS "closeAt",
               allocated_at AS "allocatedAt",
               prices_locked_at AS "pricesLockedAt",
               leftover_closed_at AS "leftoverClosedAt"
        FROM sales
        WHERE id = ${saleId}
        FOR UPDATE`
    return rows[0] ?? null
}

// 改型錄（卡表、稀有度、刪卡）時用：鎖住卡盒和它所有的販售（依 id 順序，避免互等）
// 下單、配卡、改價都會先鎖販售，所以型錄改動和這盒任何一次販售的操作都會依序執行
// 回傳卡盒是否存在
export async function lockBoxCatalog(tx: Prisma.TransactionClient, boxId: number): Promise<boolean> {
    const boxes = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM boxes WHERE id = ${boxId} FOR UPDATE`
    if (boxes.length === 0) return false
    await tx.$queryRaw`SELECT id FROM sales WHERE box_id = ${boxId} ORDER BY id FOR UPDATE`
    return true
}

// 會動到庫存（還能賣）的販售操作用這個：先鎖卡盒和它所有的販售（lockBoxCatalog），再回傳這次販售的最新狀態
// 預購和群內現貨是同一盒的兩列販售，只鎖其中一列擋不住另一邊：調低開出張數、追加開盒、重新公布、群內現貨下單、
// 庫存操作都走這裡，一律先鎖卡盒，彼此依序執行、不會超賣，鎖的順序也一致（卡盒 → 販售），不會互等
export async function lockSaleInBox(tx: Prisma.TransactionClient, saleId: number, boxId: number): Promise<LockedBox | null> {
    if (!(await lockBoxCatalog(tx, boxId))) return null
    return lockBox(tx, saleId)
}

// 交易中的商業規則錯誤：拋出後交易回滾，訊息直接回給使用者（預設 409，輸入有誤時用 400）
export class BoxConflict extends UserFacingError {
    constructor(
        message: string,
        public status: 400 | 409 = 409
    ) {
        super(message)
    }
}
