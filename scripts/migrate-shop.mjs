// 搬資料（第 2 步 群內現貨）：預購的「現貨加購」併進群內現貨。要先 db push（sales.kind SHOP、card_skus.shop_price、
// order_card_tickets.ordered_price、orders.round / delivered_at）
//
//   node scripts/migrate-shop.mjs .env.friend --dry-run   演練：列出會開群內現貨的卡盒，最後退回，資料庫不變
//   node scripts/migrate-shop.mjs .env.friend --yes       正式寫入
//
// 預購已公布配卡、價格已定版、現貨加購還開著（leftover_closed_at 是空的）、沒封存的卡盒：
// 開一個群內現貨（kind = SHOP、OPEN、公布時間 = 現在），群友照樣能買剩卡；現貨價沒填沿用群友價
// 現貨加購已關閉（例如剩卡轉上露天）的不開，店長要賣再到「露天・庫存」頁公布
// 以前在預購裡買的現貨（含補結帳）留在預購訂單，不搬
// 搬移不記操作紀錄（操作紀錄要有操作的人）
// 冪等：已經有群內現貨的卡盒跳過
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { PrismaPg } from '@prisma/adapter-pg'
import { createJiti } from 'jiti'
import { fileURLToPath } from 'node:url'

const [envFile, ...flags] = process.argv.slice(2)
const dryRun = flags.includes('--dry-run')
if (!envFile || (!dryRun && !flags.includes('--yes'))) {
    console.error('用法：node scripts/migrate-shop.mjs <env 檔> --dry-run | --yes')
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
            const preorders = await tx.sale.findMany({
                where: { kind: 'PREORDER', status: { not: 'ARCHIVED' }, allocatedAt: { not: null }, pricesLockedAt: { not: null }, leftoverClosedAt: null },
                orderBy: { id: 'asc' },
                select: { id: true, boxId: true, box: { select: { code: true, name: true } } },
            })
            const now = new Date()
            let opened = 0
            let skipped = 0
            for (const p of preorders) {
                const existing = await tx.sale.findFirst({ where: { boxId: p.boxId, kind: 'SHOP' }, select: { id: true } })
                if (existing) {
                    skipped++
                    continue
                }
                await tx.sale.create({ data: { boxId: p.boxId, kind: 'SHOP', status: 'OPEN', openAt: now, leftoverClosedAt: null }, select: { id: true } })
                opened++
                console.log(`${p.box.code} ${p.box.name}：開群內現貨`)
            }
            console.log(`共開 ${opened} 盒群內現貨；已有群內現貨略過 ${skipped} 盒`)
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
