import { getCurrentShopId, shopBoxWhere } from '@/lib/shop'
import { NextResponse } from 'next/server'
import iconv from 'iconv-lite'
import { prisma } from '@/lib/prisma'
import { cardName } from '@/lib/display-name'
import { requireAdmin } from '@/lib/current-user'
import { getLeftovers } from '@/lib/leftover'
import { groupIdsBy } from '@/lib/group-ids'
import {
    DEFAULT_RUTEN_SETTINGS,
    MAX_RUTEN_PRICE,
    buildRutenCsv,
    finalRutenPrice,
    validateRutenSettings,
    type RutenItem,
    type RutenSettings,
} from '@/lib/ruten'
import { serverErrorMessage } from '@/lib/api-error'

// 導出露天批量上架，兩種卡盒可以導出：
// - 開團後的剩卡（已公布配卡）：數量 = 剩餘張數（開出張數 − 已配到與排隊中的張數）
// - 不開團、只上露天（準備中，沒有公開給群友）：群友不能下單、也沒有人訂過，數量 = 開出張數
//   （同一個剩卡公式，沒有訂購時結果就是開出張數）
// 開團中但還沒公布配卡的卡盒不能導出：群友還能加購或取消，張數會變，上架後可能重複賣出
// 露天價 = 個別指定的露天價，否則依匯出設定的公式從群友價計算（lib/ruten.ts）
// - GET：剩卡清單（含群友價與個別指定的露天價），前台即時用公式算預覽
// - POST：依設定產生 ruten_auction_new.csv 下載（預設 Big5，同 Excel 另存的編碼）
// - PUT：儲存個別指定的露天價  body: { items: [{ skuId, rutenPrice: number | null }] }

async function findBox(code: string) {
    const box = await prisma.box.findUnique({
        where: await shopBoxWhere(code),
        select: { id: true, code: true, name: true, status: true, allocatedAt: true, leftoverClosedAt: true },
    })
    if (!box) return { error: NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 }) }
    const direct = box.status === 'DRAFT'
    if (!box.allocatedAt && !direct) {
        return {
            error: NextResponse.json(
                {
                    success: false,
                    error: '開團中的卡盒要公布配卡後才能導出剩卡（群友還能加購或取消，張數會變）。只上露天、不開團的卡盒請維持「準備中」，不要公開',
                },
                { status: 409 }
            ),
        }
    }
    return { box: { ...box, direct } }
}

async function loadItems(box: { id: number; name: string }): Promise<RutenItem[]> {
    const leftovers = await getLeftovers(prisma, box.id)
    const skus = await prisma.cardSku.findMany({
        where: { id: { in: [...leftovers.keys()] } },
        select: {
            id: true,
            rarity: true,
            referencePrice: true,
            rutenPrice: true,
            card: { select: { cardNumber: true, name: true, nameZh: true, imageUrl: true } },
        },
    })
    return skus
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
            imageUrl: s.card.imageUrl,
        }))
        .sort((a, b) => a.cardNumber.localeCompare(b.cardNumber) || a.skuId - b.skuId)
}

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const found = await findBox((await params).code)
        if ('error' in found) return found.error

        const items = await loadItems(found.box)
        return NextResponse.json({
            success: true,
            // direct：不開團、只上露天（準備中），數量 = 開出張數
            box: {
                code: found.box.code,
                name: found.box.name,
                direct: found.box.direct,
                // 群內剩卡加購關閉的時間（開團的卡盒才有意義）
                leftoverClosedAt: found.box.leftoverClosedAt,
            },
            // 會匯出的品項中，開出張數還是一鍵預填、沒確認的品項數：張數可能比手上的卡多，導出前提醒，避免露天超賣
            // （帶入需求張數的品項剩卡為 0、不會匯出，不算）
            prefilledCount: await prisma.cardSku.count({
                where: { id: { in: items.map((i) => i.skuId) }, pulledQtyPrefilled: true },
            }),
            items,
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        // 只接受已知欄位，其餘用預設值
        const settings: RutenSettings = { ...DEFAULT_RUTEN_SETTINGS }
        for (const key of Object.keys(DEFAULT_RUTEN_SETTINGS) as (keyof RutenSettings)[]) {
            if (typeof body?.[key] === 'string') (settings as Record<string, string>)[key] = body[key].trim()
        }
        const invalid = validateRutenSettings(settings)
        if (invalid) return NextResponse.json({ success: false, error: invalid }, { status: 400 })

        const found = await findBox((await params).code)
        if ('error' in found) return found.error
        const { box } = found

        // 群友價與露天價都沒有的剩卡無法上架（露天的商品價格必填）
        const items = (await loadItems(box)).filter((i) => finalRutenPrice(i, settings) !== null)
        if (items.length === 0) {
            return NextResponse.json({ success: false, error: '沒有可以上架的剩卡（都還沒有價格）' }, { status: 409 })
        }

        const csv = buildRutenCsv(items, settings)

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

        await prisma.auditLog.create({
            data: {
                shopId: await getCurrentShopId(),
                boxId: box.id,
                actorUserId: auth.user.id,
                actionType: 'RUTEN_EXPORT',
                afterVal: {
                    rows: items.length,
                    qty: items.reduce((sum, i) => sum + i.qty, 0),
                    prices: Object.fromEntries(items.map((i) => [i.skuId, finalRutenPrice(i, settings)])),
                    settings,
                },
            },
        })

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
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}

export async function PUT(request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireAdmin()
        if ('error' in auth) return auth.error

        const body = await request.json().catch(() => ({}))
        if (!Array.isArray(body?.items) || body.items.length === 0) {
            return NextResponse.json({ success: false, error: '缺少 items' }, { status: 400 })
        }
        const items: { skuId: number; rutenPrice: number | null }[] = []
        for (const item of body.items) {
            const skuId = Number(item?.skuId)
            const rutenPrice = item?.rutenPrice === null ? null : Number(item?.rutenPrice)
            if (
                !Number.isInteger(skuId) ||
                (rutenPrice !== null && (!Number.isInteger(rutenPrice) || rutenPrice < 0 || rutenPrice > MAX_RUTEN_PRICE))
            ) {
                return NextResponse.json(
                    { success: false, error: `露天價需為 0 ~ ${MAX_RUTEN_PRICE.toLocaleString()} 的整數` },
                    { status: 400 }
                )
            }
            items.push({ skuId, rutenPrice })
        }

        const box = await prisma.box.findUnique({ where: await shopBoxWhere((await params).code), select: { id: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })

        const skuIds = [...new Set(items.map((i) => i.skuId))]
        const valid = await prisma.cardSku.count({ where: { id: { in: skuIds }, card: { boxId: box.id } } })
        if (valid !== skuIds.length) {
            return NextResponse.json({ success: false, error: '包含不屬於此卡盒的品項' }, { status: 400 })
        }

        // 同價格的合併成一次 updateMany
        const byPrice = groupIdsBy(items, (i) => i.rutenPrice, (i) => i.skuId)
        await prisma.$transaction([
            ...[...byPrice].map(([rutenPrice, ids]) =>
                prisma.cardSku.updateMany({ where: { id: { in: ids } }, data: { rutenPrice } })
            ),
            prisma.auditLog.create({
                data: {
                    shopId: await getCurrentShopId(),
                    boxId: box.id,
                    actorUserId: auth.user.id,
                    actionType: 'RUTEN_PRICE_UPDATE',
                    afterVal: { items },
                },
            }),
        ])

        return NextResponse.json({ success: true })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
