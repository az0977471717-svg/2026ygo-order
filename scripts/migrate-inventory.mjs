// 搬資料（第 1 步 1b）：一個品項一份庫存。要先 db push 加好 card_skus.on_hand_qty / ruten_qty / ruten_sold_qty / ruten_exported_at，
// 也要先跑過 migrate-sku-ruten（露天價、實卡照）
//
//   node scripts/migrate-inventory.mjs .env.friend --dry-run   演練：列出每個品項會變成什麼，最後退回，資料庫不變
//   node scripts/migrate-inventory.mjs .env.friend --yes       正式寫入
//
// 每個卡盒：
// - 進行中的露天上架（kind = STOCK、沒結束）：手上張數（pulled_qty）→ 手上現貨；導出過的，在露天 = min(導出張數, 現在手上張數)
// - 單卡預購（結束了也算）導出過的剩卡：在露天 = min(導出張數, 現在的預購剩卡)；預購剩卡用網站同一套算法（lib/order/leftover getLeftovers）
// - 兩邊都導出過的品項，各自夾值後相加，演練時另外列出來
// - 在露天大於 0 才留導出標記（取兩邊較晚的導出時間）；賣光的不留，之後補貨可以再導出
// - 進行中的露天上架改成結束（只能看歷史），sale_items 舊欄位不動
// 冪等：品項上已經有手上現貨、在露天、露天已賣或導出標記的（跑過、或新程式已寫入）整個跳過不蓋；進行中的露天上架結束後重跑就不會再搬
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { createJiti } from 'jiti'

const [envFile, ...flags] = process.argv.slice(2)
const dryRun = flags.includes('--dry-run')
if (!envFile || (!dryRun && !flags.includes('--yes'))) {
    console.error('用法：node scripts/migrate-inventory.mjs <env 檔> --dry-run | --yes')
    process.exit(1)
}
const url = parseEnv(readFileSync(envFile, 'utf8')).DATABASE_URL
if (!url) {
    console.error(`${envFile} 裡沒有 DATABASE_URL`)
    process.exit(1)
}

// 載入 src 的 TypeScript（剩卡算法、Prisma client），路徑別名與 server-only 換成腳本用的
const root = fileURLToPath(new URL('..', import.meta.url))
const jiti = createJiti(import.meta.url, { alias: { '@': `${root}src`, 'server-only': `${root}scripts/lib/server-only-stub.mjs` } })
const { PrismaClient } = await jiti.import(`${root}src/generated/prisma/client.ts`)
const { PrismaPg } = await import('@prisma/adapter-pg')
const { getLeftovers } = await jiti.import(`${root}src/lib/order/leftover.ts`)
const { planSkuMigration } = await jiti.import(`${root}src/lib/inventory/migrate-plan.ts`)

// errorFormat minimal：預設的錯誤排版會讀原始碼位置，在 jiti 下會壞掉、蓋掉真正的錯誤
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }), errorFormat: 'minimal' })
class DryRun extends Error {}

