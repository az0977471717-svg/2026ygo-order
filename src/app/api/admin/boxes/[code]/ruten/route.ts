import { leftoverRutenMissing } from '@/lib/box/box-sales'
import { getCurrentShopId, saleIdParam, shopSaleWhere } from '@/lib/core/shop'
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
import { MAX_STOCK_QTY } from '@/lib/sale/sale-input'
import { BoxConflict, lockBox } from '@/lib/core/box-lock'
import { parseExpected, staleItems } from '@/lib/core/stale-values'
import { StaleValueConflict, skuLabels, staleConflict } from '@/lib/core/stale-conflict'
import { planStockQty, type StockQtyInput } from '@/lib/ruten/stock-qty'
import type { Prisma } from '@/generated/prisma/client'
import { readsHistory, writeSkuRutenPrice } from '@/lib/ruten/sku-ruten'

// 導出露天批量上架（管理員與助手都可以；群內剩卡停售開關另外只有管理員能用）
// 網址帶 ?sale= 時是指定的那一次販售（上架露天），沒帶是這盒的單卡預購；可以導出的有：
// - 單卡預購公布配卡後的剩卡：數量 = 剩餘張數（開出張數 − 已配到與排隊中的張數）；群內剩卡加購可以同時開著
// - 上架露天（kind = STOCK）：群友看不到、沒有訂單，數量 = 手上張數（開出張數欄位），列出所有品項、張數可以在這頁改
// - 單卡預購還在準備中、沒公開（舊的「不開團只上露天」做法）：數量 = 開出張數
//   （都是同一個剩卡公式，沒有訂購時結果就是開出張數）
// 開團中但還沒公布配卡的卡盒不能導出：群友還能加購或取消，張數會變，上架後可能重複賣出
// 露天價 = 個別指定的露天價，否則依匯出設定的公式從群友價計算（lib/ruten/ruten.ts）
// 防止重複刊登：導出時記下每個品項的導出時間與張數；前台預設不勾已導出的品項，
// 已上架的要調數量或價格請到露天後台改。下載後沒有真的上傳到露天，可清除導出標記
// - GET：剩卡清單（含群友價、個別指定的露天價、露天照片、導出紀錄），前台即時用公式算預覽
//   已導出、但現在剩卡為 0 的品項也列出（數量 0），提醒到露天調整數量
// - POST：依設定產生 ruten_auction_new.csv 下載（預設 Big5，同 Excel 另存的編碼）
//   body: { ...上架設定, skuIds: [要導出的品項], photoSkuIds: [ZIP 裡有照片的品項] }
//   圖片 ZIP 由瀏覽器從 R2 抓圖打包；「圖片1」只替 photoSkuIds 填檔名，CSV 才不會寫到 ZIP 裡沒有的圖檔
//   沒有實卡照的品項，導出時可選「用參考卡圖補上」（卡片管理的卡圖），瀏覽器把參考卡圖打包進 ZIP、列在 photoSkuIds
// - PUT：儲存個別指定的露天價  body: { items: [{ skuId, rutenPrice: number | null, expected? }] }（expected：載入時看到的露天價，被別人改過整批不存、回 409）
// - PATCH：清除導出標記  body: { clearExported: [skuId] }
//   或記下已在露天把數量改成目前剩卡張數  body: { qtyAdjusted: [skuId] }
//   或改上架露天的手上張數  body: { setQty: [{ skuId, qty }], soldOnRuten?: boolean }（只有上架露天可以）
//   soldOnRuten = 減少的是露天賣掉的：露天那邊已經自動扣了，導出紀錄的張數一起扣，不會再提醒到露天調整

