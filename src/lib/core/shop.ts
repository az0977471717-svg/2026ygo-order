import 'server-only'

import { cacheLife } from 'next/cache'

import { prisma } from '@/lib/core/prisma'

// 目前的店家（租戶）（只在伺服器端使用）
// - 現在每套部署只有一家店：slug = default，第一次使用時自動建立
// - 之後整合成多店平台時，只要把 getCurrentShopId 改成依網址（例：/s/<slug>）或網域判斷，
//   其他程式一律透過這裡取得店家，不要在別處寫死店家 id

export const DEFAULT_SHOP_SLUG = 'default'
const DEFAULT_SHOP_NAME = '遊戲王群組預購'

// 店家 id 不會變：用 'use cache' 記住（不要改回模組變數）
// 預先渲染的暖快取階段只等 'use cache' 填好，一般的資料庫查詢不會等；第一次查店家較慢時，暖快取會在
// 卡表等快取開始前就結束，最後階段出現「Unexpected cache miss after cache warming phase」，那段變成執行時才算
// 查詢失敗（例如資料庫暫時連不上）時丟出錯誤、不會存進快取，下次重試
export async function getCurrentShopId(): Promise<string> {
    'use cache'
    cacheLife('max')
    const shop = await prisma.shop.upsert({
        where: { slug: DEFAULT_SHOP_SLUG },
        update: {},
        create: { slug: DEFAULT_SHOP_SLUG, name: DEFAULT_SHOP_NAME },
        select: { id: true },
    })
    return shop.id
}

// proxy（維護模式檢查）用：proxy 不支援 'use cache'，改用模組變數記住；頁面與 API 一律用 getCurrentShopId
// 不要在 'use cache' 裡呼叫這個（等外面建立的 promise 會卡住快取）
let proxyCached: Promise<string> | null = null
export function getShopIdForProxy(): Promise<string> {
    if (!proxyCached) {
        proxyCached = prisma.shop
            .upsert({
                where: { slug: DEFAULT_SHOP_SLUG },
                update: {},
                create: { slug: DEFAULT_SHOP_SLUG, name: DEFAULT_SHOP_NAME },
                select: { id: true },
            })
            .then((s) => s.id)
            .catch((e) => {
                // 失敗（例如資料庫暫時連不上）不記住，下次重試
                proxyCached = null
                throw e
            })
    }
    return proxyCached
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
// 一個卡盒可以有多次販售（lib/sale/sale）：單卡預購最多一次，露天上架同時只能一次、結束後可以再開
// - 沒給 saleId：這盒的單卡預購（群友端、開盒配卡、定價、訂購明細等預購的頁面都用這個，網址只帶卡盒代號）
// - 有給 saleId（網址 ?sale=）：指定那一次販售，但仍要是這家店、這個卡盒的（露天上架用）
// 用法：prisma.sale.findFirst({ where: await shopSaleWhere(code, saleId), select: {...} })
export async function shopSaleWhere(code: string, saleId?: number | null) {
    const box = { shopId: await getCurrentShopId(), code }
    // 整盒預購有自己的路由（api/admin/boxes/[code]/box-preorder），帶 ?sale= 的通用路由（封存、露天歷史）查不到它
    return saleId ? { id: saleId, box, kind: { not: 'BOX_PREORDER' } } : { box, kind: 'PREORDER' }
}

// 網址的 ?sale=（指定哪一次販售）；沒帶回傳 null（= 這盒的單卡預購）
// 有帶但格式不對（例：?sale=undefined）回傳 -1：查不到任何販售 → 404，
// 不能退回成單卡預購（否則可能誤封存 / 誤改到預購）
export function saleIdParam(request: Request): number | null {
    const raw = new URL(request.url).searchParams.get('sale')
    if (raw === null || raw === '') return null
    const id = Number(raw)
    return Number.isInteger(id) && id > 0 ? id : -1
}
