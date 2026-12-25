// 負載測試：模擬「開團瞬間」很多群友同時進站、下單、喊單、結帳，量回應時間並檢查資料正確
// 用法一：本機正式建置（預設；不打 Vercel，不吃免費額度。但本機連新加坡的 Neon 每次來回約 35ms，結果比線上悲觀很多）：
//   1. npm run build
//   2. PowerShell：$env:TEST_LOGIN_PASSCODE="任意通行碼"; npx next start -p 3100
//      （正式模式的測試登入一定要通行碼；不要設 RATE_LIMIT=off，最後一段要驗速率限制）
//   3. 另一個視窗：$env:TEST_LOGIN_PASSCODE="同一個通行碼"; npm run load -- --players 50
// 用法二：Vercel 的 test 站（函式與 Neon 同在新加坡，才是真實數字；一次 50 人約 400 次函式呼叫）：
//   $env:TEST_LOGIN_PASSCODE="test 站的通行碼"; npm run load -- --target test --players 50
//   - 只接受 test 站，不能打正式站或朋友站；test 站要連 .env 同一個測試庫（不是就停下）
//   - test 站跑的是最後推到 test 的版本；那版沒有速率限制時加 --skip-rate-limit
//   - test 站有設 Sentry / Discord 告警的話，壓測失敗的請求會送過去
// 參數：--players N（預設 50，最多 200）、--skip-rate-limit（不驗速率限制）、--target local|test
// 安全閥沿用 CDP 巡檢：.env 的資料庫不能是正式站／朋友站
// .env 若設了 Sentry 或 Discord 告警就拒絕執行（壓測的錯誤會灌爆免費額度與通知）
// 會留下：測試卡盒 ZLDTxxxx 與測試帳號 壓測xxxx-1～N（用 npm run integration:clean 清掉卡盒）
// 結果：artifacts/load-report/<卡盒代號>/report.md、report.json（不進 repo）
import fs from 'node:fs'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import pg from 'pg'
import { BASE_URL as LOCAL_URL, checkSafety } from '../cdp/safety.mjs'

checkSafety()
const args = process.argv.slice(2)
const argVal = (name, def) => {
    const i = args.indexOf(name)
    return i >= 0 ? args[i + 1] : def
}
// 只准本機或 test 站（寫死網址，不接受任意網址，避免打到正式站、朋友站）
const TARGETS = { local: LOCAL_URL, test: 'https://ygo-preorder-test.vercel.app' }
const TARGET = argVal('--target', 'local')
const BASE_URL = TARGETS[TARGET]
if (!BASE_URL) throw new Error('--target 只能是 local 或 test')
const env = { ...parseEnv(readFileSync('.env', 'utf8')), ...(process.env.TEST_LOGIN_PASSCODE ? { TEST_LOGIN_PASSCODE: process.env.TEST_LOGIN_PASSCODE } : {}) }
if (TARGET === 'local') {
    for (const k of ['NEXT_PUBLIC_SENTRY_DSN', 'ALERT_WEBHOOK_URL']) {
        if (env[k]) throw new Error(`.env 設了 ${k}，壓測會把大量錯誤送出去；請先拿掉再跑`)
    }
} else if (!env.TEST_LOGIN_PASSCODE) {
    throw new Error('打 test 站要先設 TEST_LOGIN_PASSCODE（test 站的通行碼）')
}
const N = Number(argVal('--players', 50))
if (!Number.isInteger(N) || N < 2 || N > 200) throw new Error('--players 要是 2～200 的整數')
const SKIP_RATE = args.includes('--skip-rate-limit')

