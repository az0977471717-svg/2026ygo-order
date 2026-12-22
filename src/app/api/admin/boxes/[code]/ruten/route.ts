import { getCurrentShopId, saleIdParam, shopBoxWhere, shopSaleWhere } from '@/lib/core/shop'
import { NextResponse } from 'next/server'
import iconv from 'iconv-lite'
import { prisma } from '@/lib/core/prisma'
import { cardName } from '@/lib/box/display-name'
import { requireStaff } from '@/lib/core/current-user'
import { getLeftovers } from '@/lib/order/leftover'
import { groupIdsBy } from '@/lib/core/group-ids'
import { DEFAULT_ITEM_RUTEN_SETTINGS, DEFAULT_RUTEN_SETTINGS, MAX_RUTEN_PRICE, buildRutenCsv, finalRutenPrice, validateRutenSettings, type RutenItem, type RutenSettings } from '@/lib/ruten/ruten'
import { defaultRutenCategory, isItemMode } from '@/lib/box/category'
import { serverErrorMessage } from '@/lib/core/api-error'
import { keyFromPublicUrl } from '@/lib/ruten/r2'
import { BoxConflict, lockBoxCatalog } from '@/lib/core/box-lock'
import { parseExpected, staleItems } from '@/lib/core/stale-values'
import { StaleValueConflict, skuLabels, staleConflict } from '@/lib/core/stale-conflict'
import type { Prisma } from '@/generated/prisma/client'
import { writeSkuRutenPrice } from '@/lib/ruten/sku-ruten'
import { inventoryView, loadInventory, type InventoryItem } from '@/lib/inventory/inventory'
import { allotLimit, planInventoryOp, type InventoryOp } from '@/lib/inventory/inventory-math'
import { BATCH_KINDS, BATCH_LABELS, batchAuditAfter, parseBatchItems, planBatch, type BatchCurrent, type BatchKind } from '@/lib/inventory/inventory-batch'
import { parseAppendRequestId } from '@/lib/box/append-request'
import { revalidateLobbyLeftovers } from '@/lib/order/lobby-leftovers'

// 露天／庫存（管理員與助手都可以；群內現貨加購開關另外只有管理員能用）
// 一盒一份庫存（lib/inventory）：還能賣 = 預購剩卡 + 手上現貨 − 在露天 − 露天已賣；露天價、實卡照、導出標記都在品項上（card_skus）
// 網址帶 ?sale= 而且是已結束的露天上架：唯讀歷史，看當時 sale_items 上的張數、價格與導出紀錄；其他情況都是這盒現在的庫存
// - GET：品項清單（群友價、露天價、照片、導出標記與庫存張數），前台即時用公式算露天價預覽
// - POST：導出 ruten_auction_new.csv（預設 Big5，同 Excel 另存的編碼），導出就是撥出：張數加到「在露天」、記下導出時間
//   body: { ...上架設定, items: [{ skuId, qty }], photoSkuIds: [ZIP 裡有照片的品項] }
//   只導出沒建過賣場的品項（CSV 是新增刊登，重導會重複刊登）；已建過的請用 PATCH 追加撥出、到露天後台改數量
//   圖片 ZIP 由瀏覽器從 R2 抓圖打包；「圖片1」只替 photoSkuIds 填檔名，CSV 才不會寫到 ZIP 裡沒有的圖檔
//   沒有實卡照的品項，導出時可選「用參考卡圖補上」（卡片管理的卡圖），瀏覽器把參考卡圖打包進 ZIP、列在 photoSkuIds
// - PUT：儲存個別指定的露天價  body: { items: [{ skuId, rutenPrice: number | null, expected? }] }（expected：載入時看到的露天價，被別人改過整批不存、回 409）
// - PATCH：庫存操作  body: { op: allot | return | sold | unsell | restock | deduct, skuId, qty }（規則見 lib/inventory/inventory-math）
//   批次：body: { op: return | restock, items: [{ skuId, qty }], requestId? }（規則見 lib/inventory/inventory-batch；補貨要帶 requestId）
// 動到庫存的交易都先鎖卡盒與它所有的販售（lockBoxCatalog），與群友買現貨、配卡、退卡依序執行，不會超賣

