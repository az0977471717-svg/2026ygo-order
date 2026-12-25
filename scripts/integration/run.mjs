// 整合回歸測試：本機 dev 站 + 測試庫，一條龍跑完一盒單卡預購（下單 → 截單 → 開盒配卡 → 定價定版 → 退卡 → 代退 → 追加開盒 → 結帳 → 剩卡 → 封存）
// 用法：先 npx next dev -p 3100，再 npm run integration
// 安全閥沿用 CDP 巡檢（scripts/cdp/safety.mjs）：只打 localhost:3100、.env 資料庫不能是正式站／朋友站；只建 Z 開頭的測試卡盒
// 會留下的資料（測試庫）：卡盒 ZINTxxxx（封存）與 ZDRFxxxx（準備中）、ZRULxxxx（規則測試，留在剩卡加購）、ZRARxxxx（稀有度批次處理）、ZPAYxxxx（收款）、測試帳號 測店長 / 測助手 / 測A～D / 測待審xxxx 的訂單與調整帳
// 截圖與結果在 artifacts/integration/<卡盒代號>/（不進 repo）
// 中間會等截單時間到（約 2 分鐘），測截單時頁面自動重新載入
// 新增情境：照下面的格式加一段，check('功能', '說明', 條件, 備註)
import fs from 'node:fs'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import pg from 'pg'
import puppeteer from 'puppeteer-core'
import { BASE_URL, checkSafety } from '../cdp/safety.mjs'
import { runRules } from './rules.mjs'
import { runDisable } from './disable.mjs'
import { runConcurrency } from './concurrency.mjs'
import { runPrivacy } from './privacy.mjs'
import { runRarity } from './rarity.mjs'
import { runShop } from './shop.mjs'
import { runShopExtra } from './shop-extra.mjs'
import { runPayment } from './payment.mjs'
import { runForceDelete } from './force-delete.mjs'
import { runRutenPool } from './ruten-pool.mjs'
import { runBoxPreorder } from './box-preorder.mjs'

checkSafety()
// 測試登入密碼可用環境變數蓋過 .env（對 next start 的正式建置跑時用，正式模式一定要密碼）
const env = { ...parseEnv(readFileSync('.env', 'utf8')), ...(process.env.TEST_LOGIN_PASSCODE ? { TEST_LOGIN_PASSCODE: process.env.TEST_LOGIN_PASSCODE } : {}) }
const db = new pg.Client({ connectionString: env.DATABASE_URL })
await db.connect()
const q = async (sql, args = []) => (await db.query(sql, args)).rows

