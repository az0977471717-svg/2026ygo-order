// 搬資料（露天・庫存改共用池）：舊的「在露天」（card_skus.ruten_qty）搬到導出張數（ruten_listed_qty）。要先 db push 加好 ruten_listed_qty
//
//   node scripts/migrate-ruten-pool.mjs .env.friend --dry-run   演練：列出每盒會搬的品項與張數，最後退回，資料庫不變
//   node scripts/migrate-ruten-pool.mjs .env.friend --yes       正式寫入
//
// 共用池：露天掛著的張數不再從剩餘扣，原本在露天的卡回到目前剩餘（群內買得到），同時記成導出張數（露天賣場上掛的）
// - ruten_listed_qty = max(ruten_listed_qty, ruten_qty)，ruten_qty 清成 0（欄位保留不刪）；導出時間是空的就補上現在
// - 露天已賣、手上現貨不動
// 搬移不記操作紀錄（操作紀錄要有操作的人）
// 冪等：ruten_qty 已經是 0 的品項不動，重跑不會重複搬
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { PrismaPg } from '@prisma/adapter-pg'
import { createJiti } from 'jiti'
import { fileURLToPath } from 'node:url'

const [envFile, ...flags] = process.argv.slice(2)
const dryRun = flags.includes('--dry-run')
if (!envFile || (!dryRun && !flags.includes('--yes'))) {
    console.error('用法：node scripts/migrate-ruten-pool.mjs <env 檔> --dry-run | --yes')
    process.exit(1)
}
const url = parseEnv(readFileSync(envFile, 'utf8')).DATABASE_URL
if (!url) {
    console.error(`${envFile} 裡沒有 DATABASE_URL`)
    process.exit(1)
}

const root = fileURLToPath(new URL('..', import.meta.url))
const jiti = createJiti(import.meta.url, { alias: { '@': `${root}src`, 'server-only': `${root}scripts/lib/server-only-stub.mjs` } })
const { PrismaClient } = await jiti.import(`${root}src/generated/prisma/client.ts`)
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }), errorFormat: 'minimal' })
class DryRun extends Error {}

try {
    await prisma.$transaction(
        async (tx) => {
            const skus = await tx.cardSku.findMany({
                where: { rutenQty: { gt: 0 } },
                select: { id: true, rutenQty: true, rutenListedQty: true, rutenExportedAt: true, card: { select: { box: { select: { code: true, name: true } } } } },
            })
            const now = new Date()
            const byBox = new Map()
            for (const s of skus) {
                const listed = Math.max(s.rutenListedQty, s.rutenQty)
                await tx.cardSku.update({
                    where: { id: s.id },
                    data: { rutenListedQty: listed, rutenQty: 0, ...(s.rutenExportedAt ? {} : { rutenExportedAt: now }) },
                })
                const key = `${s.card.box.code} ${s.card.box.name}`
                const t = byBox.get(key) ?? { items: 0, qty: 0, noDate: 0 }
                t.items += 1
                t.qty += s.rutenQty
                if (!s.rutenExportedAt) t.noDate += 1
                byBox.set(key, t)
            }
            for (const [box, t] of byBox) {
                console.log(`${box}：${t.items} 項、在露天 ${t.qty} 張 → 導出張數、回到目前剩餘${t.noDate ? `（${t.noDate} 項補上導出時間）` : ''}`)
            }
            console.log(`共 ${byBox.size} 盒、${skus.length} 項、${skus.reduce((n, s) => n + s.rutenQty, 0)} 張`)
            if (dryRun) throw new DryRun()
        },
        { timeout: 120_000, maxWait: 20_000 },
    )
    console.log('已寫入')
} catch (error) {
    if (!(error instanceof DryRun)) throw error
    console.log('演練結束，已退回（資料庫沒有變動）')
} finally {
    await prisma.$disconnect()
}
