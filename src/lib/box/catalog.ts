import 'server-only'

import { cacheLife, cacheTag, revalidateTag } from 'next/cache'
import { prisma } from '@/lib/core/prisma'
import { getBoxPhase, isNotYetOpen, msUntilNextPhaseChange } from '@/lib/box/box-status'
import { playerBoxTiming, type PlayerBoxTiming } from '@/lib/shop/shop-rules'
import { displayCardImage } from '@/lib/box/card-image'
import { LOBBY_LEFTOVERS_TAG } from '@/lib/order/lobby-leftovers'
import { isItemMode } from '@/lib/box/category'

// 公開、很少變動的資料：大廳的卡盒列表、卡盒頁的卡表
// - 用 'use cache' 快取，並預先渲染進頁面（存在平台的 ISR 快取，serverless 也能跨請求共用）
// - 只在管理員改動時清除：revalidateTag(tag, 'max') 是 stale-while-revalidate，
//   清除後下一個請求先拿舊資料、背景重建一次，不會讓大量請求同時打到資料庫（避免快取擊穿）
// - 會變動的即時資料（自己的訂購、剩卡張數、配卡狀態）不放這裡，由 API 即時查詢

export const BOXES_TAG = 'boxes'

// 快取時間：伺服器端長時間快取（30 天後背景更新、最長 1 年），靠管理員改動時清除；
// 瀏覽器端只沿用 30 秒（Next 允許的最小值），因為後台 API 清除快取清不到玩家瀏覽器裡的頁面，
// 預設 5 分鐘會讓剛公開或修改的卡盒在已開過大廳的瀏覽器裡晚好幾分鐘才出現
const CATALOG_CACHE_LIFE = { stale: 30, revalidate: 60 * 60 * 24 * 30, expire: 60 * 60 * 24 * 365 }

// 有尚未開放或預購中的卡盒時，快取在開放 / 截單時間到時背景更新（至少 60 秒），
// 讓預先渲染的頁面在開放後出現該卡盒、截單後換到加購區；
// 更新前的舊頁面由瀏覽器依現在時間判斷，一樣會顯示正確（見 notYetWhenCached、cachedAt）
function catalogCacheLife(boxes: LobbyBox[], now: Date) {
    const ms = msUntilNextPhaseChange(boxes, now)
    if (ms === null) return CATALOG_CACHE_LIFE
    return { ...CATALOG_CACHE_LIFE, revalidate: Math.max(60, Math.min(CATALOG_CACHE_LIFE.revalidate, Math.ceil(ms / 1000) + 1)) }
}
// 快取標籤目前只用卡盒代號：每套部署只有一家店；整合成多店平台時要改成含店家 id
export const boxTag = (code: string) => `box:${code}`

// 卡盒代號格式：不符合的直接當作不存在，不查資料庫也不寫快取（避免快取穿透）
const BOX_CODE_RE = /^[A-Za-z0-9_-]{1,32}$/
export const isValidBoxCode = (code: string) => BOX_CODE_RE.test(code)

// id：卡盒 id；狀態與時間來自這盒的單卡預購，另帶群內現貨的公布時間（lib/shop/shop-rules playerBoxTiming）
// 沒有預購、只有群內現貨的盒子 status 是 'SHOP'，openAt / closeAt 是群內現貨的公布時間
export type LobbyBox = {
    id: number
    code: string
    name: string
    itemMode: boolean // 周邊型錄：代號是系統給的（ITEM…），畫面不顯示代號
    coverImageUrl: string | null // 卡盒封面圖（大廳卡片右側縮圖，選填）
    status: string
    openAt: string
    closeAt: string
    allocatedAt: string | null
    leftoverClosedAt: string | null // 預購的群內停售時間（群內現貨開著時為 null）
    shopOpenAt: string | null // 群內現貨的公布時間（開放中或預約中）；沒開、已停止為 null
    // 快取當下還沒到開放時間：瀏覽器載入前（預先渲染的畫面）先當作尚未開放不顯示，
    // 載入後改依現在時間判斷，避免尚未開放的卡盒閃一下、也避免伺服器與瀏覽器渲染結果不同
    notYetWhenCached: boolean
    // 快取當下的時間：瀏覽器載入前（預先渲染的畫面）大廳依這個時間分區，載入後改依現在時間
    cachedAt: string
}

