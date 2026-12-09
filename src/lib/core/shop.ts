import 'server-only'

import { prisma } from '@/lib/core/prisma'

// 目前的店家（租戶）（只在伺服器端使用）
// - 現在每套部署只有一家店：slug = default，第一次使用時自動建立
// - 之後整合成多店平台時，只要把 getCurrentShopId 改成依網址（例：/s/<slug>）或網域判斷，
//   其他程式一律透過這裡取得店家，不要在別處寫死店家 id

export const DEFAULT_SHOP_SLUG = 'default'
const DEFAULT_SHOP_NAME = '遊戲王群組預購'

let cached: Promise<string> | null = null

export function getCurrentShopId(): Promise<string> {
    if (!cached) {
        cached = prisma.shop
            .upsert({
                where: { slug: DEFAULT_SHOP_SLUG },
                update: {},
                create: { slug: DEFAULT_SHOP_SLUG, name: DEFAULT_SHOP_NAME },
                select: { id: true },
            })
            .then((s) => s.id)
            .catch((e) => {
                // 失敗（例如資料庫暫時連不上）不快取，下次重試
                cached = null
                throw e
            })
    }
    return cached
}

// 查詢使用者顯示名稱用的 select：LINE 名稱 + 在這家店的暱稱；搭配 lib/box/display-name 的 memberDisplayName
export function userNameSelect(shopId: string) {
    return {
        lineDisplayName: true,
        memberships: { where: { shopId }, select: { groupNickname: true } },
    } as const
}

// 用卡盒代碼查詢時的 where 條件：卡盒代碼只在同一家店內不重複
// 用法：prisma.box.findUnique({ where: await shopBoxWhere(code), select: {...} })
export async function shopBoxWhere(code: string) {
    return { shopId_code: { shopId: await getCurrentShopId(), code } }
}

// 用卡盒代碼查詢販售時的 where 條件（prisma.sale.findFirst）
// 目前一個卡盒最多一次販售（lib/sale/sale），所以代碼就能對到唯一的販售；之後開放多次販售時要再帶第幾次
// 用法：prisma.sale.findFirst({ where: await shopSaleWhere(code), select: {...} })
export async function shopSaleWhere(code: string) {
    return { box: { shopId: await getCurrentShopId(), code } }
}