const stamp = Date.now().toString(36).slice(-4).toUpperCase()
const CODE = `ZINT${stamp}`
const DRAFT = `ZDRF${stamp}`
const outDir = path.resolve('artifacts', 'integration', CODE)
fs.mkdirSync(outDir, { recursive: true })
const results = []
let RULES = null
let DISABLE = null
let CONCURRENCY = null
let PRIVACY = null
let RARITY = null
let SHOP = null
let SHOP_EXTRA = null
let PAYMENT = null
let FORCE_DELETE = null
let RUTEN_POOL = null
let BOX_PREORDER = null
const check = (step, name, ok, note = '') => {
    results.push({ step, name, ok: !!ok, note })
    console.log(`${ok ? 'PASS' : 'FAIL'} [${step}] ${name}${note ? '：' + note : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const key = () => `int-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

// ---------- API ----------
const jars = {}
async function login(who, nickname, role) {
    const res = await fetch(`${BASE_URL}/api/auth/test-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname, role, passcode: env.TEST_LOGIN_PASSCODE ?? '' }),
    })
    const data = await res.json()
    if (!data.success) throw new Error(`登入失敗 ${nickname}：${data.error}`)
    jars[who] = { cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), id: data.user.id, nickname }
}
async function api(who, method, p, body) {
    const res = await fetch(BASE_URL + p, {
        method,
        headers: { cookie: jars[who].cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    })
    const data = await res.json().catch(() => null)
    return { status: res.status, data }
}
async function must(who, method, p, body) {
    const r = await api(who, method, p, body)
    if (!r.data?.success) throw new Error(`${method} ${p} 失敗（${r.status}）：${r.data?.error}`)
    return r.data
}

// ---------- 瀏覽器 ----------
const chrome = [
    path.join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', // GitHub Actions（Linux）
].find((p) => fs.existsSync(p))
// GitHub Actions 的 Ubuntu 不允許 Chrome 的沙箱，CI 上關掉（只開本機測試站）
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, defaultViewport: { width: 420, height: 900 }, args: process.env.CI ? ['--no-sandbox'] : [] })
async function pageAs(who) {
    const ctx = await browser.createBrowserContext()
    const page = await ctx.newPage()
    await page.setRequestInterception(true)
    page.on('request', (r) => (new URL(r.url()).hostname === 'localhost' || r.url().startsWith('data:') ? r.continue() : r.abort()))
    const cookies = jars[who].cookie.split('; ').map((c) => {
        const i = c.indexOf('=')
        return { name: c.slice(0, i), value: c.slice(i + 1), url: BASE_URL }
    })
    await page.setCookie(...cookies)
    return page
}
async function goto(page, p) {
    await page.goto(BASE_URL + p, { waitUntil: 'load', timeout: 180000 })
    await page.waitForNetworkIdle({ idleTime: 800, timeout: 30000 }).catch(() => {})
}
const text = (page) => page.evaluate(() => document.body.innerText)
const shot = (page, name) => page.screenshot({ path: path.join(outDir, `${name}.png`) })
// 點確認框的確認鈕、通知框的按鈕（最多 n 個）
// 模擬切到別的 App 一陣子再回來：觸發 visibilitychange，回來那一刻的時間往後推 awayMs
async function awayAndBack(page, awayMs = 31_000) {
    await page.evaluate((away) => {
        let state = 'visible'
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
        state = 'hidden'
        document.dispatchEvent(new Event('visibilitychange'))
        const real = Date.now
        Date.now = () => real.call(Date) + away
        state = 'visible'
        document.dispatchEvent(new Event('visibilitychange'))
        Date.now = real
    }, awayMs)
    await sleep(500)
    await page.waitForNetworkIdle({ idleTime: 800, timeout: 30000 }).catch(() => {})
}
async function confirmDialogs(page, n = 3) {
    for (let i = 0; i < n; i++) {
        await sleep(600)
        const done = await page.evaluate(() => {
            const d = document.querySelector('[role=alertdialog]') ?? document.querySelector('[role=dialog][aria-describedby=app-dialog-message]')
            if (!d) return false
            const bs = d.querySelectorAll('button')
            bs[bs.length - 1].click()
            return true
        })
        if (!done) return
    }
}
async function clickByText(page, selector, startsWith) {
    const ok = await page.evaluate(
        (sel, t) => {
            // 略過開頭的符號（例如「✓ 全部核准」「💾 儲存」），只比對文字
            const el = [...document.querySelectorAll(sel)].find((b) => b.textContent.trim().replace(/^[^\p{L}\p{N}]+/u, '').startsWith(t))
            if (!el) return false
            el.click()
            return true
        },
        selector,
        startsWith
    )
    if (!ok) throw new Error(`找不到按鈕：${startsWith}`)
}
const badge = (page, hrefPrefix) =>
    page.evaluate((h) => {
        const a = [...document.querySelectorAll('a[href]')].find((x) => x.getAttribute('href').startsWith(h))
        const m = a?.innerText.match(/\d+/)
        return m ? Number(m[0]) : 0
    }, hrefPrefix)

const tickets = (userId, saleId) =>
    q(
        `SELECT t.id, t.status, t.is_allocated AS alloc, c.card_number AS num FROM order_card_tickets t
         JOIN orders o ON o.id = t.order_id JOIN card_skus s ON s.id = t.sku_id JOIN cards c ON c.id = s.card_id
         WHERE o.user_id = $1 AND o.sale_id = $2 ORDER BY t.id`,
        [userId, saleId]
    )

try {
    await login('admin', '測店長', 'ADMIN')
    await login('A', '測A', 'PLAYER')
    await login('B', '測B', 'PLAYER')
    await login('C', '測C', 'PLAYER')
    await login('D', '測D', 'PLAYER')

    // ---------- 準備：卡盒、卡片、預購 ----------
    await must('admin', 'POST', '/api/admin/boxes', { code: CODE, name: `整合測試 ${CODE}`, releaseDate: new Date().toISOString() })
    const nums = { X: `${CODE}-001`, Y: `${CODE}-002`, Z: `${CODE}-003`, W: `${CODE}-004`, V: `${CODE}-005`, U: `${CODE}-006` }
    for (const [k, n] of Object.entries(nums)) await must('admin', 'POST', `/api/admin/boxes/${CODE}/cards`, { cardNumber: n, name: `卡${k}`, rarities: ['R'] })
    const skuRows = await q(
        `SELECT s.id, c.card_number AS num FROM card_skus s JOIN cards c ON c.id = s.card_id JOIN boxes b ON b.id = c.box_id WHERE b.code = $1`,
        [CODE]
    )
    const sku = Object.fromEntries(Object.entries(nums).map(([k, n]) => [k, skuRows.find((r) => r.num === n).id]))
    const closeAt = new Date(Date.now() + 180_000)
    await must('admin', 'POST', `/api/admin/boxes/${CODE}/sales`, {
        kind: 'PREORDER',
        openAt: new Date(Date.now() - 60_000).toISOString(),
        closeAt: closeAt.toISOString(),
        skuIds: Object.values(sku),
        publish: true,
    })
    const [{ id: saleId, box_id: boxId }] = await q(`SELECT s.id, s.box_id FROM sales s JOIN boxes b ON b.id = s.box_id WHERE b.code = $1 AND s.kind = 'PREORDER'`, [CODE])
    const order = (who, items) => must(who, 'POST', '/api/order', { boxId, items, submissionKey: key() })
    await order('A', [{ skuId: sku.X, qty: 1 }, { skuId: sku.Y, qty: 1 }])
    await order('B', [{ skuId: sku.X, qty: 1 }])
    await order('C', [{ skuId: sku.X, qty: 1 }, { skuId: sku.Z, qty: 1 }])
    // 店長自己也在團裡訂卡（Z 開出 0 張，公布後不會配到）
    await order('admin', [{ skuId: sku.Z, qty: 1 }])
    // D 一次訂 120 張（V 99 + U 21），公布後測大批代為退卡
    await order('D', [{ skuId: sku.V, qty: 99 }, { skuId: sku.U, qty: 21 }])
    console.log(`卡盒 ${CODE}（販售 ${saleId}），截單 ${closeAt.toLocaleTimeString()}`)

    // ---------- 退卡面板：截單時退卡面板自動關掉 ----------
    const pa = await pageAs('A')
    await goto(pa, `/orders/${CODE}`)
    // 找 Y 那一列的「退卡（立即生效）」：往上找到含 Y 卡號、但不含 X 卡號的區塊
    await pa.evaluate(
        (y, x) => {
            const btn = [...document.querySelectorAll('button')].find((b) => {
                if (!(b.textContent.includes('退卡') && b.textContent.includes('立即生效'))) return false
                let el = b
                for (let i = 0; i < 8 && el; i++, el = el.parentElement) if (el.textContent.includes(y)) return !el.textContent.includes(x)
                return false
            })
            btn?.click()
        },
        nums.Y,
        nums.X
    )
    await sleep(500)
    const openBefore = (await text(pa)).includes('退卡・立即生效')
    await shot(pa, '2-before-close')
    check('退卡面板', '截單前展開 Y 的退卡面板', openBefore)

    // ---------- 卡表篩選：搜尋 ✕、清除篩選、只看已選不受篩選影響（截單前，B 在卡盒頁） ----------
    const pf = await pageAs('B')
    await goto(pf, `/box/${CODE}`)
    await pf.type('input[type=search]', 'zzz')
    await sleep(300)
    const noMatch = await text(pf)
    const hasX = await pf.$('button[aria-label="清除搜尋"]')
    check('卡表篩選', '搜尋框有自己的 ✕ 清除鈕', !!hasX)
    check('卡表篩選', '沒有符合的卡時有「清除篩選」', noMatch.includes('清除篩選'))
    await pf.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '清除篩選')?.click())
    await sleep(300)
    const cleared = await pf.evaluate(() => ({ v: document.querySelector('input[type=search]').value, t: document.body.innerText }))
    check('卡表篩選', '按清除篩選後清空關鍵字、卡表回來', cleared.v === '' && cleared.t.includes('卡X') && cleared.t.includes('卡Y'))
    // 往下捲收起頁首的卡盒名稱，往上捲展開
    await pf.setViewport({ width: 420, height: 420 })
    const h1Hidden = () => pf.evaluate(() => document.querySelector('header h1')?.classList.contains('sr-only') ?? false)
    await pf.evaluate(() => window.scrollTo(0, 0))
    await sleep(400)
    for (const y of [60, 150, 260]) {
        await pf.evaluate((v) => window.scrollTo(0, v), y)
        await sleep(450)
    }
    const collapsed = await h1Hidden()
    await shot(pf, '1-header-collapsed')
    for (const y of [200, 120]) {
        await pf.evaluate((v) => window.scrollTo(0, v), y)
        await sleep(450)
    }
    const expanded = !(await h1Hidden())
    check('卡盒頁頁首', '往下捲收起卡盒名稱、往上捲展開', collapsed && expanded, `收起 ${collapsed}、展開 ${expanded}`)
    await pf.setViewport({ width: 420, height: 900 })
    await pf.evaluate(() => window.scrollTo(0, 0))
    await sleep(300)
    await pf.click('button[aria-label="增加 卡X R"]')
    await pf.type('input[type=search]', '卡Y')
    await sleep(300)
    await pf.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('只看已選'))?.click())
    await sleep(300)
    const picked = await text(pf)
    await shot(pf, '1-only-picked')
    check('卡表篩選', '只看已選時忽略關鍵字，列出已選的 X', picked.includes('卡X') && !picked.includes('卡Y'))
    await pf.close()
    await sleep(Math.max(0, closeAt.getTime() - Date.now()) + 6000)
    await pa.waitForNetworkIdle({ idleTime: 800, timeout: 30000 }).catch(() => {})
    const after = await text(pa)
    await shot(pa, '2-after-close')
    check('退卡面板', '截單後頁面自動重新載入、退卡面板關掉', !after.includes('退卡・立即生效'), after.includes('配卡') ? '頁面顯示配卡中' : '')

    // ---------- 提前定版提示：公布前定版 ----------
    await must('admin', 'PUT', `/api/admin/boxes/${CODE}/allocation`, {
        items: [
            { skuId: sku.X, pulledQty: 2 },
            { skuId: sku.Y, pulledQty: 1 },
            { skuId: sku.Z, pulledQty: 0 },
            { skuId: sku.W, pulledQty: 1 },
            { skuId: sku.V, pulledQty: 99 },
            { skuId: sku.U, pulledQty: 21 },
        ],
    })
    await must('admin', 'PUT', `/api/admin/boxes/${CODE}/prices`, {
        items: [
            { skuId: sku.X, price: 100 },
            { skuId: sku.Y, price: 80 },
            { skuId: sku.Z, price: 50 },
            { skuId: sku.V, price: 10 },
            { skuId: sku.U, price: 10 },
            { skuId: sku.W, price: 0 },
        ],
    })
    await must('admin', 'POST', `/api/admin/boxes/${CODE}/price-lock`, { lock: true })
    // 公布配卡前：填了開出張數也不算進目前剩餘；預購裡的品項不能記露天賣出
    const preStock = (await must('admin', 'GET', `/api/admin/boxes/${CODE}/ruten`)).items.find((i) => i.skuId === sku.V).stock
    const preSold = await api('admin', 'PATCH', `/api/admin/boxes/${CODE}/ruten`, { op: 'sold', skuId: sku.V, qty: 1 })
    check(
        '露天・庫存',
        '公布配卡前：開出 99 張也不算進預購剩卡與目前剩餘；記露天賣出擋下',
        preStock.pending && preStock.leftover === 0 && preStock.available === 0 && preSold.status === 409 && /公布配卡後才能記露天賣出/.test(preSold.data?.error ?? ''),
        `${JSON.stringify({ l: preStock.leftover, a: preStock.available, p: preStock.pending })}／${preSold.status} ${preSold.data?.error ?? ''}`
    )
    await goto(pa, `/orders/${CODE}`)
    const early = await text(pa)
    await shot(pa, '3-early-lock')
    check('提前定版提示', '公布前定版：提示「店長公布配卡後就能結帳」', early.includes('店長公布配卡後就能結帳'))
    check('提前定版提示', '公布前定版：不叫群友現在結帳', !early.includes('請確認下方金額並結帳'))
    await must('admin', 'POST', `/api/admin/boxes/${CODE}/price-lock`, { lock: false })

    // ---------- 深色模式：深灰當文字色時要變淺、orange-900 有覆寫、indigo 小標不是亮白 ----------
    const colors = await pa.evaluate(() => {
        document.documentElement.classList.add('player-dark')
        const get = (cls, prop) => {
            const el = document.createElement('span')
            el.className = cls
            document.body.appendChild(el)
            const v = getComputedStyle(el)[prop]
            el.remove()
            return v
        }
        const r = {
            slate: get('text-slate-700', 'color'),
            orange: get('text-orange-900', 'color'),
            indigo: get('bg-indigo-50', 'backgroundColor'),
            emerald300: get('text-emerald-300', 'color'),
            slate300: get('text-slate-300', 'color'),
        }
        document.documentElement.classList.remove('player-dark')
        return r
    })
    check('深色模式', 'text-slate-700 變成淺色字', colors.slate === 'rgb(232, 234, 237)', colors.slate)
    check('深色模式', 'text-orange-900 變成亮橘', colors.orange === 'rgb(253, 186, 116)', colors.orange)
    check('深色模式', 'bg-indigo-50 變成深色', colors.indigo === 'rgb(37, 36, 74)', colors.indigo)
    // 分卡頁復原鈕（text-emerald-300）與深色頁首小字（text-slate-300）：深色主題把這兩個色票改成背景用的深色，當文字要變亮
    check('深色模式', 'text-emerald-300 變成亮綠', colors.emerald300 === 'rgb(110, 231, 183)', colors.emerald300)
    check('深色模式', 'text-slate-300 變成淺灰', colors.slate300 === 'rgb(198, 204, 211)', colors.slate300)

    // ---------- 切回分頁自動更新：A 停在舊畫面（還寫著提前定版），店長公布後切回來 ----------
    await must('admin', 'POST', `/api/admin/boxes/${CODE}/allocation`, {})
    const stale = (await text(pa)).includes('店長公布配卡後就能結帳')
    await awayAndBack(pa, 10_000)
    const shortAway = (await text(pa)).includes('店長公布配卡後就能結帳')
    await awayAndBack(pa)
    const back = await text(pa)
    await shot(pa, '3-back-refreshed')
    check('切回分頁', '離開不到 30 秒不重抓', stale && shortAway)
    check('切回分頁', '離開超過 30 秒回來自動更新成公布後的畫面', !back.includes('店長公布配卡後就能結帳'))

    // ---------- 未定價品項：未定價品項數 ----------
    const a1 = await tickets(jars.A.id, saleId)
    const b1 = await tickets(jars.B.id, saleId)
    const c1 = await tickets(jars.C.id, saleId)
    check('未定價品項', '公布配卡：A 配到 X、Y，B 配到 X', a1.every((t) => t.alloc) && b1.every((t) => t.alloc))
    check('未定價品項', '公布配卡：C 的 X 排隊、Z 沒配到', c1.every((t) => !t.alloc))
    await must('admin', 'PUT', `/api/admin/boxes/${CODE}/prices`, { items: [{ skuId: sku.Z, price: null }] })
    const stats = await must('admin', 'GET', `/api/admin/boxes/${CODE}/stats`)
    check('未定價品項', '首頁未定價品項數不算開出 0 張的 Z', stats.stats.unpricedOrderedSkuCount === 0, `目前 ${stats.stats.unpricedOrderedSkuCount}`)
    const lock2 = await api('admin', 'POST', `/api/admin/boxes/${CODE}/price-lock`, { lock: true })
    check('未定價品項', 'Z 沒價格也能定版', lock2.data?.success, lock2.data?.error ?? '')

    // ---------- 大批代為退卡：一次 120 張分批交易，全部完成 ----------
    const dTickets = await tickets(jars.D.id, saleId)
    const t0 = Date.now()
    const bulk = await api('admin', 'POST', `/api/admin/boxes/${CODE}/proxy-return`, {
        ticketIds: dTickets.map((t) => t.id),
        backfill: false,
        reason: '整合測試大批代退',
    })
    const bulkMs = Date.now() - t0
    const [dLeft] = await q(
        `SELECT count(*)::int AS n FROM order_card_tickets t JOIN orders o ON o.id = t.order_id WHERE o.sale_id = $1 AND o.user_id = $2 AND t.status = 'ACTIVE'`,
        [saleId, jars.D.id]
    )
    check('大批退卡', `一次代退 ${dTickets.length} 張全部完成`, bulk.data?.success && dLeft.n === 0, `${bulk.data?.message ?? bulk.data?.error}；剩 ${dLeft.n} 張；${(bulkMs / 1000).toFixed(1)} 秒`)

    // ---------- 員工取消自己的號碼牌：截單後只有員工能取消，紀錄要算店長代為操作 ----------
    const [adminZ] = await tickets(jars.admin.id, saleId)
    await must('admin', 'POST', `/api/tickets/${adminZ.id}/cancel`)
    const [cancelLog] = await q(`SELECT after_val->>'byAdmin' AS by FROM audit_logs WHERE sale_id = $1 AND action_type = 'TICKET_CANCEL' AND $2 = ANY(ticket_ids)`, [
        saleId,
        adminZ.id,
    ])
    check('操作紀錄', '員工截單後取消自己的號碼牌：記為店長代為操作', cancelLog?.by === 'true', `byAdmin = ${cancelLog?.by}`)

    // ---------- 頁首紅點：退卡審核後頁首紅點即時更新 ----------
    const aY = a1.find((t) => t.num === nums.Y)
    await must('A', 'POST', `/api/box/${CODE}/return-requests`, { ticketIds: [aY.id] })
    const pm = await pageAs('admin')
    await goto(pm, `/admin/returns/${CODE}`)
    const before5 = await badge(pm, `/admin/returns/${CODE}`)
    // 只有 1 張待審：畫面只有單張的「核准」（多張才有「全部核准」）
    await clickByText(pm, 'button', '核准')
    await confirmDialogs(pm)
    await sleep(2500)
    const after5 = await badge(pm, `/admin/returns/${CODE}`)
    await shot(pm, '5-after-approve')
    check('頁首紅點', '核准前退卡紅點 1', before5 === 1, `前 ${before5}`)
    check('頁首紅點', '核准後不換頁紅點就消失', after5 === 0, `後 ${after5}`)

    // ---------- 追加開盒遞補：代退不遞補 → 調低 → 追加開盒 ----------
    const bX = b1.find((t) => t.num === nums.X)
    await must('admin', 'POST', `/api/admin/boxes/${CODE}/proxy-return`, { ticketIds: [bX.id], backfill: false, reason: '整合測試：代退不遞補' })
    check('追加開盒遞補', '代退不遞補後 C 仍在排隊', (await tickets(jars.C.id, saleId)).find((t) => t.num === nums.X && !t.alloc))
    await must('admin', 'PUT', `/api/admin/boxes/${CODE}/allocation`, { items: [{ skuId: sku.X, pulledQty: 1 }], reason: '剩卡在露天賣掉' })
    const add = await must('admin', 'POST', `/api/admin/boxes/${CODE}/pulled-add`, { items: [{ skuId: sku.X, add: 1 }], requestId: key() })
    const cX = (await tickets(jars.C.id, saleId)).find((t) => t.num === nums.X)
    check('追加開盒遞補', '追加開盒後 C 的 X 配到', cX?.alloc, add.message)

    // ---------- 全退仍有帳：卡全退光但還有未結清退款 ----------
    await must('admin', 'POST', '/api/admin/adjustments', { boxCode: CODE, userId: jars.B.id, amount: 50, direction: 'REFUND', reason: '整合測試' })
    const myB = await must('B', 'GET', '/api/my/orders')
    const rowB = myB.orders.find((o) => o.box.code === CODE)
    check('全退仍有帳', '我的訂單仍列出這盒', rowB, rowB ? `張數 ${rowB.orderedQty}、待退款 ${rowB.openRefund}` : '列表沒有這盒')
    const pb = await pageAs('B')
    await goto(pb, '/orders')
    const listB = await text(pb)
    await shot(pb, '7-my-orders')
    check('全退仍有帳', '狀態顯示「卡已全部退回・有一筆退款待確認」', listB.includes('卡已全部退回・有一筆退款待確認'))

    // ---------- 結帳與改價：結帳、改價紅點、$0 剩卡補結帳 ----------
    await must('A', 'POST', `/api/box/${CODE}/checkout`, { expectedTotal: 100 })
    await goto(pm, `/admin/bills/${CODE}`)
    // 卡盒功能頁的頁首只有卡盒分頁（沒有財務紅點）：檢查改價後頁首有重新抓提醒數字（頁面載入後才開始算，頁首不會定時重抓）
    let navFetches = 0
    pm.on('request', (r) => r.url().includes('/api/admin/nav-counts') && navFetches++)
    await pm.evaluate((n) => {
        const btn = [...document.querySelectorAll('button')].find((b) => {
            if (b.textContent.trim() !== '改價') return false
            let el = b
            for (let i = 0; i < 8 && el; i++, el = el.parentElement) if (el.textContent.includes(n)) return true
            return false
        })
        btn?.click()
    }, nums.X)
    await sleep(500)
    await pm.click('input[aria-label="新價格"]', { clickCount: 3 })
    await pm.type('input[aria-label="新價格"]', '90')
    await pm.type('input[aria-label="改價原因"]', '整合測試修正')
    await clickByText(pm, 'label', '修正價格')
    await clickByText(pm, 'button', '確定改價')
    await confirmDialogs(pm)
    await sleep(2500)
    await shot(pm, '8-after-reprice')
    check('結帳與改價', '定版後修正降價：頁首重新抓提醒數字', navFetches > 0, `nav-counts 請求 ${navFetches} 次`)
    const refund = await q(`SELECT a.amount FROM order_adjustments a JOIN orders o ON o.id = a.order_id WHERE o.sale_id = $1 AND o.user_id = $2 AND a.source = 'PRICE_CHANGE'`, [saleId, jars.A.id])
    check('結帳與改價', '修正降價記一筆退款 $10', refund.length === 1 && refund[0].amount === -10, JSON.stringify(refund))
    // 定版後開群內現貨：A 結帳後買現貨 W（$0）開一張新的現貨訂單、各自結帳（沒有補結帳）
    await must('admin', 'POST', `/api/admin/boxes/${CODE}/shop`, { action: 'open', openAt: null })
    const shopPage = await must('A', 'GET', `/api/box/${CODE}`)
    await must('A', 'POST', '/api/order', { boxId, items: [{ skuId: sku.W, qty: 1 }], prices: { [sku.W]: shopPage.leftoverPrices?.[sku.W] }, submissionKey: key() })
    const [{ id: wOrder }] = await q(`SELECT o.id FROM orders o JOIN sales s ON s.id = o.sale_id WHERE s.box_id = $1 AND s.kind = 'SHOP' AND o.user_id = $2 ORDER BY o.round DESC LIMIT 1`, [boxId, jars.A.id])
    const sup = await must('A', 'POST', `/api/box/${CODE}/shop-checkout`, { orderId: wOrder, expectedTotal: 0 })
    check('結帳與改價', '$0 現貨結帳訊息', sup.message.includes('不用另外付款'), sup.message)
    // 卡盒頁：預購結束後是現貨（只列買得到的），預購配到的卡連到我的訂單；我的訂單下方列出現貨訂單
    await goto(pa, `/box/${CODE}`)
    await sleep(800)
    const shopBox = await text(pa)
    await shot(pa, '8-shop-box')
    check('群內現貨畫面', '卡盒頁顯示現貨說明與預購的卡入口', shopBox.includes('以下是現貨') && shopBox.includes('預購的卡'), shopBox.slice(0, 120))
    await goto(pa, `/orders/${CODE}`)
    await sleep(800)
    const shopMine = await text(pa)
    await shot(pa, '8-shop-orders')
    check('群內現貨畫面', '我的訂單列出現貨訂單（已結帳）', shopMine.includes('現貨訂單') && shopMine.includes('現貨 #1'), '')
    // 後台群內現貨訂單頁：A 的現貨訂單（已結帳、待確認收款）
    await goto(pm, `/admin/shop-orders/${CODE}`)
    await sleep(800)
    const shopAdmin = await text(pm)
    await shot(pm, '8-shop-admin')
    check('群內現貨畫面', '後台群內現貨訂單頁列出 A 的訂單與收款、交卡按鈕', shopAdmin.includes('現貨 #1') && shopAdmin.includes('確認收款') && shopAdmin.includes('已交卡'), shopAdmin.slice(0, 120))
    const zero = await q(`SELECT count(*)::int AS n FROM order_adjustments a JOIN orders o ON o.id = a.order_id WHERE o.sale_id = $1 AND a.amount = 0`, [saleId])
    check('結帳與改價', '沒有產生 $0 的調整帳', zero[0].n === 0)
    // 已結帳、沒有待補：底部不放固定列，頁面裡有已結帳小結（結帳時金額、待結清的退款）
    await goto(pa, `/orders/${CODE}`)
    const done = await pa.evaluate(() => ({
        t: document.body.innerText,
        bar: [...document.querySelectorAll('.fixed')].some((el) => el.textContent.includes('已結帳・')),
    }))
    await shot(pa, '8-checked-out-summary')
    check('已結帳小結', '底部沒有固定的已結帳列', !done.bar)
    check('已結帳小結', '頁面有結帳時金額與待結清的退款', done.t.includes('結帳時金額') && done.t.includes('還有退款待結清'))

    // ---------- 露天・庫存（共用池）：導出只記導出張數、不扣剩餘；露天賣出才扣；賣掉後不能調低；更正、清除導出標記 ----------
    // Y：A 退卡核准、沒人排隊 → 預購剩卡 1 張（群內與露天共用；更完整的情境見 ruten-pool.mjs）
    const rutenApi = `/api/admin/boxes/${CODE}/ruten`
    const skuStock = async (id) =>
        (await q(`SELECT ruten_listed_qty AS listed, ruten_sold_qty AS sold, ruten_qty AS ruten, ruten_exported_at AS "exportedAt" FROM card_skus WHERE id = $1`, [id]))[0]
    const exportOnce = () =>
        fetch(`${BASE_URL}${rutenApi}`, {
            method: 'POST',
            headers: { cookie: jars.admin.cookie, 'Content-Type': 'application/json' },
            body: JSON.stringify({ items: [{ skuId: sku.Y, qty: 1 }] }),
        })
    const both = await Promise.all([exportOnce(), exportOnce()])
    const exStatus = both.map((r) => r.status)
    const y1 = await skuStock(sku.Y)
    check('露天・庫存', '導出過也能再導（不再 409）：導出張數 1、留導出標記、不動已停用的在露天欄', exStatus.every((st) => st === 200) && y1.listed === 1 && !!y1.exportedAt && y1.ruten === 0, `${exStatus.join(', ')}；${JSON.stringify(y1)}`)
    const [exLogs] = await q(`SELECT count(*)::int AS n FROM audit_logs WHERE sale_id = $1 AND action_type = 'RUTEN_EXPORT'`, [saleId])
    check('露天・庫存', '每次導出各記一筆操作紀錄', exLogs.n === 2, `${exLogs.n} 筆`)
    const yItem = async () => (await must('admin', 'GET', rutenApi)).items.find((i) => i.skuId === sku.Y)
    const yv1 = await yItem()
    check('露天・庫存', '導出不扣庫存', yv1.stock.available === 1 && yv1.stock.listed === 1 && !yv1.stock.needsAdjust, JSON.stringify(yv1.stock))
    const opY = (kind, qty = 1) => must('admin', 'PATCH', rutenApi, { op: kind, skuId: sku.Y, ...(qty ? { qty } : {}) })
    await opY('sold')
    const y2 = await skuStock(sku.Y)
    check('露天・庫存', '露天賣出：已賣 +1、導出張數歸 0 並清掉導出時間', y2.sold === 1 && y2.listed === 0 && !y2.exportedAt, JSON.stringify(y2))
    const lowerY = await api('admin', 'PUT', `/api/admin/boxes/${CODE}/allocation`, { items: [{ skuId: sku.Y, pulledQty: 0, expected: 1 }], reason: '整合測試：露天賣出後調低' })
    check('露天・庫存', '露天賣出後調低開出張數擋下（收不回來）', lowerY.status === 409 && /已在露天賣出/.test(lowerY.data?.error ?? ''), lowerY.data?.error)
    const repub = await api('admin', 'POST', `/api/admin/boxes/${CODE}/allocation`, {})
    // 這盒已有人結帳，會先被「已結帳」擋下；「露天已賣」這個理由由 lib/order/republish-rules 的單元測試涵蓋
    check('露天・庫存', '露天賣出後重新公布配卡被擋下', !repub.data?.success, `HTTP ${repub.status} ${repub.data?.error ?? ''}`)
    await opY('unsell')
    const y3 = await skuStock(sku.Y)
    check('露天・庫存', '更正露天賣出：沒導出標記的品項導出張數維持 0', y3.sold === 0 && y3.listed === 0 && !y3.exportedAt, JSON.stringify(y3))
    await exportOnce()
    await opY('unlist', 0)
    const y4 = await skuStock(sku.Y)
    check('露天・庫存', '清除導出標記：導出張數歸 0、清掉導出時間', y4.listed === 0 && !y4.exportedAt, JSON.stringify(y4))

    // 扣減可以扣到開盒剩卡（記成剩卡損耗，開出張數不動）；調低開出張數的防呆把損耗算進去；操作紀錄記庫存前後與原因
    const yv2 = await yItem()
    const ded = await api('admin', 'PATCH', rutenApi, { op: 'deduct', skuId: sku.Y, qty: yv2.stock.available, reason: '損壞' })
    const [yLost] = await q(`SELECT on_hand_qty AS "onHand", leftover_lost_qty AS lost FROM card_skus WHERE id = $1`, [sku.Y])
    const [dedLog] = await q(`SELECT after_val AS a, before_val AS b FROM audit_logs WHERE sku_id = $1 AND action_type = 'INVENTORY_UPDATE' ORDER BY id DESC LIMIT 1`, [sku.Y])
    check(
        '露天・庫存',
        '扣減開盒剩卡：手上現貨 0 也能扣，記成剩卡損耗、庫存歸 0；操作紀錄有原因與庫存前後',
        ded.data?.success && ded.data.stock.available === 0 && yLost.onHand === 0 && yLost.lost === yv2.stock.available && dedLog.a.reason === '損壞' && dedLog.b.available === yv2.stock.available && dedLog.a.available === 0,
        `${ded.status} ${ded.data?.error ?? ''}；${JSON.stringify(yLost)}；${JSON.stringify(dedLog?.a)}`
    )
    const lowerLost = await api('admin', 'PUT', `/api/admin/boxes/${CODE}/allocation`, { items: [{ skuId: sku.Y, pulledQty: 0, expected: 1 }], reason: '整合測試：扣減後調低' })
    check('露天・庫存', '扣減過再調低開出張數擋下，說明已在庫存扣減過', lowerLost.status === 409 && /庫存扣減過/.test(lowerLost.data?.error ?? ''), lowerLost.data?.error)
    await q(`UPDATE card_skus SET leftover_lost_qty = 0 WHERE id = $1`, [sku.Y]) // 還原給後面的測試

    // ---------- 露天・庫存批次：整批驗證通過才寫、只記一筆紀錄；批次清除導出標記；補貨送出編號防重送 ----------
    const batchLogs = async () => (await q(`SELECT count(*)::int AS n FROM audit_logs WHERE box_id = $1 AND action_type = 'INVENTORY_BATCH'`, [boxId]))[0].n
    const handOf = async (id) => (await q(`SELECT on_hand_qty AS n FROM card_skus WHERE id = $1`, [id]))[0].n
    await exportOnce()
    const ret = await api('admin', 'PATCH', rutenApi, { op: 'unlist', items: [{ skuId: sku.Y }] })
    const y5 = await skuStock(sku.Y)
    check('露天・庫存批次', '批次清除導出標記：導出張數歸 0、清掉導出時間、記一筆批次紀錄', ret.data?.success && y5.listed === 0 && !y5.exportedAt && (await batchLogs()) === 1, `${ret.data?.message ?? ret.data?.error}；${JSON.stringify(y5)}`)
    const [x0, z0] = [await handOf(sku.X), await handOf(sku.Z)]
    const rid = `integ-${stamp}`
    const restockBody = { op: 'restock', items: [{ skuId: sku.X, qty: 2 }, { skuId: sku.Z, qty: 3 }], requestId: rid }
    const rs1 = await api('admin', 'PATCH', rutenApi, restockBody)
    const rs2 = await api('admin', 'PATCH', rutenApi, restockBody)
    check('露天・庫存批次', '批次補貨一次存好；同一送出編號重送不會加兩次', rs1.data?.success && rs2.data?.duplicate === true && (await handOf(sku.X)) === x0 + 2 && (await handOf(sku.Z)) === z0 + 3 && (await batchLogs()) === 2, `${rs1.data?.message}／${rs2.data?.message}`)
    const dupSku = await api('admin', 'PATCH', rutenApi, { op: 'restock', items: [{ skuId: sku.X, qty: 1 }, { skuId: sku.X, qty: 1 }], requestId: `${rid}-dup` })
    const foreign = await api('admin', 'PATCH', rutenApi, { op: 'restock', items: [{ skuId: sku.X, qty: 1 }, { skuId: 2147483000, qty: 1 }], requestId: `${rid}-bad` })
    const noRid = await api('admin', 'PATCH', rutenApi, { op: 'restock', items: [{ skuId: sku.X, qty: 1 }] })
    check('露天・庫存批次', '重複品項 400、有一項不屬於此卡盒整批不存、補貨沒帶送出編號 400', dupSku.status === 400 && foreign.status === 409 && noRid.status === 400 && (await handOf(sku.X)) === x0 + 2, `${dupSku.status}／${foreign.status} ${foreign.data?.error ?? ''}／${noRid.status}`)
    // 收回：補的扣掉、Y 再導出 1 張給下面封存後的測試
    await must('admin', 'PATCH', rutenApi, { op: 'deduct', skuId: sku.X, qty: 2 })
    await must('admin', 'PATCH', rutenApi, { op: 'deduct', skuId: sku.Z, qty: 3 })
    await exportOnce()
    const dup = await api('admin', 'PUT', `/api/admin/boxes/${CODE}/prices`, { items: [{ skuId: sku.X, price: 100 }, { skuId: sku.X, price: 1 }] })
    check('防呆', '同一個品項重複出現時擋下', dup.status === 400, dup.data?.error)

    // ---------- 封存與準備中：已封存、準備中 ----------
    const links = await must('admin', 'POST', `/api/admin/boxes/${CODE}/pick-links`, { groups: 1 })
    const token = (links.links ?? links.groups ?? [])[0]?.token ?? (await q(`SELECT token FROM pick_links WHERE sale_id = $1 LIMIT 1`, [saleId]))[0]?.token
    // 分卡頁：勾完成後底部有「復原」，按下就改回沒完成
    await goto(pa, `/pick/${token}`)
    await pa.click('input[type=checkbox][aria-label^="標記第"]')
    await sleep(300)
    const toast = await text(pa)
    await shot(pa, '9-pick-undo')
    await pa.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '復原')?.click())
    await sleep(300)
    const undone = await pa.evaluate(() => !document.querySelector('input[type=checkbox][aria-label^="標記第"]').checked)
    check('分卡頁', '勾完成後出現復原，按下改回沒完成', toast.includes('已完成') && toast.includes('復原') && undone)
    // 深色模式下復原條看得清楚：開深色、再勾一次，量「復原」字色與復原條底色的對比
    await pa.evaluate(() => localStorage.setItem('player-dark-mode', '1'))
    await goto(pa, `/pick/${token}`)
    await pa.click('input[type=checkbox][aria-label^="標記第"]')
    await sleep(300)
    const undoContrast = await pa.evaluate(() => {
        const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '復原')
        if (!btn) return null
        const rgb = (c) => c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number)
        const lum = ([r, g, b]) => {
            const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
            return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
        }
        const fg = lum(rgb(getComputedStyle(btn).color))
        const bg = lum(rgb(getComputedStyle(btn.parentElement).backgroundColor))
        return Math.round((((Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)) * 100)) / 100
    })
    await shot(pa, '9-pick-undo-dark')
    await pa.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '復原')?.click())
    await pa.evaluate(() => localStorage.removeItem('player-dark-mode'))
    check('分卡頁', '深色模式下「復原」對比至少 4.5:1', undoContrast !== null && undoContrast >= 4.5, `${undoContrast}:1`)
    const arch = await api('admin', 'POST', `/api/admin/boxes/${CODE}/archive`, { archive: true })
    check('封存與準備中', '封存成功', arch.data?.success, arch.data?.error ?? '')
    const unlock = await api('admin', 'POST', `/api/admin/boxes/${CODE}/price-lock`, { lock: false })
    check('封存與準備中', '已封存不能解除定版', !unlock.data?.success && /已封存/.test(unlock.data?.error ?? ''), unlock.data?.error)
    const relink = await api('admin', 'POST', `/api/admin/boxes/${CODE}/pick-links`, { groups: 1 })
    check('封存與準備中', '已封存不能重新產生分卡連結', !relink.data?.success && /已封存/.test(relink.data?.error ?? ''), relink.data?.error)
    // 預購封存後，庫存照樣能操作（剩卡、現貨還在店長手上）
    const archOp = await api('admin', 'PATCH', rutenApi, { op: 'unlist', skuId: sku.Y })
    check('封存與準備中', '封存後還能清除導出標記', archOp.data?.success && (await skuStock(sku.Y)).listed === 0, archOp.data?.error ?? '')
    const old = await fetch(`${BASE_URL}/api/pick/${token}`)
    check('封存與準備中', '舊的分卡連結仍可使用', old.status === 200, `HTTP ${old.status}`)
    await goto(pm, `/admin/bills/${CODE}`)
    const billsArch = await text(pm)
    await shot(pm, '9-archived-bills')
    check('封存與準備中', '定價頁顯示「這盒已封存，要改價請先取消封存」', billsArch.includes('這盒已封存，要改價請先取消封存'))

    await must('admin', 'POST', '/api/admin/boxes', { code: DRAFT, name: `整合測試準備中 ${DRAFT}`, releaseDate: new Date().toISOString() })
    await must('admin', 'POST', `/api/admin/boxes/${DRAFT}/cards`, { cardNumber: `${DRAFT}-001`, name: '卡D', rarities: ['R'] })
    const [dsku] = await q(`SELECT s.id FROM card_skus s JOIN cards c ON c.id = s.card_id JOIN boxes b ON b.id = c.box_id WHERE b.code = $1`, [DRAFT])
    await must('admin', 'POST', `/api/admin/boxes/${DRAFT}/sales`, {
        kind: 'PREORDER',
        openAt: new Date(Date.now() - 60_000).toISOString(),
        closeAt: new Date(Date.now() + 120_000).toISOString(),
        skuIds: [dsku.id],
        publish: false,
    })
    await must('admin', 'PATCH', `/api/admin/boxes/${DRAFT}`, { closeNow: true })
    const dl = await api('admin', 'POST', `/api/admin/boxes/${DRAFT}/price-lock`, { lock: true })
    check('封存與準備中', '準備中（已過截單時間）不能定版', !dl.data?.success && /還沒公開/.test(dl.data?.error ?? ''), dl.data?.error)
    await goto(pm, `/admin/bills/${DRAFT}`)
    await shot(pm, '9-draft-bills')
    check('封存與準備中', '準備中定價頁顯示原因', (await text(pm)).includes('這盒還沒公開給群友，不能定版'))

    // ---------- 帳務、配卡、權限不變量（純 API，另一盒 ZRULxxxx，見 rules.mjs） ----------
    RULES = await runRules({ api, must, q, check, login, jars, key, sleep, stamp })

    // ---------- 停用會員（純 API，另一盒 ZDISxxxx，見 disable.mjs） ----------
    DISABLE = await runDisable({ api, must, q, check, login, jars, key, sleep, stamp })

    // ---------- 多人同時編輯、我的訂單範圍（純 API，另一盒 ZCONxxxx，見 concurrency.mjs） ----------
    CONCURRENCY = await runConcurrency({ api, must, q, check, login, jars, key, sleep, stamp })

    // ---------- 個資最小揭露與每日清除（純 API，另一盒 ZPRVxxxx，見 privacy.mjs） ----------
    PRIVACY = await runPrivacy({ api, must, q, check, login, jars, key, stamp })

    // ---------- 重新匯入不加回稀有度、勾選範圍批次改名／刪除稀有度（純 API，另一盒 ZRARxxxx，見 rarity.mjs） ----------
    RARITY = await runRarity({ api, must, q, check, key, stamp })
// ---------- 群內現貨後台（另一盒 ZSHPxxxx，見 shop.mjs） ----------
SHOP = await runShop({ api, must, q, check, jars, key, stamp })

    // ---------- 群內現貨補充：封存盒、交卡後再買、調低連動與併發、逾期（另兩盒 ZSHX、ZSHZ，見 shop-extra.mjs） ----------
    SHOP_EXTRA = await runShopExtra({ api, must, q, check, jars, key, sleep, stamp })

    // ---------- 確認收款、代結帳、調低張數要不要填原因（純 API，另一盒 ZPAYxxxx，見 payment.mjs） ----------
    PAYMENT = await runPayment({ api, must, q, check, login, jars, key, sleep, stamp })

    // ---------- 強制刪除型錄（測試資料；純 API，另四盒 ZFDL、ZFDM、ZFDN、ZFDP，見 force-delete.mjs） ----------
    FORCE_DELETE = await runForceDelete({ api, must, q, check, jars, key, sleep, stamp, pm, goto, shot, text })

    // ---------- 露天・庫存共用池（純 API，另一盒 ZRPL，見 ruten-pool.mjs） ----------
    RUTEN_POOL = await runRutenPool({ api, must, q, check, jars, key, stamp })

    // ---------- 整盒預購：開團、隱私、喊單、砍單配盒、遞補、停用、結帳、財務（純 API，另一盒 ZBOX，見 box-preorder.mjs） ----------
    BOX_PREORDER = await runBoxPreorder({ api, must, q, check, login, jars, stamp })
} catch (e) {
    check('!', '腳本中斷', false, e.message)
} finally {
    fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({ CODE, DRAFT, RULES, DISABLE, CONCURRENCY, PRIVACY, RARITY, SHOP, SHOP_EXTRA, PAYMENT, FORCE_DELETE, RUTEN_POOL, BOX_PREORDER, results }, null, 2))
    const fail = results.filter((r) => !r.ok).length
    console.log(`\n共 ${results.length} 項，失敗 ${fail} 項；截圖在 ${outDir}`)
    await browser.close()
    await db.end()
    // 有失敗就回非 0，CI 才會亮紅燈
    process.exitCode = fail ? 1 : 0
}