export type BoxCatalog = LobbyBox & {
    officialUrl: string | null // 官方商品頁（卡盒頁放連結給群友看官方已公開的卡圖）
    // name：日文官方卡名；nameZh：中文卡名（沒有時為 null，顯示日文名）
    cards: {
        id: number
        cardNumber: string
        name: string
        nameZh: string | null
        imageUrl: string | null // 顯示用的圖：卡圖，沒有時是這張卡的露天實卡照（displayCardImage）
        skus: { id: number; rarity: string }[]
    }[]
}

// 販售的狀態與時間（單卡預購與群內現貨；直接上露天（STOCK）不給群友下單，大廳與卡盒頁都不看）
const saleFields = {
    kind: true,
    status: true,
    openAt: true,
    closeAt: true,
    allocatedAt: true,
    pricesLockedAt: true,
    leftoverClosedAt: true,
} as const

type SaleRow = {
    kind: string
    status: string
    openAt: Date | null
    closeAt: Date | null
    allocatedAt: Date | null
    pricesLockedAt: Date | null
    leftoverClosedAt: Date | null
}

// 一盒的預購與群內現貨 → 群友看的時間；群友看不到回傳 null
const timingOf = (sales: SaleRow[]) =>
    playerBoxTiming(sales.find((s) => s.kind === 'PREORDER') ?? null, sales.find((s) => s.kind === 'SHOP') ?? null)

function toLobbyBox(box: { id: number; code: string; name: string; mode: string; coverImageUrl: string | null }, t: PlayerBoxTiming, now: Date): LobbyBox {
    return {
        id: box.id,
        code: box.code,
        name: box.name,
        itemMode: isItemMode(box),
        coverImageUrl: box.coverImageUrl,
        status: t.status,
        openAt: t.openAt.toISOString(),
        closeAt: t.closeAt.toISOString(),
        allocatedAt: t.allocatedAt?.toISOString() ?? null,
        leftoverClosedAt: t.leftoverClosedAt?.toISOString() ?? null,
        shopOpenAt: t.shopOpenAt?.toISOString() ?? null,
        notYetWhenCached: isNotYetOpen(t, now),
        cachedAt: now.toISOString(),
    }
}

// 大廳卡盒列表（依發售日新到舊）：預購中（OPEN）、配卡中（ALLOCATING、還沒公布配卡），與群內現貨開放中或預約中的卡盒
// 準備中、已封存、公布配卡後沒開群內現貨的不顯示，SETTLED（保留給未來整盒販售）啟用前也不顯示
// （公布配卡後群友看配卡、退卡、結帳都在「我的訂單」；群內現貨公布、停止時後台會清快取，卡盒自動出現、消失）
// shopId 用參數傳入：'use cache' 依參數區分快取，不同店家的卡盒不會混在一起
export async function getLobbyBoxes(shopId: string): Promise<LobbyBox[]> {
    'use cache'
    cacheTag(BOXES_TAG)

    const sales = await prisma.sale.findMany({
        where: {
            box: { shopId },
            OR: [
                { kind: 'PREORDER', status: { in: ['OPEN', 'ALLOCATING'] }, openAt: { not: null }, closeAt: { not: null } },
                { kind: 'SHOP', status: 'OPEN', leftoverClosedAt: null, openAt: { not: null } },
            ],
        },
        orderBy: [{ box: { releaseDate: 'desc' } }, { id: 'asc' }],
        select: { ...saleFields, box: { select: { id: true, code: true, name: true, mode: true, coverImageUrl: true } } },
    })
    // 快取裡的時間：與快取內容一起存，所有人看到同一份（Cache Components 允許在 'use cache' 內取時間）
    const now = new Date()
    const byBox = new Map<number, { box: { id: number; code: string; name: string; mode: string; coverImageUrl: string | null }; sales: SaleRow[] }>()
    for (const { box, ...sale } of sales) {
        const entry = byBox.get(box.id) ?? { box, sales: [] }
        entry.sales.push(sale)
        byBox.set(box.id, entry)
    }
    // 公布配卡後、群內現貨還沒開（階段是其他、也沒有預約）的不列；預約中的留著，時間到大廳自動出現
    const result = [...byBox.values()].flatMap(({ box, sales }) => {
        const t = timingOf(sales)
        if (!t) return []
        if (getBoxPhase(t, now) === 'OTHER' && !(t.shopOpenAt && t.shopOpenAt > now)) return []
        return [toLobbyBox(box, t, now)]
    })
    cacheLife(catalogCacheLife(result, now))
    return result
}