const db = new pg.Client({ connectionString: env.DATABASE_URL })
await db.connect()
const q = async (sql, a = []) => (await db.query(sql, a)).rows
const stamp = Date.now().toString(36).slice(-4).toUpperCase()
const CODE = `ZLDT${stamp}`
const outDir = path.resolve('artifacts', 'load-report', CODE)
fs.mkdirSync(outDir, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---------- 計時與檢查 ----------
const timings = {} // label -> [{ ms, status }]
const results = []
const check = (name, ok, note = '') => {
    results.push({ name, ok: !!ok, note })
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${note ? '：' + note : ''}`)
}
const pct = (arr, p) => {
    if (arr.length === 0) return 0
    const s = [...arr].sort((a, b) => a - b)
    return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]
}

// ---------- API ----------
const jars = {}
async function login(who, nickname, role) {
    const res = await fetch(`${BASE_URL}/api/auth/test-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname, role, passcode: env.TEST_LOGIN_PASSCODE ?? '' }),
    })
    const data = await res.json().catch(() => null)
    if (!data?.success) throw new Error(`登入失敗 ${nickname}（${res.status}）：${data?.error}`)
    jars[who] = { cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), id: data.user.id }
}
async function call(label, who, method, p, body, { json = true } = {}) {
    const t0 = performance.now()
    let status = 0
    let data = null
    try {
        const res = await fetch(BASE_URL + p, {
            method,
            headers: { ...(who ? { cookie: jars[who].cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined,
        })
        status = res.status
        data = json ? await res.json().catch(() => null) : (await res.text(), null)
    } catch (e) {
        data = { error: String(e?.message ?? e) }
    }
    const ms = performance.now() - t0
    if (label) (timings[label] ??= []).push({ ms, status })
    return { status, data, ms }
}
async function must(who, method, p, body) {
    const r = await call(null, who, method, p, body)
    if (!r.data?.success) throw new Error(`${method} ${p} 失敗（${r.status}）：${r.data?.error}`)
    return r.data
}
const players = Array.from({ length: N }, (_, i) => `P${i + 1}`)
const all = (fn) => Promise.all(players.map(fn))

// ---------- 準備：店長、測試卡盒（單卡預購 5 張卡 + 整盒預購）、N 位群友 ----------
console.log(`負載測試 ${CODE}：${N} 位群友（${BASE_URL}）`)
await login('admin', '壓測店長', 'ADMIN')
await must('admin', 'POST', '/api/admin/boxes', { code: CODE, name: `負載測試 ${CODE}`, releaseDate: new Date().toISOString() })
for (let i = 1; i <= 5; i++) {
    await must('admin', 'POST', `/api/admin/boxes/${CODE}/cards`, { cardNumber: `${CODE}-00${i}`, name: `壓測卡${i}`, rarities: ['R'] })
}
const skus = (await q(`SELECT s.id FROM card_skus s JOIN cards c ON c.id = s.card_id JOIN boxes b ON b.id = c.box_id WHERE b.code = $1 ORDER BY s.id`, [CODE])).map((r) => r.id)
const boxRow = await q(`SELECT id FROM boxes WHERE code = $1`, [CODE])
if (boxRow.length === 0) throw new Error(`${BASE_URL} 建的卡盒 ${CODE} 不在 .env 的資料庫：目標站連的不是同一個測試庫，停止（卡盒留在目標站的資料庫）`)
const [{ id: boxId }] = boxRow
await must('admin', 'POST', `/api/admin/boxes/${CODE}/sales`, {
    kind: 'PREORDER',
    openAt: new Date(Date.now() - 60_000).toISOString(),
    closeAt: new Date(Date.now() + 86_400_000).toISOString(),
    skuIds: skus,
    publish: true,
})
const BOX_PRICE = 2000
await must('admin', 'POST', `/api/admin/boxes/${CODE}/box-preorder`, {
    basePrice: BOX_PRICE,
    tiers: [],
    openAt: new Date(Date.now() - 60_000).toISOString(),
    closeAt: new Date(Date.now() + 86_400_000).toISOString(),
    publish: true,
})
// 登入分批，不把登入本身算進壓測
for (let i = 0; i < N; i += 10) {
    await Promise.all(players.slice(i, i + 10).map((p, j) => login(p, `壓測${stamp}-${i + j + 1}`, 'PLAYER')))
}
console.log('準備完成，開始壓測')

// ---------- 1 同時進站：大廳、卡盒頁、卡盒資料 ----------
await all((p) => call('大廳頁 GET /', p, 'GET', '/', null, { json: false }))
await all((p) => call('卡盒頁 GET /box/代號', p, 'GET', `/box/${CODE}`, null, { json: false }))
await all((p) => call('卡盒資料 GET /api/box/代號', p, 'GET', `/api/box/${CODE}`))

// ---------- 2 同時下單（單卡預購）：每人隨機 2 張卡各 1～2 張 ----------
const picked = {}
const orderRes = await all((p, i) => {
    const a = skus[i % skus.length]
    const b = skus[(i + 2) % skus.length]
    picked[p] = [
        { skuId: a, qty: 1 + (i % 2) },
        { skuId: b, qty: 1 },
    ]
    return call('單卡下單 POST /api/order', p, 'POST', '/api/order', { boxId, items: picked[p], submissionKey: `loadtest-${stamp}-${p}-key` })
})
const okOrders = orderRes.filter((r) => r.data?.success).length
check('單卡下單：全部成功', okOrders === N, `${okOrders}/${N}；失敗：${[...new Set(orderRes.filter((r) => !r.data?.success).map((r) => `${r.status} ${r.data?.error ?? ''}`))].join('／')}`)
const [{ id: preSaleId }] = await q(`SELECT id FROM sales WHERE box_id = $1 AND kind = 'PREORDER'`, [boxId])
const cardTickets = await q(
    `SELECT o.user_id, t.ticket_no, t.sku_id FROM order_card_tickets t JOIN orders o ON o.id = t.order_id WHERE o.sale_id = $1 AND t.status = 'ACTIVE'`,
    [preSaleId]
)
const wantCards = Object.values(picked).reduce((s, items) => s + items.reduce((x, it) => x + it.qty, 0), 0)
check('單卡下單：張數一張不多一張不少', cardTickets.length === wantCards, `資料庫 ${cardTickets.length}、應有 ${wantCards}`)
const noByUser = new Map()
for (const t of cardTickets) noByUser.set(t.user_id, new Set([...(noByUser.get(t.user_id) ?? []), t.ticket_no]))
const nos = [...noByUser.values()].map((s) => [...s])
const flat = nos.flat().sort((a, b) => a - b)
check(
    '單卡下單：號碼牌每人一個、不重複、從 1 連號到 N',
    nos.every((s) => s.length === 1) && new Set(flat).size === N && flat[0] === 1 && flat[N - 1] === N,
    `人數 ${noByUser.size}、號碼 ${flat[0]}～${flat[flat.length - 1]}`
)
// 同一個送出鍵重送（模擬網路斷線重送）：不會多建號碼牌
const resend = await call('單卡下單重送 POST /api/order', 'P1', 'POST', '/api/order', { boxId, items: picked.P1, submissionKey: `loadtest-${stamp}-P1-key` })
const afterResend = await q(`SELECT count(*)::int AS n FROM order_card_tickets t JOIN orders o ON o.id = t.order_id WHERE o.sale_id = $1 AND t.status = 'ACTIVE'`, [preSaleId])
check('單卡下單：同一個送出鍵重送不重複下單', resend.data?.success && afterResend[0].n === wantCards, `${resend.status}；張數 ${afterResend[0].n}`)

// ---------- 3 同時喊單（整盒預購）：每人 1 盒 ----------
const boxRes = await all((p) => call('整盒喊單 POST /api/box/代號/box-preorder', p, 'POST', `/api/box/${CODE}/box-preorder`, { qty: 1 }))
const okBox = boxRes.filter((r) => r.data?.success).length
check('整盒喊單：全部成功', okBox === N, `${okBox}/${N}；失敗：${[...new Set(boxRes.filter((r) => !r.data?.success).map((r) => `${r.status} ${r.data?.error ?? ''}`))].join('／')}`)
const [{ id: boxSaleId }] = await q(`SELECT id FROM sales WHERE box_id = $1 AND kind = 'BOX_PREORDER'`, [boxId])
const boxTickets = await q(`SELECT t.ticket_no FROM box_tickets t JOIN orders o ON o.id = t.order_id WHERE o.sale_id = $1 AND t.status = 'ACTIVE'`, [boxSaleId])
const bnos = boxTickets.map((t) => t.ticket_no).sort((a, b) => a - b)
check('整盒喊單：號碼牌 N 張、不重複', boxTickets.length === N && new Set(bnos).size === N, `張數 ${boxTickets.length}、不重複 ${new Set(bnos).size}`)

// ---------- 4 店長截單、到貨 80%，配到的人同時結帳 ----------
await must('admin', 'PATCH', `/api/admin/boxes/${CODE}/box-preorder`, { action: 'close' })
const arrived = Math.max(1, Math.floor(N * 0.8))
await must('admin', 'PATCH', `/api/admin/boxes/${CODE}/box-preorder`, { action: 'arrive', arrived, finalPrice: BOX_PRICE })
const allocated = await q(
    `SELECT o.user_id, count(*)::int AS n FROM box_tickets t JOIN orders o ON o.id = t.order_id WHERE o.sale_id = $1 AND t.status = 'ACTIVE' AND t.is_allocated GROUP BY o.user_id`,
    [boxSaleId]
)
const allocSum = allocated.reduce((s, r) => s + r.n, 0)
check('到貨配盒：配出的盒數等於到貨數（不超配）', allocSum === arrived, `配出 ${allocSum}、到貨 ${arrived}`)
const byId = new Map(allocated.map((r) => [r.user_id, r.n]))
const payers = players.filter((p) => byId.has(jars[p].id))
const payRes = await Promise.all(
    payers.map((p) => call('整盒結帳 POST /api/box/代號/box-preorder/checkout', p, 'POST', `/api/box/${CODE}/box-preorder/checkout`, { expectedTotal: BOX_PRICE * byId.get(jars[p].id) }))
)
const okPay = payRes.filter((r) => r.data?.success).length
const paidRows = await q(`SELECT count(*)::int AS n FROM orders WHERE sale_id = $1 AND checked_out_at IS NOT NULL`, [boxSaleId])
check('整盒結帳：配到的人全部結帳成功', okPay === payers.length && paidRows[0].n === payers.length, `${okPay}/${payers.length}；資料庫已結帳 ${paidRows[0].n}`)

// ---------- 5 速率限制：同一個帳號一分鐘內連續送 65 次，第 61 次起要回 429 ----------
if (!SKIP_RATE) {
    // 避開整分鐘換算的時間點（每分鐘重算），等到這一分鐘剩 40 秒以上再開始
    while (new Date().getUTCSeconds() > 15) await sleep(500)
    const who = players[N - 1]
    const statuses = []
    for (let i = 0; i < 65; i += 5) {
        const batch = await Promise.all(Array.from({ length: 5 }, () => call('速率限制連續送出', who, 'POST', `/api/box/${CODE}/box-preorder`, { qty: 1 })))
        statuses.push(...batch.map((r) => r.status))
    }
    const limited = statuses.filter((s) => s === 429).length
    check('速率限制：同一帳號一分鐘 65 次，剛好 5 次被擋（429）', limited === 5, `429 共 ${limited} 次；其他狀態 ${[...new Set(statuses.filter((s) => s !== 429))].join('、')}`)
    const other = await call(null, players[0], 'POST', `/api/box/${CODE}/box-preorder`, { qty: 1 })
    check('速率限制：只擋那個帳號，其他群友照常', other.status !== 429, `${other.status}`)
    const adminRes = await Promise.all(Array.from({ length: 65 }, () => call(null, 'admin', 'GET', `/api/admin/boxes/${CODE}/box-preorder`)))
    check('速率限制：後台不受限制', adminRes.every((r) => r.status !== 429), `429 共 ${adminRes.filter((r) => r.status === 429).length} 次`)
}

// ---------- 報告 ----------
const rows = Object.entries(timings).map(([label, list]) => {
    const ms = list.map((x) => x.ms)
    const errors = list.filter((x) => x.status === 0 || x.status >= 500).length
    return { label, n: list.length, p50: Math.round(pct(ms, 50)), p95: Math.round(pct(ms, 95)), max: Math.round(Math.max(...ms)), errors }
})
const errorTotal = rows.filter((r) => r.label !== '速率限制連續送出').reduce((s, r) => s + r.errors, 0)
check('沒有伺服器錯誤（5xx、連線失敗）', errorTotal === 0, `共 ${errorTotal} 次`)
const failed = results.filter((r) => !r.ok)
const md = [
    `# 負載測試 ${CODE}`,
    '',
    `- 時間：${new Date().toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}`,
    `- 群友人數：${N}（同時送出）`,
    `- 目標：${BASE_URL}（${TARGET === 'local' ? '本機正式建置' : 'Vercel test 站'}）`,
    `- 結果：${results.length - failed.length}/${results.length} 通過`,
    '',
    '## 回應時間（毫秒）',
    '',
    '| 操作 | 次數 | p50 | p95 | 最慢 | 5xx／連線失敗 |',
    '|---|---:|---:|---:|---:|---:|',
    ...rows.map((r) => `| ${r.label} | ${r.n} | ${r.p50} | ${r.p95} | ${r.max} | ${r.errors} |`),
    '',
    '## 檢查',
    '',
    ...results.map((r) => `- ${r.ok ? '✅' : '❌'} ${r.name}${r.note ? `：${r.note}` : ''}`),
    '',
].join('\n')
fs.writeFileSync(path.join(outDir, 'report.md'), md)
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify({ code: CODE, players: N, timings: rows, results }, null, 2))
console.log('')
console.table(rows)
console.log(`\n${results.length - failed.length}/${results.length} 通過；報告：${path.join(outDir, 'report.md')}`)
await db.end()
process.exit(failed.length ? 1 : 0)
