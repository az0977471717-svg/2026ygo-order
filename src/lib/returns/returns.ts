import 'server-only'

import type { Prisma } from '@/generated/prisma/client'

// 「待審核的退卡申請」查詢條件：有效的明細、玩家已申請退卡、管理員還沒審核
// 封存檢查、後台首頁徽章、卡盒設定、退卡申請列表共用，確保各處算出來的數字一致
// saleId（販售 id）省略時查全部
export function pendingReturnWhere(saleId?: number): Prisma.OrderCardTicketWhereInput {
    return {
        status: 'ACTIVE',
        returnRequestedAt: { not: null },
        ...(saleId === undefined ? {} : { order: { saleId } }),
    }
}