// 卡盒頁要的全部：單卡預購／群內現貨的卡表，和整盒預購的標頭（代號、名稱；盒數與價格走即時的 /api/box/[code]/box-preorder）
// 卡表：找不到、沒有販售或還在準備中（未公開）是 null；兩個都 null 頁面顯示 404。null 也會快取，建立同代號的卡盒、公開時一併清除
// 一次查詢、一個快取：頁面內分兩個快取函式時，預先渲染偶爾出現「暖快取後沒命中」，那段會變成執行時才算
export async function getBoxPage(shopId: string, code: string): Promise<{ catalog: BoxCatalog | null; boxHead: BoxPreorderHead | null }> {
    'use cache'
    cacheTag(boxTag(code))

    const box = await prisma.box.findUnique({
        where: { shopId_code: { shopId, code } },
        select: {
            id: true,
            code: true,
            name: true,
            mode: true,
            officialUrl: true,
            coverImageUrl: true,
            sales: { where: { kind: { in: ['PREORDER', 'SHOP'] } }, select: { id: true, ...saleFields } },
            _count: { select: { sales: { where: { kind: 'BOX_PREORDER', status: { notIn: ['DRAFT', 'ARCHIVED'] } } } } },
            cards: {
                orderBy: { cardNumber: 'asc' },
                select: {
                    id: true,
                    cardNumber: true,
                    name: true,
                    nameZh: true,
                    imageUrl: true,
                    skus: {
                        orderBy: { id: 'asc' },
                        select: { id: true, rarity: true, rutenImageUrl: true, saleItems: { select: { saleId: true } } },
                    },
                },
            },
        },
    })
    const boxHead = box && box._count.sales > 0 ? { code: box.code, name: box.name } : null
    const t = box && timingOf(box.sales)
    if (!box || !t) {
        cacheLife(CATALOG_CACHE_LIFE)
        return { catalog: null, boxHead }
    }
    const now = new Date()
    const lobbyBox = toLobbyBox(box, t, now)
    cacheLife(catalogCacheLife([lobbyBox], now))
    // 預購：只列這次販售有賣的品項（開團時沒勾的卡與稀有度不顯示）；整張卡都沒賣的不列
    // 群內現貨開著（含預約）：整盒的品項都列，買得到哪些、剩幾張由即時資料決定（/api/box/[code]）
    // 品項的實卡照（card_skus）只拿來決定顯示的圖，不放進回傳的卡表
    const preorderId = box.sales.find((s) => s.kind === 'PREORDER')?.id ?? null
    const catalogCards = box.cards.flatMap(({ imageUrl, skus, ...c }) => {
        const onSale = skus.flatMap((s) => {
            const listed = t.shopOpenAt !== null || s.saleItems.some((i) => i.saleId === preorderId)
            return listed ? [{ id: s.id, rarity: s.rarity, rutenImageUrl: s.rutenImageUrl }] : []
        })
        if (onSale.length === 0) return []
        return [
            {
                ...c,
                imageUrl: displayCardImage(imageUrl, onSale),
                skus: onSale.map(({ id, rarity }) => ({ id, rarity })),
            },
        ]
    })
    return { catalog: { ...lobbyBox, officialUrl: box.officialUrl, cards: catalogCards }, boxHead }
}

export type BoxPreorderHead = { code: string; name: string }

// 預先渲染的卡盒：預購進行中、群內現貨開放中的
export async function getActiveBoxCodes(shopId: string): Promise<string[]> {
    const sales = await prisma.sale.findMany({
        where: {
            box: { shopId },
            OR: [
                { kind: 'PREORDER', status: { in: ['OPEN', 'ALLOCATING'] } },
                { kind: 'SHOP', status: 'OPEN', leftoverClosedAt: null },
            ],
        },
        select: { box: { select: { code: true } } },
    })
    return [...new Set(sales.map((s) => s.box.code))]
}

// 管理員改動卡盒或卡表後呼叫；profile 'max' = stale-while-revalidate
// immediate：需要馬上看到結果的少數情況（例如公開卡盒、刪除卡盒），改為立即過期
export function revalidateBox(code: string, immediate = false) {
    const profile = immediate ? { expire: 0 } : 'max'
    revalidateTag(boxTag(code), profile)
    revalidateTag(BOXES_TAG, profile)
    // 公布配卡、關閉剩卡加購、封存、追加開盒等也會改大廳的剩卡數
    revalidateTag(LOBBY_LEFTOVERS_TAG, { expire: 0 })
}
