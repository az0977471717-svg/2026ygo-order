// 清掉整合測試留下的測試卡盒（只限測試庫）
// 用法：
//   npm run integration:clean -- --dry-run          列出會刪哪些卡盒，不動資料庫
//   npm run integration:clean -- --yes              正式刪除
//   加 --keep N 保留最近 N 次整合測試的卡盒（預設 2，0 = 全刪）
// - 只認整合測試建的代號：ZINT、ZDRF、ZRUL、ZDIS、ZPAY、ZCON、ZRAR、ZPRV、ZSHP ＋ 4 碼執行編號；手動建的 Z 開頭卡盒（ZCUT、ZWIZ…）不動
// - 同一次執行的卡盒共用執行編號，以執行為單位保留最近 N 次
// - 盒子底下的販售、品項、訂單、號碼牌、選卡連結、操作紀錄一起刪；全部在一個交易裡，出錯整批退回
// - 只讀 .env：和 .env.prod、.env.friend 同一個資料庫主機或沒開 TEST_LOGIN 就拒絕執行（見 scripts/cdp/safety.mjs）
// - R2 上的照片不刪（整合測試不上傳照片）；測試登入建的帳號也不刪
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import pg from 'pg'
import { checkSafety } from '../cdp/safety.mjs'

const PREFIXES = ['ZINT', 'ZDRF', 'ZRUL', 'ZDIS', 'ZPAY', 'ZCON', 'ZRAR', 'ZPRV', 'ZSHP', 'ZSHX', 'ZSHZ', 'ZFDL', 'ZFDM', 'ZFDN', 'ZFDP', 'ZRPL', 'ZBOX', 'ZBXC', 'ZBXD', 'ZBXL', 'ZBXP', 'ZLDT']
const CODE_RE = new RegExp(`^(${PREFIXES.join('|')})([0-9A-Z]{4})$`)

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const yes = args.includes('--yes')
const keepAt = args.indexOf('--keep')
const keep = keepAt >= 0 ? Number(args[keepAt + 1]) : 2
if (dryRun === yes || !Number.isInteger(keep) || keep < 0) {
    console.error('用法：npm run integration:clean -- --dry-run | --yes [--keep N]（N 為 0 以上整數，預設 2）')
    process.exit(1)
}

checkSafety()
const env = parseEnv(readFileSync('.env', 'utf8'))
const db = new pg.Client({ connectionString: env.DATABASE_URL })
await db.connect()

try {
    const { rows: boxes } = await db.query(`SELECT id, code, created_at FROM boxes WHERE code LIKE 'Z%' ORDER BY created_at`)
    // 依執行編號分組，最新的在前
    const runs = new Map()
    for (const b of boxes) {
        const m = CODE_RE.exec(b.code)
        if (!m) continue
        const run = runs.get(m[2]) ?? { stamp: m[2], last: b.created_at, boxes: [] }
        run.boxes.push(b)
        if (b.created_at > run.last) run.last = b.created_at
        runs.set(m[2], run)
    }
    const ordered = [...runs.values()].sort((a, b) => b.last - a.last)
    const kept = ordered.slice(0, keep)
    const gone = ordered.slice(keep)
    const ids = gone.flatMap((r) => r.boxes.map((b) => b.id))

    const day = (d) => d.toISOString().slice(0, 16).replace('T', ' ')
    for (const r of kept) console.log(`保留 ${r.stamp}（${day(r.last)}）：${r.boxes.map((b) => b.code).join('、')}`)
    console.log(`要刪 ${gone.length} 次執行、${ids.length} 盒${gone.length ? `（最舊 ${day(gone.at(-1).last)}、最新 ${day(gone[0].last)}）` : ''}`)
    if (ids.length === 0 || dryRun) {
        if (dryRun) console.log('演練結束，資料庫沒有變動')
    } else {
        await db.query('BEGIN')
        const del = async (label, sql) => {
            const r = await db.query(sql, [ids])
            return `${label} ${r.rowCount}`
        }
        const S = `SELECT id FROM sales WHERE box_id = ANY($1)`
        const O = `SELECT id FROM orders WHERE sale_id IN (${S})`
        const K = `SELECT s.id FROM card_skus s JOIN cards c ON c.id = s.card_id WHERE c.box_id = ANY($1)`
        const counts = [
            await del('操作紀錄', `DELETE FROM audit_logs WHERE box_id = ANY($1) OR sale_id IN (${S}) OR sku_id IN (${K})`),
            await del('號碼牌', `DELETE FROM order_card_tickets WHERE order_id IN (${O}) OR sku_id IN (${K})`),
            await del('整盒號碼牌', `DELETE FROM box_tickets WHERE order_id IN (${O})`),
            await del('整盒單價覆寫', `DELETE FROM order_private WHERE order_id IN (${O})`),
            await del('送出紀錄', `DELETE FROM order_submissions WHERE order_id IN (${O})`),
            await del('訂單調整', `DELETE FROM order_adjustments WHERE order_id IN (${O})`),
            await del('訂單', `DELETE FROM orders WHERE sale_id IN (${S})`),
            await del('選卡連結', `DELETE FROM pick_links WHERE sale_id IN (${S})`),
            await del('販售品項', `DELETE FROM sale_items WHERE sale_id IN (${S}) OR sku_id IN (${K})`),
            await del('湊盒階梯', `DELETE FROM sale_box_tiers WHERE sale_id IN (${S})`),
            await del('整盒成本價', `DELETE FROM sale_private WHERE sale_id IN (${S})`),
            await del('販售', `DELETE FROM sales WHERE box_id = ANY($1)`),
            await del('品項', `DELETE FROM card_skus WHERE id IN (${K})`),
            await del('卡片', `DELETE FROM cards WHERE box_id = ANY($1)`),
            await del('卡盒', `DELETE FROM boxes WHERE id = ANY($1)`),
        ]
        await db.query('COMMIT')
        console.log(`已刪除：${counts.join('、')}`)
    }
} catch (e) {
    await db.query('ROLLBACK').catch(() => {})
    console.error(`清除失敗，已退回：${e.message}`)
    process.exitCode = 1
} finally {
    await db.end()
}
