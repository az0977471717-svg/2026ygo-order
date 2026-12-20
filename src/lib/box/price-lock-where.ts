import type { Prisma } from '@/generated/prisma/client'

// 定版前「還要有價格」但還沒定價的品項：定版 API（/api/admin/boxes/[code]/price-lock）與後台首頁統計
// （/api/admin/boxes/[code]/stats 的未定價品項數）共用，兩邊的條件才會一致
// - 公布配卡前：所有有人訂（有效號碼牌）的品項
// - 公布配卡後：只算有配到卡的品項（開出 0 張、沒人配到的不用定價）
export function unpricedNeededWhere(saleId: number, published: boolean): Prisma.SaleItemWhereInput {
    return {
        saleId,
        referencePrice: null,
        sku: { tickets: { some: { status: 'ACTIVE', ...(published ? { isAllocated: true } : {}), order: { saleId } } } },
    }
}