type LiveBox = { id: number; code: string; name: string; mode: string; category: string }

async function findLiveBox(code: string) {
    const box = await prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true, code: true, name: true, mode: true, category: true } })
    if (!box) return { error: NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 }) }
    return { box }
}

// ?sale= 指到已結束的露天上架：回傳那一次販售（唯讀歷史）；其他情況回傳 null（看現在的庫存）
async function findHistory(code: string, saleId: number | null) {
    if (saleId === null) return null
    const sale = await prisma.sale.findFirst({
        where: await shopSaleWhere(code, saleId),
        select: { id: true, kind: true, status: true, createdAt: true, box: { select: { code: true, name: true, mode: true, category: true } } },
    })
    return sale && sale.kind === 'STOCK' && sale.status === 'ARCHIVED' ? sale : null
}

const readOnly = () => NextResponse.json({ success: false, error: '這次露天上架已經結束，只能查看' }, { status: 409 })

// ?sale= 只給已結束的舊露天上架（唯讀）；帶了卻不是（格式不對、別的販售）一律 404，不會退回成現在的庫存
async function routeSale(request: Request, code: string) {
    if (!new URL(request.url).searchParams.has('sale')) return { live: true as const }
    const history = await findHistory(code, saleIdParam(request))
    return history ? { history } : { error: NextResponse.json({ success: false, error: '找不到這次露天上架' }, { status: 404 }) }
}
// 改資料的請求：帶 ?sale= 的不是 404 就是唯讀
async function blockSale(request: Request, code: string) {
    const r = await routeSale(request, code)
    return 'live' in r ? null : 'error' in r ? r.error : readOnly()
}

// 品項 id 陣列；格式不對或空陣列回傳 null
function parseSkuIds(value: unknown): number[] | null {
    if (!Array.isArray(value) || value.length === 0) return null
    const ids = value.map(Number)
    return ids.every(Number.isInteger) ? [...new Set(ids)] : null
}

// 參考卡圖只用存在自家 R2 的（瀏覽器打包 ZIP 要能抓得到；JSON 匯入的外部網址不用），R2 沒設定時當作沒有
function refImageOf(url: string | null) {
    if (!url) return null
    try {
        return keyFromPublicUrl(url) ? url : null
    } catch {
        return null
    }
}

const cardSelect = { cardNumber: true, name: true, nameZh: true, imageUrl: true } as const
type CardInfo = { cardNumber: string; name: string; nameZh: string | null; imageUrl: string | null }

const sortItems = <T extends { cardNumber: string; skuId: number }>(items: T[]) =>
    items.sort((a, b) => a.cardNumber.localeCompare(b.cardNumber) || a.skuId - b.skuId)

// 現在的庫存：整盒每個品項；qty = 這次最多能撥給露天的張數（導出對話框的預設）
// db：導出時傳交易（鎖住卡盒後讀）
async function loadLiveItems(box: LiveBox, db: Prisma.TransactionClient | typeof prisma = prisma, skuIds?: number[]) {
    const { preorder, items: inventory } = await loadInventory(db, box.id, skuIds)
    const skus = await db.cardSku.findMany({
        where: { card: { boxId: box.id }, ...(skuIds ? { id: { in: skuIds } } : {}) },
        select: {
            id: true,
            rarity: true,
            rutenPrice: true,
            rutenImageUrl: true,
            shopPrice: true,
            card: { select: cardSelect },
            saleItems: preorder ? { where: { saleId: preorder.id }, select: { referencePrice: true, pulledQtyPrefilled: true } } : false,
        },
    })
    const items = skus.map((s) => {
        const inv = inventory.get(s.id) as InventoryItem
        const pre = s.saleItems?.[0]
        return {
            ...toRutenItem(box.name, s.id, s.rarity, s.card, { groupPrice: pre?.referencePrice ?? null, rutenPrice: s.rutenPrice, rutenImageUrl: s.rutenImageUrl }),
            shopPrice: s.shopPrice,
            qty: inv.pending ? 0 : allotLimit(inv, inv.leftoverUsable),
            exportedAt: inv.exportedAt?.toISOString() ?? null,
            exportedQty: null,
            prefilled: !!pre?.pulledQtyPrefilled,
            stock: inventoryView(inv),
        }
    })
    return { preorder, items: sortItems(items) }
}

