// 一次性搬移：舊的「刪除卡盒（連同訂單）」操作紀錄存了群友名稱（before_val.orders.players），
// 清除個資時清不到 → 換成會員 id（before_val.orders.playerIds），顯示時再查名字
// - 名稱照當時的規則（店內暱稱，沒有就用 LINE 名稱）對回同一家店的會員；剛好對到一位才用那位的 id
// - 對不到或同名多位：換成 'unknown'，畫面顯示「已刪除會員」（不留名稱）
// 用法：node scripts/migrate-box-delete-players.mjs <env 檔，例如 .env、.env.prod、.env.friend> [--apply]
//   不加 --apply 只試跑，印出筆數，不寫入；輸出不印任何名稱
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import pg from 'pg'

const [envFile, flag] = process.argv.slice(2)
if (!envFile) {
    console.error('用法：node scripts/migrate-box-delete-players.mjs <env 檔> [--apply]')
    process.exit(1)
}
const apply = flag === '--apply'
const env = parseEnv(readFileSync(envFile, 'utf8'))
const db = new pg.Client({ connectionString: env.DATABASE_URL })
await db.connect()

try {
    await db.query('BEGIN')
    const { rows: logs } = await db.query(
        `SELECT id, shop_id, before_val FROM audit_logs
         WHERE action_type = 'BOX_DELETE' AND before_val->'orders' ? 'players'
         FOR UPDATE`
    )
    let matched = 0
    let unknown = 0
    const members = new Map()
    for (const log of logs) {
        if (!members.has(log.shop_id)) {
            const { rows } = await db.query(
                `SELECT m.user_id, COALESCE(NULLIF(TRIM(m.group_nickname), ''), u.line_display_name) AS name
                 FROM shop_members m JOIN users u ON u.id = m.user_id WHERE m.shop_id = $1`,
                [log.shop_id]
            )
            const byName = new Map()
            for (const r of rows) byName.set(r.name, [...(byName.get(r.name) ?? []), r.user_id])
            members.set(log.shop_id, byName)
        }
        const byName = members.get(log.shop_id)
        const { players, ...orders } = log.before_val.orders
        const playerIds = (Array.isArray(players) ? players : []).map((name) => {
            const ids = byName.get(String(name).trim()) ?? []
            if (ids.length === 1) {
                matched++
                return ids[0]
            }
            unknown++
            return 'unknown'
        })
        if (apply) {
            await db.query(`UPDATE audit_logs SET before_val = $2 WHERE id = $1`, [log.id, { ...log.before_val, orders: { ...orders, playerIds } }])
        }
    }
    await db.query(apply ? 'COMMIT' : 'ROLLBACK')
    console.log(`${apply ? '已搬移' : '試跑（未寫入）'}：${logs.length} 筆紀錄，對回會員 ${matched} 位、對不到 ${unknown} 位`)
} catch (e) {
    await db.query('ROLLBACK')
    throw e
} finally {
    await db.end()
}