async function findBox(code: string, saleId: number | null) {
    // id = 販售 id、boxId = 卡盒 id
    const sale = await prisma.sale.findFirst({
        where: await shopSaleWhere(code, saleId),
        select: {
            id: true,
            boxId: true,
            kind: true,
            status: true,
            allocatedAt: true,
            pricesLockedAt: true,
            leftoverClosedAt: true,
            createdAt: true,
            box: { select: { code: true, name: true, mode: true, category: true } },
        },
    })
    const box = sale && { ...sale, code: sale.box.code, name: sale.box.name, mode: sale.box.mode, category: sale.box.category }
    if (!box) return { error: NextResponse.json({ success: false, error: saleId ? '找不到這次露天上架' : '這盒沒有單卡預購' }, { status: 404 }) }
    const stock = box.kind === 'STOCK'
    const direct = stock || box.status === 'DRAFT'
    // 剩卡轉露天照流程走（跟畫面同一條規則，lib/box/box-sales leftoverRutenMissing）：公布配卡、定版價格都做完才能讀取 / 導出
    // 直接打網址或呼叫 API 也擋；露天上架（手上現貨）不受影響
    if (!stock) {
        const missing = leftoverRutenMissing({ allocatedAt: box.allocatedAt?.toISOString() ?? null, pricesLockedAt: box.pricesLockedAt?.toISOString() ?? null })
        if (missing.length > 0) {
            const steps = missing.map((m) => (m === 'allocate' ? '公布配卡' : '定版價格')).join('、')
            return {
                error: NextResponse.json(
                    {
                        success: false,
                        error: `庫存轉露天要等「${steps}」做完（庫存 = 配完群友、價格定好後剩下的卡）。手上有現貨要先上露天，請在後台首頁「賣這盒 → 上架露天」`,
                    },
                    { status: 409 }
                ),
            }
        }
    }
    return { box: { ...box, direct, stock } }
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

// db：導出時傳交易（鎖住販售後讀，與調張數、買剩卡依序執行）
async function loadItems(box: { id: number; name: string; stock: boolean; kind: string; status: string }, db: Prisma.TransactionClient = prisma): Promise<RutenItem[]> {
    // 露天價：已結束的露天上架看當時的副本（sale_items），其他看品項上的那份（card_skus）；實卡照都看品項上的
    const history = readsHistory(box)
    const leftovers = await getLeftovers(db, box.id)
    const saleItems = await db.saleItem.findMany({
        // 有剩卡的品項，加上導出過的品項（剩卡變 0 時也要提醒到露天調整）；上架露天列出全部品項（張數可以在這頁從 0 改上去）
        where: box.stock ? { saleId: box.id } : { saleId: box.id, OR: [{ skuId: { in: [...leftovers.keys()] } }, { rutenExportedAt: { not: null } }] },
        select: {
            referencePrice: true,
            rutenPrice: true,
            rutenExportedAt: true,
            rutenExportedQty: true,
            sku: { select: { id: true, rarity: true, rutenPrice: true, rutenImageUrl: true, card: { select: { cardNumber: true, name: true, nameZh: true, imageUrl: true } } } },
        },
    })
    return saleItems
        .map(({ sku, ...item }) => ({
            ...item,
            rutenPrice: history ? item.rutenPrice : sku.rutenPrice,
            rutenImageUrl: sku.rutenImageUrl,
            id: sku.id,
            rarity: sku.rarity,
            card: sku.card,
        }))
        .map((s) => ({
            skuId: s.id,
            cardNumber: s.card.cardNumber,
            name: cardName(s.card),
            nameJp: s.card.name,
            rarity: s.rarity,
            boxName: box.name,
            groupPrice: s.referencePrice,
            rutenPrice: s.rutenPrice,
            qty: leftovers.get(s.id) ?? 0,
            rutenImageUrl: s.rutenImageUrl,
            refImageUrl: refImageOf(s.card.imageUrl),
            exportedAt: s.rutenExportedAt?.toISOString() ?? null,
            exportedQty: s.rutenExportedQty,
        }))
        .sort((a, b) => a.cardNumber.localeCompare(b.cardNumber) || a.skuId - b.skuId)
}

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const found = await findBox((await params).code, saleIdParam(request))
        if ('error' in found) return found.error

        const items = await loadItems(found.box)
        return NextResponse.json({
            success: true,
            // direct：不開團、只上露天（準備中），數量 = 開出張數
            box: {
                code: found.box.code,
                name: found.box.name,
                mode: found.box.mode,
                category: found.box.category,
                direct: found.box.direct,
                // 上架露天：張數在這頁改；ended = 已結束（只能看，不能再導出或改）
                saleId: found.box.id,
                stock: found.box.stock,
                ended: found.box.status === 'ARCHIVED',
                createdAt: found.box.createdAt,
                // 群內剩卡加購關閉的時間（開團的卡盒才有意義）
                leftoverClosedAt: found.box.leftoverClosedAt,
            },
            // 會匯出的品項中，開出張數還是一鍵預填、沒確認的品項數：張數可能比手上的卡多，導出前提醒，避免露天超賣
            // （帶入需求張數的品項剩卡為 0、不會匯出，不算）
            prefilledCount: await prisma.saleItem.count({
                where: { saleId: found.box.id, skuId: { in: items.filter((i) => i.qty > 0).map((i) => i.skuId) }, pulledQtyPrefilled: true },
            }),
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

        const body = await request.json().catch(() => ({}))
        const skuIds = parseSkuIds(body?.skuIds)
        if (!skuIds) return NextResponse.json({ success: false, error: '請勾選要導出的品項' }, { status: 400 })

        const found = await findBox((await params).code, saleIdParam(request))
        if ('error' in found) return found.error
        const { box } = found
        if (box.status === 'ARCHIVED') {
            return NextResponse.json({ success: false, error: '這次販售已經結束，不能再導出' }, { status: 409 })
        }

        // 只接受已知欄位，其餘依類型給預設值（周邊預設 000500140020 紙牌週邊、遊戲王預設 000500140001）
        const base = isItemMode(box) ? DEFAULT_ITEM_RUTEN_SETTINGS : DEFAULT_RUTEN_SETTINGS
        const settings: RutenSettings = { ...base, rutenCategory: defaultRutenCategory(box) }
        for (const key of Object.keys(DEFAULT_RUTEN_SETTINGS) as (keyof RutenSettings)[]) {
            if (typeof body?.[key] === 'string') (settings as Record<string, string>)[key] = body[key].trim()
        }
        const invalid = validateRutenSettings(settings)
        if (invalid) return NextResponse.json({ success: false, error: invalid }, { status: 400 })

        // 只導出勾選、還有剩卡的品項；群友價與露天價都沒有的無法上架（露天的商品價格必填）
        const picked = new Set(skuIds)
        // 頁面資料可能比資料庫舊（例如導出前在別的裝置補拍照片）：只有 ZIP 裡真的有的照片才填進「圖片1」
        // ZIP 裡有、但沒有實卡照的品項，是導出時選了用參考卡圖補上的
        // CSV 只看 rutenImageUrl 有沒有值來決定「圖片1」要不要填檔名（檔名依品項 id），ZIP 裡有就一定要填
        const inZip = new Set(parseSkuIds(body?.photoSkuIds) ?? [])
        // 鎖住這次販售後再讀剩卡、寫導出張數：與調手上張數、買剩卡、另一台同時導出依序執行，導出張數不會互相蓋掉
        const items = await prisma.$transaction(async (tx) => {
            const current = await lockBox(tx, box.id)
            if (!current) throw new BoxConflict('找不到這次販售')
            if (current.status === 'ARCHIVED') throw new BoxConflict('這次販售已經結束，不能再導出')
            const loaded = (await loadItems(box, tx)).filter((i) => picked.has(i.skuId) && i.qty > 0 && finalRutenPrice(i, settings) !== null)
            const refImages = loaded.filter((i) => inZip.has(i.skuId) && !i.rutenImageUrl).length
            const items = loaded.map((i) =>
                inZip.has(i.skuId) ? { ...i, rutenImageUrl: i.rutenImageUrl ?? i.refImageUrl ?? 'zip' } : { ...i, rutenImageUrl: null }
            )
            if (items.length === 0) throw new BoxConflict('勾選的品項都沒有庫存或還沒有價格，沒有可以上架的品項')

            // 下載當下就記為已導出（下次預設不勾，避免重複刊登）；沒有真的上傳到露天可在前台清除標記
            const exportedAt = new Date()
            const byQty = groupIdsBy(items, (i) => i.qty, (i) => i.skuId)
            for (const [qty, ids] of byQty) {
                await tx.saleItem.updateMany({ where: { saleId: box.id, skuId: { in: ids } }, data: { rutenExportedAt: exportedAt, rutenExportedQty: qty } })
            }
            await tx.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: box.boxId,
                    saleId: box.id,
                    actorUserId: auth.user.id,
                    actionType: 'RUTEN_EXPORT',
                    afterVal: {
                        rows: items.length,
                        qty: items.reduce((sum, i) => sum + i.qty, 0),
                        prices: Object.fromEntries(items.map((i) => [i.skuId, finalRutenPrice(i, settings)])),
                        quantities: Object.fromEntries(items.map((i) => [i.skuId, i.qty])),
                        images: items.filter((i) => i.rutenImageUrl).length,
                        refImages,
                        settings,
                    },
                },
            })
            return items
        })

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

        const found = await findBox((await params).code, saleIdParam(request))
        if ('error' in found) return found.error
        const { box } = found
        if (box.status === 'ARCHIVED') {
            return NextResponse.json({ success: false, error: '這次販售已經結束，無法修改露天價' }, { status: 409 })
        }

        const skuIds = [...new Set(items.map((i) => i.skuId))]
        // 同一個品項出現兩次（兩個露天價）會不知道以哪個為準：直接擋下
        if (skuIds.length !== items.length) return NextResponse.json({ success: false, error: '同一個品項重複出現，請重新整理後再試' }, { status: 400 })
        const shopId = await getCurrentShopId()
        // 同價格的合併成一次 updateMany
        const byPrice = groupIdsBy(items, (i) => i.rutenPrice, (i) => i.skuId)
        await prisma.$transaction(async (tx) => {
            // 鎖住這次販售，比對與寫入之間不會有人插進來改
            await lockBox(tx, box.id)
            const current = (await tx.saleItem.findMany({ where: { saleId: box.id, skuId: { in: skuIds } }, select: { skuId: true, sku: { select: { rutenPrice: true } } } })).map((c) => ({ skuId: c.skuId, rutenPrice: c.sku.rutenPrice }))
            if (current.length !== skuIds.length) throw new BoxConflict('包含不屬於此卡盒的品項', 400)
            const currentPrice = new Map(current.map((c) => [c.skuId, c.rutenPrice]))
            const stale = staleItems(items, currentPrice)
            if (stale.length > 0) throw staleConflict(stale, currentPrice, await skuLabels(tx, stale.map((s) => s.skuId)), (v) => (v === null ? '未指定' : `$${v}`))
            for (const [rutenPrice, ids] of byPrice) {
                await writeSkuRutenPrice(tx, box.boxId, ids, rutenPrice)
            }
            await tx.auditLog.create({
                data: {
                    shopId,
                    boxId: box.boxId,
                    saleId: box.id,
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

export async function PATCH(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        if (body?.setQty !== undefined) return setStockQty(request, params, body.setQty, body.soldOnRuten === true, auth.user.id)
        // clearExported：清除導出標記；qtyAdjusted：已在露天把數量改成目前剩卡張數
        const clear = body?.clearExported !== undefined
        const skuIds = parseSkuIds(clear ? body.clearExported : body?.qtyAdjusted)
        if (!skuIds) return NextResponse.json({ success: false, error: '缺少品項' }, { status: 400 })

        const found = await findBox((await params).code, saleIdParam(request))
        if ('error' in found) return found.error
        const { box } = found
        const shopId = await getCurrentShopId()

        // 鎖住這次販售再讀剩卡與導出狀態、寫回（與導出、調庫存、買剩卡、退卡依序執行，不會用到舊的剩卡張數）
        await prisma.$transaction(async (tx) => {
            const current = await lockBox(tx, box.id)
            if (!current || current.status === 'ARCHIVED') throw new BoxConflict('這次販售已經結束，無法更新導出狀態', 409)
            const skus = (
                await tx.saleItem.findMany({
                    where: { saleId: box.id, skuId: { in: skuIds } },
                    select: { skuId: true, rutenExportedAt: true, rutenExportedQty: true },
                })
            ).map(({ skuId, ...i }) => ({ ...i, id: skuId }))
            if (skus.length !== skuIds.length) throw new BoxConflict('包含不屬於此卡盒的品項', 400)
            const before = { items: skus.map((s) => ({ skuId: s.id, exportedAt: s.rutenExportedAt, exportedQty: s.rutenExportedQty })) }

            if (clear) {
                await tx.saleItem.updateMany({ where: { saleId: box.id, skuId: { in: skuIds } }, data: { rutenExportedAt: null, rutenExportedQty: null } })
                await tx.auditLog.create({
                    data: { shopId, boxId: box.boxId, saleId: box.id, actorUserId: auth.user.id, actionType: 'RUTEN_EXPORT_CLEAR', beforeVal: before },
                })
                return
            }

            if (skus.some((s) => !s.rutenExportedAt)) throw new BoxConflict('包含沒有導出過的品項', 400)
            // 張數以伺服器算的目前剩卡為準（不用前台送的數字）
            const leftovers = await getLeftovers(tx, box.id)
            const items = skuIds.map((skuId) => ({ skuId, qty: leftovers.get(skuId) ?? 0 }))
            const byQty = groupIdsBy(items, (i) => i.qty, (i) => i.skuId)
            for (const [qty, ids] of byQty) {
                await tx.saleItem.updateMany({ where: { saleId: box.id, skuId: { in: ids } }, data: { rutenExportedQty: qty } })
            }
            await tx.auditLog.create({
                data: {
                    shopId,
                    boxId: box.boxId,
                    saleId: box.id,
                    actorUserId: auth.user.id,
                    actionType: 'RUTEN_QTY_ADJUSTED',
                    beforeVal: before,
                    afterVal: { items },
                },
            })
        })
        return NextResponse.json({ success: true })
    } catch (error) {
        if (error instanceof BoxConflict) return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

// 上架露天：改手上張數（露天賣掉了扣掉、補貨加上）；單卡預購的開出張數要到開盒配卡改（會影響配卡）
// body.setQty：[{ skuId, from, qty }]，from = 載入時的張數；伺服器把差額套在目前張數上（lib/ruten/stock-qty），
// 兩人同時調整不會互相蓋掉；沒帶 from（舊版頁面）時直接設成 qty
async function setStockQty(request: Request, params: Promise<{ code: string }>, raw: unknown, soldOnRuten: boolean, actorUserId: string) {
    if (!Array.isArray(raw) || raw.length === 0) return NextResponse.json({ success: false, error: '缺少品項' }, { status: 400 })
    const inputs: StockQtyInput[] = []
    for (const r of raw) {
        const skuId = Number(r?.skuId)
        const qty = Number(r?.qty)
        const from = r?.from === undefined || r?.from === null ? null : Number(r.from)
        if (!Number.isInteger(skuId) || !Number.isInteger(qty) || qty < 0 || qty > MAX_STOCK_QTY || (from !== null && (!Number.isInteger(from) || from < 0))) {
            return NextResponse.json({ success: false, error: `張數需為 0 ~ ${MAX_STOCK_QTY} 的整數` }, { status: 400 })
        }
        inputs.push({ skuId, from, to: qty })
    }
    const sale = await prisma.sale.findFirst({
        where: await shopSaleWhere((await params).code, saleIdParam(request)),
        select: { id: true, boxId: true, kind: true, status: true },
    })
    if (!sale) return NextResponse.json({ success: false, error: '找不到這次露天上架' }, { status: 404 })
    if (sale.kind !== 'STOCK') {
        return NextResponse.json({ success: false, error: '單卡預購的張數請到「開盒配卡」修改（會影響配卡）' }, { status: 400 })
    }
    if (sale.status === 'ARCHIVED') return NextResponse.json({ success: false, error: '這次露天上架已經結束' }, { status: 409 })
    const skuIds = [...new Set(inputs.map((i) => i.skuId))]
    if (skuIds.length !== inputs.length) return NextResponse.json({ success: false, error: '同一個品項重複了' }, { status: 400 })
    // 鎖住這次販售後再讀目前張數、寫回：與導出露天、另一台同時調張數依序執行，導出張數不會互相蓋掉
    let concurrentNote = ''
    try {
        await prisma.$transaction(async (tx) => {
            const current = await lockBox(tx, sale.id)
            if (!current) throw new BoxConflict('找不到這次露天上架')
            if (current.status === 'ARCHIVED') throw new BoxConflict('這次露天上架已經結束')
            const before = await tx.saleItem.findMany({
                where: { saleId: sale.id, skuId: { in: skuIds } },
                select: {
                    skuId: true,
                    pulledQty: true,
                    rutenExportedAt: true,
                    rutenExportedQty: true,
                    sku: { select: { rarity: true, card: { select: { cardNumber: true } } } },
                },
            })
            if (before.length !== skuIds.length) throw new BoxConflict('包含不屬於此卡盒的品項', 400)
            const label = (skuId: number) => {
                const b = before.find((x) => x.skuId === skuId)!
                return `${b.sku.card.cardNumber} ${b.sku.rarity}`
            }

            const plan = planStockQty(inputs, before.map((b) => ({ skuId: b.skuId, qty: b.pulledQty ?? 0 })), MAX_STOCK_QTY)
            if (!plan.ok) {
                throw new BoxConflict(`張數剛被其他人改過，照你的加減會變成負數或超過上限：${plan.skuIds.map(label).join('、')}，請重新整理後再調整`)
            }
            const items = plan.next.map(({ skuId, qty }) => ({ skuId, qty }))
            if (plan.concurrent.length > 0) {
                concurrentNote = `有其他人剛調過這幾項，已在對方的結果上加減：${plan.concurrent.map((c) => `${label(c.skuId)} 現在 ${c.qty} 張`).join('、')}`
            }

            const byQty = groupIdsBy(items, (i) => i.qty, (i) => i.skuId)
            // 露天賣掉的：導出紀錄的張數扣掉同樣的數量（露天那邊已經自動扣了）；賣掉幾張以這次的差額計算
            const exportedSync = soldOnRuten
                ? plan.next.flatMap((i) => {
                      const b = before.find((x) => x.skuId === i.skuId)!
                      const sold = -i.delta
                      return b.rutenExportedAt && b.rutenExportedQty !== null && sold > 0
                          ? [{ skuId: i.skuId, exportedQty: Math.max(0, b.rutenExportedQty - sold) }]
                          : []
                  })
                : []
            for (const [qty, ids] of byQty) {
                await tx.saleItem.updateMany({ where: { saleId: sale.id, skuId: { in: ids } }, data: { pulledQty: qty } })
            }
            for (const e of exportedSync) {
                await tx.saleItem.updateMany({ where: { saleId: sale.id, skuId: e.skuId }, data: { rutenExportedQty: e.exportedQty } })
            }
            await tx.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: sale.boxId,
                    saleId: sale.id,
                    actorUserId,
                    actionType: 'STOCK_QTY_UPDATE',
                    beforeVal: { items: before.map(({ skuId, pulledQty }) => ({ skuId, qty: pulledQty })) },
                    afterVal: { items, soldOnRuten },
                },
            })
        })
    } catch (error) {
        if (error instanceof BoxConflict) return NextResponse.json({ success: false, error: error.message }, { status: error.status })
        throw error
    }
    return NextResponse.json({ success: true, ...(concurrentNote ? { message: concurrentNote } : {}) })
}