function toRutenItem(
    boxName: string,
    skuId: number,
    rarity: string,
    card: CardInfo,
    price: { groupPrice: number | null; rutenPrice: number | null; rutenImageUrl: string | null }
): Omit<RutenItem, 'qty' | 'exportedAt' | 'exportedQty'> {
    return {
        skuId,
        cardNumber: card.cardNumber,
        name: cardName(card),
        nameJp: card.name,
        rarity,
        boxName,
        ...price,
        refImageUrl: refImageOf(card.imageUrl),
    }
}

// 已結束的露天上架（唯讀歷史）：張數、露天價、導出紀錄都看當時的 sale_items；實卡照跟著卡走（品項上）
async function loadHistoryItems(sale: { id: number; box: { name: string } }): Promise<RutenItem[]> {
    const leftovers = await getLeftovers(prisma, sale.id)
    const saleItems = await prisma.saleItem.findMany({
        where: { saleId: sale.id },
        select: {
            referencePrice: true,
            rutenPrice: true,
            rutenExportedAt: true,
            rutenExportedQty: true,
            sku: { select: { id: true, rarity: true, rutenImageUrl: true, card: { select: cardSelect } } },
        },
    })
    return sortItems(
        saleItems.map((s) => ({
            ...toRutenItem(sale.box.name, s.sku.id, s.sku.rarity, s.sku.card, {
                groupPrice: s.referencePrice,
                rutenPrice: s.rutenPrice,
                rutenImageUrl: s.sku.rutenImageUrl,
            }),
            qty: leftovers.get(s.sku.id) ?? 0,
            exportedAt: s.rutenExportedAt?.toISOString() ?? null,
            exportedQty: s.rutenExportedQty,
        }))
    )
}

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const code = (await params).code

        const routed = await routeSale(request, code)
        if ('error' in routed) return routed.error
        const history = 'history' in routed ? routed.history : null
        if (history) {
            return NextResponse.json({
                success: true,
                box: { code: history.box.code, name: history.box.name, mode: history.box.mode, category: history.box.category, history: true, saleId: history.id, createdAt: history.createdAt },
                items: await loadHistoryItems(history),
            })
        }

        const found = await findLiveBox(code)
        if ('error' in found) return found.error
        const { preorder, items } = await loadLiveItems(found.box)
        return NextResponse.json({
            success: true,
            box: {
                code: found.box.code,
                name: found.box.name,
                mode: found.box.mode,
                category: found.box.category,
                history: false,
                // 這盒的單卡預購（沒有就是 null）：公布配卡、定版前預購剩卡還不能撥給露天
                preorder: preorder && {
                    status: preorder.status,
                    allocatedAt: preorder.allocatedAt,
                    pricesLockedAt: preorder.pricesLockedAt,
                    // 群內現貨加購關閉的時間
                    leftoverClosedAt: preorder.leftoverClosedAt,
                },
            },
            // 能撥的品項中，開出張數還是一鍵預填、沒確認的品項數：張數可能比手上的卡多，導出前提醒，避免露天超賣
            prefilledCount: items.filter((i) => i.qty > 0 && i.prefilled).length,
            items,
        })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const code = (await params).code
        const blocked = await blockSale(request, code)
        if (blocked) return blocked

        const body = await request.json().catch(() => ({}))
        // items: [{ skuId, qty }]；舊版頁面只送 skuIds（張數 = 能撥的全部）
        const wanted = new Map<number, number | null>()
        if (Array.isArray(body?.items) && body.items.length > 0) {
            for (const i of body.items) {
                const skuId = Number(i?.skuId)
                const qty = Number(i?.qty)
                if (!Number.isInteger(skuId) || !Number.isInteger(qty) || qty < 1) {
                    return NextResponse.json({ success: false, error: '撥出張數需為 1 以上的整數' }, { status: 400 })
                }
                wanted.set(skuId, qty)
            }
        } else {
            for (const skuId of parseSkuIds(body?.skuIds) ?? []) wanted.set(skuId, null)
        }
        if (wanted.size === 0) return NextResponse.json({ success: false, error: '請勾選要導出的品項' }, { status: 400 })

        const found = await findLiveBox(code)
        if ('error' in found) return found.error
        const { box } = found

        // 只接受已知欄位，其餘依類型給預設值（周邊預設 000500140020 紙牌週邊、遊戲王預設 000500140001）
        const base = isItemMode(box) ? DEFAULT_ITEM_RUTEN_SETTINGS : DEFAULT_RUTEN_SETTINGS
        const settings: RutenSettings = { ...base, rutenCategory: defaultRutenCategory(box) }
        for (const key of Object.keys(DEFAULT_RUTEN_SETTINGS) as (keyof RutenSettings)[]) {
            if (typeof body?.[key] === 'string') (settings as Record<string, string>)[key] = body[key].trim()
        }
        const invalid = validateRutenSettings(settings)
        if (invalid) return NextResponse.json({ success: false, error: invalid }, { status: 400 })

        // 頁面資料可能比資料庫舊（例如導出前在別的裝置補拍照片）：只有 ZIP 裡真的有的照片才填進「圖片1」
        // ZIP 裡有、但沒有實卡照的品項，是導出時選了用參考卡圖補上的
        const inZip = new Set(parseSkuIds(body?.photoSkuIds) ?? [])
        const skuIds = [...wanted.keys()]
        const items = await prisma.$transaction(async (tx) => {
            if (!(await lockBoxCatalog(tx, box.id))) throw new BoxConflict('找不到此卡盒')
            const { preorder, items: loaded } = await loadLiveItems(box, tx, skuIds)
            if (loaded.length !== skuIds.length) throw new BoxConflict('包含不屬於此卡盒的品項', 400)
            const rows: RutenItem[] = []
            const nextRuten: { skuId: number; ruten: number }[] = []
            for (const i of loaded) {
                if (i.exportedAt) throw new BoxConflict(`${i.cardNumber} ${i.rarity} 已經建過露天賣場，要加張數請用「追加撥出」，再到露天後台改數量`)
                // 群友價與露天價都沒有的無法上架（露天的商品價格必填）
                if (finalRutenPrice(i, settings) === null) throw new BoxConflict(`${i.cardNumber} ${i.rarity} 還沒有價格，無法上架`)
                const qty = wanted.get(i.skuId) ?? i.qty
                const s = i.stock
                const plan = planInventoryOp(
                    { leftover: s.leftover, onHand: s.onHand, ruten: s.ruten, sold: s.sold, shop: s.shop },
                    { kind: 'allot', qty },
                    { pending: s.pending, leftoverUsable: s.leftoverUsable }
                )
                if (!plan.ok) throw new BoxConflict(`${i.cardNumber} ${i.rarity}：${plan.error}`)
                nextRuten.push({ skuId: i.skuId, ruten: plan.next.ruten })
                rows.push({ ...i, qty, rutenImageUrl: inZip.has(i.skuId) ? (i.rutenImageUrl ?? i.refImageUrl ?? 'zip') : null })
            }
            const refImages = rows.filter((i) => inZip.has(i.skuId) && !loaded.find((l) => l.skuId === i.skuId)?.rutenImageUrl).length

            // 下載當下就記為已導出、張數算進在露天（下次預設不勾，避免重複刊登）；沒有真的上傳到露天，全部撥回就會清掉標記
            const exportedAt = new Date()
            for (const [ruten, ids] of groupIdsBy(nextRuten, (n) => n.ruten, (n) => n.skuId)) {
                await tx.cardSku.updateMany({ where: { id: { in: ids } }, data: { rutenQty: ruten, rutenExportedAt: exportedAt } })
            }
            await tx.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: box.id,
                    saleId: preorder?.id ?? null,
                    actorUserId: auth.user.id,
                    actionType: 'RUTEN_EXPORT',
                    afterVal: {
                        rows: rows.length,
                        qty: rows.reduce((sum, i) => sum + i.qty, 0),
                        prices: Object.fromEntries(rows.map((i) => [i.skuId, finalRutenPrice(i, settings)])),
                        quantities: Object.fromEntries(rows.map((i) => [i.skuId, i.qty])),
                        images: rows.filter((i) => i.rutenImageUrl).length,
                        refImages,
                        settings,
                    },
                },
            })
            return rows
        })
        revalidateLobbyLeftovers()

        const csv = buildRutenCsv(items, settings, { boxCode: box.code, itemMode: isItemMode(box) })

        let bytes: Buffer
        let replaced = 0
        if (settings.encoding === 'big5') {
            bytes = iconv.encode(csv, 'big5')
            // Big5 無法表示的字（例如表情符號、部分日文）會變成「?」，計算有幾列受影響讓管理員知道
            const decoded = iconv.decode(bytes, 'big5').split('\r\n')
            const original = csv.split('\r\n')
            replaced = original.filter((line, i) => line !== decoded[i]).length
        } else {
            // UTF-8 加 BOM，Excel 開啟時才不會亂碼
            bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(csv, 'utf8')])
        }

        return new NextResponse(new Uint8Array(bytes), {
            headers: {
                'Content-Type': `text/csv; charset=${settings.encoding === 'big5' ? 'big5' : 'utf-8'}`,
                // 露天規定檔名必須是 ruten_auction_new.csv
                'Content-Disposition': 'attachment; filename="ruten_auction_new.csv"',
                'Cache-Control': 'no-store',
                'X-Ruten-Rows': String(items.length),
                'X-Ruten-Replaced': String(replaced),
            },
        })
    } catch (error) {
        if (error instanceof BoxConflict) return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function PUT(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const code = (await params).code
        const blocked = await blockSale(request, code)
        if (blocked) return blocked

        const body = await request.json().catch(() => ({}))
        if (!Array.isArray(body?.items) || body.items.length === 0) {
            return NextResponse.json({ success: false, error: '缺少 items' }, { status: 400 })
        }
        // expected：載入時看到的露天價；有人剛改過時整批不存、回 409 帶最新露天價（見 lib/core/stale-values）
        const items: { skuId: number; rutenPrice: number | null; expected?: number | null }[] = []
        for (const item of body.items) {
            const skuId = Number(item?.skuId)
            const rutenPrice = item?.rutenPrice === null ? null : Number(item?.rutenPrice)
            const expected = parseExpected(item?.expected)
            if (
                !Number.isInteger(skuId) ||
                expected === 'invalid' ||
                (rutenPrice !== null && (!Number.isInteger(rutenPrice) || rutenPrice < 0 || rutenPrice > MAX_RUTEN_PRICE))
            ) {
                return NextResponse.json(
                    { success: false, error: `露天價需為 0 ~ ${MAX_RUTEN_PRICE.toLocaleString()} 的整數` },
                    { status: 400 }
                )
            }
            items.push({ skuId, rutenPrice, ...(expected !== undefined ? { expected } : {}) })
        }

        const found = await findLiveBox(code)
        if ('error' in found) return found.error
        const { box } = found

        const skuIds = [...new Set(items.map((i) => i.skuId))]
        // 同一個品項出現兩次（兩個露天價）會不知道以哪個為準：直接擋下
        if (skuIds.length !== items.length) return NextResponse.json({ success: false, error: '同一個品項重複出現，請重新整理後再試' }, { status: 400 })
        const shopId = await getCurrentShopId()
        // 同價格的合併成一次 updateMany
        const byPrice = groupIdsBy(items, (i) => i.rutenPrice, (i) => i.skuId)
        await prisma.$transaction(async (tx) => {
            // 鎖住卡盒，比對與寫入之間不會有人插進來改
            if (!(await lockBoxCatalog(tx, box.id))) throw new BoxConflict('找不到此卡盒')
            const current = await tx.cardSku.findMany({ where: { id: { in: skuIds }, card: { boxId: box.id } }, select: { id: true, rutenPrice: true } })
            if (current.length !== skuIds.length) throw new BoxConflict('包含不屬於此卡盒的品項', 400)
            const currentPrice = new Map(current.map((c) => [c.id, c.rutenPrice]))
            const stale = staleItems(items, currentPrice)
            if (stale.length > 0) throw staleConflict(stale, currentPrice, await skuLabels(tx, stale.map((s) => s.skuId)), (v) => (v === null ? '未指定' : `$${v}`))
            for (const [rutenPrice, ids] of byPrice) {
                await writeSkuRutenPrice(tx, box.id, ids, rutenPrice)
            }
            await tx.auditLog.create({
                data: {
                    shopId,
                    boxId: box.id,
                    actorUserId: auth.user.id,
                    actionType: 'RUTEN_PRICE_UPDATE',
                    afterVal: { items: items.map(({ skuId, rutenPrice }) => ({ skuId, rutenPrice })) },
                },
            })
        })

        return NextResponse.json({ success: true })
    } catch (error) {
        if (error instanceof StaleValueConflict) {
            return NextResponse.json({ success: false, error: error.message, conflicts: error.conflicts }, { status: 409 })
        }
        if (error instanceof BoxConflict) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        }
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

const OPS: InventoryOp['kind'][] = ['allot', 'return', 'sold', 'unsell', 'restock', 'deduct']

export async function PATCH(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const code = (await params).code
        const blocked = await blockSale(request, code)
        if (blocked) return blocked

        const body = await request.json().catch(() => ({}))
        if (Array.isArray(body?.items)) return await patchBatch(auth.user.id, code, body)
        const kind = body?.op as InventoryOp['kind']
        const skuId = Number(body?.skuId)
        const qty = Number(body?.qty)
        if (!OPS.includes(kind) || !Number.isInteger(skuId)) return NextResponse.json({ success: false, error: '參數錯誤' }, { status: 400 })

        const found = await findLiveBox(code)
        if ('error' in found) return found.error
        const { box } = found

        const stock = await prisma.$transaction(async (tx) => {
            if (!(await lockBoxCatalog(tx, box.id))) throw new BoxConflict('找不到此卡盒')
            const { preorder, items } = await loadInventory(tx, box.id, [skuId])
            const item = items.get(skuId)
            if (!item) throw new BoxConflict('找不到此品項', 400)
            const plan = planInventoryOp(item, { kind, qty }, { pending: item.pending, leftoverUsable: item.leftoverUsable })
            if (!plan.ok) throw new BoxConflict(plan.error)
            // 導出標記：在露天變 0 清掉；更正已賣退回在露天時沒有標記就補上（賣場其實還在，不能再導出一次）
            const exportedAt = plan.clearExported ? null : plan.markExported && !item.exportedAt ? new Date() : item.exportedAt
            await tx.cardSku.update({
                where: { id: skuId },
                data: {
                    onHandQty: plan.next.onHand,
                    rutenQty: plan.next.ruten,
                    rutenSoldQty: plan.next.sold,
                    ...(exportedAt !== item.exportedAt ? { rutenExportedAt: exportedAt } : {}),
                },
            })
            await tx.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: box.id,
                    saleId: preorder?.id ?? null,
                    skuId,
                    actorUserId: auth.user.id,
                    actionType: 'INVENTORY_UPDATE',
                    beforeVal: { onHand: item.onHand, ruten: item.ruten, sold: item.sold, exportedAt: item.exportedAt },
                    afterVal: { op: kind, qty, ...plan.next, exportedAt },
                },
            })
            return inventoryView({ ...item, ...plan.next, exportedAt })
        })
        revalidateLobbyLeftovers()
        return NextResponse.json({ success: true, stock })
    } catch (error) {
        if (error instanceof BoxConflict) return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

// 批次撥回、批次補貨：同一交易先鎖卡盒，整批驗證通過才寫入，操作紀錄只記一筆
// 補貨帶送出編號：同一卡盒已有這個編號的批次紀錄就不再加（網路斷線重送不會加兩次）
async function patchBatch(actorUserId: string, code: string, body: { op?: unknown; items?: unknown; requestId?: unknown }) {
    const kind = body.op as BatchKind
    if (!BATCH_KINDS.includes(kind)) return NextResponse.json({ success: false, error: '批次只能撥回或補貨' }, { status: 400 })
    const parsed = parseBatchItems(kind, body.items)
    if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
    const requestId = kind === 'restock' ? parseAppendRequestId(body.requestId) : null
    if (kind === 'restock' && !requestId) {
        return NextResponse.json({ success: false, error: '缺少送出編號，請重新整理頁面後再補貨' }, { status: 400 })
    }

    const found = await findLiveBox(code)
    if ('error' in found) return found.error
    const { box } = found
    const itemMode = isItemMode(box)
    const skuIds = parsed.items.map((i) => i.skuId)

    const result = await prisma.$transaction(async (tx) => {
        if (!(await lockBoxCatalog(tx, box.id))) throw new BoxConflict('找不到此卡盒')
        // 鎖住卡盒後才查送出編號：同時重送也只會有一筆通過
        if (requestId) {
            const done = await tx.auditLog.findFirst({
                where: { boxId: box.id, actionType: 'INVENTORY_BATCH', afterVal: { path: ['requestId'], equals: requestId } },
                select: { afterVal: true },
            })
            if (done) return { duplicate: true as const, after: done.afterVal as { rows?: number; qty?: number } }
        }
        const [{ preorder, items }, skus] = await Promise.all([
            loadInventory(tx, box.id, skuIds),
            tx.cardSku.findMany({ where: { id: { in: skuIds } }, select: { id: true, rarity: true, card: { select: { cardNumber: true, name: true } } } }),
        ])
        const labels = new Map(skus.map((s) => [s.id, itemMode ? s.card.name : `${s.card.cardNumber} ${s.rarity}`]))
        const current = new Map<number, BatchCurrent>()
        for (const [id, i] of items) current.set(id, { ...i, label: labels.get(id) ?? String(id) })
        const plan = planBatch(kind, parsed.items, current)
        if (!plan.ok) throw new BoxConflict(plan.error)

        for (const c of plan.changes) {
            await tx.cardSku.update({
                where: { id: c.skuId },
                data: { onHandQty: c.next.onHand, rutenQty: c.next.ruten, rutenSoldQty: c.next.sold, rutenExportedAt: c.exportedAt },
            })
        }
        const after = batchAuditAfter(kind, plan.changes, requestId)
        await tx.auditLog.create({
            data: { shopId: await getCurrentShopId(), boxId: box.id, saleId: preorder?.id ?? null, actorUserId, actionType: 'INVENTORY_BATCH', afterVal: after },
        })
        return { duplicate: false as const, after }
    })
    if (!result.duplicate) revalidateLobbyLeftovers()
    const { rows = 0, qty = 0 } = result.after ?? {}
    const message = `${result.duplicate ? '這批已經儲存過：' : '已'}${BATCH_LABELS[kind]} ${rows} 項共 ${qty} 張`
    return NextResponse.json({ success: true, duplicate: result.duplicate, message })
}