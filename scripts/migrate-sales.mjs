// 執行拆表搬移（scripts/migrate-sales.sql），不需要裝 psql
//
//   node scripts/migrate-sales.mjs .env.friend --dry-run   演練：整份跑完、檢查都做，最後退回，資料庫不變
//   node scripts/migrate-sales.mjs .env.friend --yes       正式搬移
//
// 整份 SQL 在同一個交易裡：任何一步失敗或檢查不過就整個退回。
// 正式搬移前：開維護模式（或確定沒人在用）、在 Neon 建分支當備份；搬完跑 npm run db:diff:xxx 應該沒有差異
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import pg from 'pg'

const [envFile, ...flags] = process.argv.slice(2)
const dryRun = flags.includes('--dry-run')
if (!envFile || (!dryRun && !flags.includes('--yes'))) {
    console.error('用法：node scripts/migrate-sales.mjs <env 檔> --dry-run | --yes')
    process.exit(1)
}

const url = parseEnv(readFileSync(envFile, 'utf8')).DATABASE_URL
if (!url) {
    console.error(`${envFile} 裡沒有 DATABASE_URL`)
    process.exit(1)
}

let sql = readFileSync(new URL('./migrate-sales.sql', import.meta.url), 'utf8')
if (dryRun) {
    const at = sql.lastIndexOf('COMMIT;')
    if (at < 0) throw new Error('migrate-sales.sql 結尾找不到 COMMIT;')
    sql = sql.slice(0, at) + 'ROLLBACK;' + sql.slice(at + 'COMMIT;'.length)
}

const client = new pg.Client({ connectionString: url })
// 只顯示主機與資料庫名稱，不印帳密
const { host, pathname } = new URL(url)
console.log(`${dryRun ? '演練' : '正式搬移'}：${host}${pathname}`)

await client.connect()
try {
    const before = await client.query(
        'SELECT (SELECT count(*) FROM boxes) AS boxes, (SELECT count(*) FROM card_skus) AS skus, (SELECT count(*) FROM orders) AS orders'
    )
    const b = before.rows[0]
    console.log(`卡盒 ${b.boxes}、品項 ${b.skus}、訂單 ${b.orders}`)
    await client.query(sql)
    console.log(dryRun ? '✅ 演練成功：所有檢查通過，已退回（資料庫沒有改動）' : '✅ 搬移完成；接著跑 npm run db:diff:xxx 確認沒有差異')
} catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    console.error(`❌ 失敗，已整個退回：${error.message}`)
    process.exitCode = 1
} finally {
    await client.end()
}
