// 補資料：把既有的改價退款（order_adjustments.source = PRICE_CHANGE）分攤回每張卡的 refunded_amount
// 要先 db push 加好 order_card_tickets.refunded_amount 欄位再跑
//
//   node scripts/backfill-refunded-amount.mjs .env.friend --dry-run   演練：列出會怎麼分，最後退回，資料庫不變
//   node scripts/backfill-refunded-amount.mjs .env.friend --yes       正式寫入
//
// 分法：同一筆訂單、同一品項的退款總額，依結帳單價由高到低（同價依 id）分給已結帳的卡，每張最多分到它的結帳單價
// 已經有 refunded_amount 的組（跑過或新程式已記錄）跳過，所以重跑不會重複加
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import pg from 'pg'

const [envFile, ...flags] = process.argv.slice(2)
const dryRun = flags.includes('--dry-run')
if (!envFile || (!dryRun && !flags.includes('--yes'))) {
    console.error('用法：node scripts/backfill-refunded-amount.mjs <env 檔> --dry-run | --yes')
    process.exit(1)
}
const url = parseEnv(readFileSync(envFile, 'utf8')).DATABASE_URL
if (!url) {
    console.error(`${envFile} 裡沒有 DATABASE_URL`)
    process.exit(1)
}

const client = new pg.Client({ connectionString: url })
await client.connect()
try {
    await client.query('BEGIN')
    const { rows: groups } = await client.query(
        `SELECT order_id, sku_id, -SUM(amount)::int AS refunded
           FROM order_adjustments
          WHERE source = 'PRICE_CHANGE' AND sku_id IS NOT NULL
          GROUP BY order_id, sku_id
         HAVING SUM(amount) < 0`,
    )
    console.log(`改價退款共 ${groups.length} 組（訂單 × 品項）`)
    let updated = 0
    for (const g of groups) {
        const { rows: tickets } = await client.query(
            `SELECT id, unit_price_snapshot AS snapshot, refunded_amount AS refunded
               FROM order_card_tickets
              WHERE order_id = $1 AND sku_id = $2 AND status = 'ACTIVE' AND is_allocated AND unit_price_snapshot IS NOT NULL
              ORDER BY unit_price_snapshot DESC, id
              FOR UPDATE`,
            [g.order_id, g.sku_id],
        )
        if (tickets.some((t) => t.refunded > 0)) {
            console.log(`  訂單 ${g.order_id} 品項 ${g.sku_id}：已有 refunded_amount，跳過`)
            continue
        }
        let left = g.refunded
        const plan = []
        for (const t of tickets) {
            if (left <= 0) break
            const amount = Math.min(left, t.snapshot)
            plan.push({ id: t.id, amount })
            left -= amount
        }
        console.log(`  訂單 ${g.order_id} 品項 ${g.sku_id}：退款 ${g.refunded} → ${plan.map((p) => `#${p.id}:${p.amount}`).join(' ') || '（沒有可分的卡）'}${left > 0 ? `，剩 ${left} 分不出去` : ''}`)
        for (const p of plan) {
            await client.query('UPDATE order_card_tickets SET refunded_amount = $1 WHERE id = $2', [p.amount, p.id])
            updated++
        }
    }
    await client.query(dryRun ? 'ROLLBACK' : 'COMMIT')
    console.log(dryRun ? `演練完成，會更新 ${updated} 張（已退回，資料庫不變）` : `完成，更新 ${updated} 張`)
} catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    console.error(e)
    process.exitCode = 1
} finally {
    await client.end()
}
