// 搬資料（第 1 步 1a）：露天價、實卡照從各次販售的品項（sale_items）搬到品項上（card_skus），一個品項一份
// 要先 db push 加好 card_skus.ruten_price / ruten_image_url 再跑；sale_items 上的舊欄位不動（留給已結束的露天上架當歷史）
//
//   node scripts/migrate-sku-ruten.mjs .env.friend --dry-run   演練：列出每個品項會搬什麼，最後退回，資料庫不變
//   node scripts/migrate-sku-ruten.mjs .env.friend --yes       正式寫入
//
// 取哪一份（同一個品項在好幾次販售都有值、而且不同時）：
// - 露天價：進行中的露天上架 → 單卡預購（不論結束沒有）；已結束的露天上架不取（那是當時的價格）
// - 實卡照：進行中的露天上架 → 單卡預購 → 已結束的露天上架；同一類取最新一次販售
// card_skus 已經有值的品項跳過（跑過或新程式已寫入），所以重跑不會蓋掉
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import pg from 'pg'

const [envFile, ...flags] = process.argv.slice(2)
const dryRun = flags.includes('--dry-run')
if (!envFile || (!dryRun && !flags.includes('--yes'))) {
    console.error('用法：node scripts/migrate-sku-ruten.mjs <env 檔> --dry-run | --yes')
    process.exit(1)
}
const url = parseEnv(readFileSync(envFile, 'utf8')).DATABASE_URL
if (!url) {
    console.error(`${envFile} 裡沒有 DATABASE_URL`)
    process.exit(1)
}

// 排序：數字越小越優先
const rank = (r) => (r.kind === 'STOCK' && r.status !== 'ARCHIVED' ? 0 : r.kind === 'PREORDER' ? 1 : 2)

const client = new pg.Client({ connectionString: url })
await client.connect()
try {
    await client.query('BEGIN')
    const { rows } = await client.query(
        `SELECT si.sku_id, si.sale_id, si.ruten_price, si.ruten_image_url, s.kind, s.status, b.code,
                cs.ruten_price AS sku_price, cs.ruten_image_url AS sku_image
           FROM sale_items si
           JOIN sales s ON s.id = si.sale_id
           JOIN boxes b ON b.id = s.box_id
           JOIN card_skus cs ON cs.id = si.sku_id
          WHERE si.ruten_price IS NOT NULL OR si.ruten_image_url IS NOT NULL
          ORDER BY si.sku_id, si.sale_id DESC`,
    )
    const bySku = new Map()
    for (const r of rows) bySku.set(r.sku_id, [...(bySku.get(r.sku_id) ?? []), r])
    let prices = 0
    let images = 0
    let conflicts = 0
    for (const [skuId, list] of bySku) {
        const sorted = [...list].sort((a, b) => rank(a) - rank(b) || b.sale_id - a.sale_id)
        const head = sorted[0]
        const price = head.sku_price === null ? (sorted.find((r) => rank(r) < 2 && r.ruten_price !== null)?.ruten_price ?? null) : null
        const image = head.sku_image === null ? (sorted.find((r) => r.ruten_image_url)?.ruten_image_url ?? null) : null
        const distinctPrices = new Set(list.filter((r) => rank(r) < 2 && r.ruten_price !== null).map((r) => r.ruten_price))
        if (distinctPrices.size > 1) conflicts++
        if (price === null && image === null) continue
        const notes = [
            price !== null && `露天價 ${price}${distinctPrices.size > 1 ? `（各次不同：${[...distinctPrices].join('/')}，取進行中上架優先）` : ''}`,
            image !== null && '實卡照',
        ].filter(Boolean)
        console.log(`  ${head.code} 品項 ${skuId}：${notes.join('、')}`)
        await client.query(
            `UPDATE card_skus SET ruten_price = COALESCE(ruten_price, $2), ruten_image_url = COALESCE(ruten_image_url, $3) WHERE id = $1`,
            [skuId, price, image],
        )
        if (price !== null) prices++
        if (image !== null) images++
    }
    console.log(`共 ${bySku.size} 個品項有露天資料：搬露天價 ${prices} 個、實卡照 ${images} 個；露天價各次不同 ${conflicts} 個`)
    if (dryRun) {
        await client.query('ROLLBACK')
        console.log('演練結束，已退回（資料庫沒有變動）')
    } else {
        await client.query('COMMIT')
        console.log('已寫入')
    }
} catch (error) {
    await client.query('ROLLBACK')
    throw error
} finally {
    await client.end()
}