const totals = { boxes: 0, skus: 0, onHand: 0, ruten: 0, both: 0, skipped: 0, archived: 0 }
try {
    await prisma.$transaction(
        async (tx) => {
            const boxes = await tx.box.findMany({
                where: { sales: { some: { OR: [{ kind: 'STOCK', status: { not: 'ARCHIVED' } }, { kind: 'PREORDER', items: { some: { rutenExportedAt: { not: null } } } }] } } },
                select: { id: true, code: true, sales: { select: { id: true, kind: true, status: true } } },
                orderBy: { id: 'asc' },
            })
            for (const box of boxes) {
                // 跟網站的庫存操作一樣先鎖卡盒
                await tx.$queryRaw`SELECT id FROM boxes WHERE id = ${box.id} FOR UPDATE`
                const stocks = box.sales.filter((s) => s.kind === 'STOCK' && s.status !== 'ARCHIVED')
                const preorder = box.sales.find((s) => s.kind === 'PREORDER') ?? null
                // 每個品項兩邊的資料，交給 lib/inventory/migrate-plan 算（各自夾值後相加，見 migrate-plan.test.ts）
                const input = new Map() // skuId → { stock: [], preorder: [] }
                const get = (id) => input.get(id) ?? input.set(id, { stock: [], preorder: [] }).get(id)

                for (const sale of stocks) {
                    const items = await tx.saleItem.findMany({
                        where: { saleId: sale.id, OR: [{ pulledQty: { gt: 0 } }, { rutenExportedAt: { not: null } }] },
                        select: { skuId: true, pulledQty: true, rutenExportedAt: true, rutenExportedQty: true },
                    })
                    for (const i of items) get(i.skuId).stock.push({ hand: i.pulledQty ?? 0, exportedAt: i.rutenExportedAt, exportedQty: i.rutenExportedQty })
                }
                if (preorder) {
                    const exported = await tx.saleItem.findMany({
                        where: { saleId: preorder.id, rutenExportedAt: { not: null } },
                        select: { skuId: true, rutenExportedAt: true, rutenExportedQty: true },
                    })
                    if (exported.length > 0) {
                        const left = await getLeftovers(tx, preorder.id, exported.map((i) => i.skuId))
                        for (const i of exported) {
                            get(i.skuId).preorder.push({ left: left.get(i.skuId) ?? 0, exportedAt: i.rutenExportedAt, exportedQty: i.rutenExportedQty })
                        }
                    }
                }

                const current = await tx.cardSku.findMany({
                    where: { id: { in: [...input.keys()] } },
                    select: { id: true, rarity: true, onHandQty: true, rutenQty: true, rutenSoldQty: true, rutenExportedAt: true, card: { select: { cardNumber: true } } },
                })
                const lines = []
                for (const sku of current) {
                    const label = `${sku.card.cardNumber} ${sku.rarity}`
                    if (sku.onHandQty > 0 || sku.rutenQty > 0 || sku.rutenSoldQty > 0 || sku.rutenExportedAt) {
                        totals.skipped++
                        lines.push(`    略過 ${label}：品項上已經有庫存（跑過或新程式已寫入）`)
                        continue
                    }
                    const p = planSkuMigration(input.get(sku.id))
                    if (p.onHand === 0 && p.ruten === 0) continue
                    await tx.cardSku.update({
                        where: { id: sku.id },
                        data: { onHandQty: p.onHand, rutenQty: p.ruten, rutenExportedAt: p.exportedAt },
                    })
                    totals.skus++
                    totals.onHand += p.onHand
                    totals.ruten += p.ruten
                    if (p.both) totals.both++
                    lines.push(
                        `    ${label}：手上現貨 ${p.onHand}、在露天 ${p.ruten}` +
                            (p.both ? `（⚠️ 兩邊都導出過：露天上架 ${p.fromStock} ＋ 預購剩卡 ${p.fromPreorder}）` : p.fromPreorder > 0 ? '（預購剩卡）' : ''),
                    )
                }
                for (const sale of stocks) {
                    await tx.sale.update({ where: { id: sale.id }, data: { status: 'ARCHIVED', statusBeforeArchive: sale.status } })
                    totals.archived++
                }
                if (lines.length > 0 || stocks.length > 0) {
                    totals.boxes++
                    console.log(`${box.code}${stocks.length > 0 ? `（結束露天上架 ${stocks.map((s) => s.id).join('、')}）` : ''}`)
                    for (const l of lines) console.log(l)
                }
            }
            console.log(
                `共 ${totals.boxes} 盒：寫入 ${totals.skus} 個品項（手上現貨 ${totals.onHand} 張、在露天 ${totals.ruten} 張，兩邊都導出過 ${totals.both} 個）；` +
                    `結束露天上架 ${totals.archived} 次；略過 ${totals.skipped} 個已有庫存的品項`,
            )
            if (dryRun) throw new DryRun()
        },
        { timeout: 300_000, maxWait: 20_000 },
    )
    console.log('已寫入')
} catch (error) {
    if (!(error instanceof DryRun)) throw error
    console.log('演練結束，已退回（資料庫沒有變動）')
} finally {
    await prisma.$disconnect()
}
