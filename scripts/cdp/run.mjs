// CDP 巡檢：用本機 Chrome 走一遍群友頁（含深色模式對比度）、後台常用頁、露天頁的照片上傳與導出，產出精簡報告與截圖
// 與 npm run integration 分工：這裡只看畫面（溢出、錯誤、對比度、小按鈕），互動流程與資料正確性交給整合測試
// 用法：先 npx next dev -p 3100，再 npm run cdp [-- --box ZCODE] [--headful]
// 安全閥（見 safety.mjs）：只打 localhost:3100、.env 資料庫不能等於正式站／朋友站、只碰 Z 開頭的測試卡盒
// 網路隔離：非本機請求一律擋下；R2 的 PUT 回假的 200、讀圖回固定小圖，不會真的上傳或下載 R2
// 已知不驗：照片上傳後伺服器向 R2 確認檔案存在（PUT /api/admin/skus/[id]/ruten-image）由腳本攔下回成功，不寫資料庫
// 副作用：導出露天會寫操作紀錄（測試庫、Z 開頭卡盒）；導出的品項最後會清除導出標記
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import iconv from 'iconv-lite'
import { unzipSync } from 'fflate'
import { BASE_URL, checkSafety, checkDevServer, isLocalUrl, isR2Host } from './safety.mjs'
import { CDP_COST } from '../integration/box-preorder.mjs'

const args = process.argv.slice(2)
const argBox = args.includes('--box') ? args[args.indexOf('--box') + 1] : null
const argSale = args.includes('--sale') ? args[args.indexOf('--sale') + 1] : null
const headful = args.includes('--headful')
const VIEWPORTS = [
    { name: 'mobile', width: 375, height: 812, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
    { name: 'desktop', width: 1280, height: 800 },
]

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
const outDir = path.resolve('artifacts', 'cdp-report', stamp)
const dlDir = path.join(outDir, 'downloads')
fs.mkdirSync(dlDir, { recursive: true })

const checks = [] // { name, status: PASS|FAIL|SKIP|KNOWN, note }
const apiErrors = [] // { method, path, status }
const consoleErrors = [] // { where, text }
const blocked = new Set() // 被擋下的非本機網域
const dialogs = [] // 導出時自動處理的對話框
const colorIssues = [] // { where, level: 高風險|提示, ratio, text, fg, bg }
const smallTargets = [] // { where, text, w, h }
const coverage = [] // { area, label, status: 已巡|略過, reason }
const cover = (area, label, status, reason = '') => coverage.push({ area, label, status, reason })
let where = '啟動'
// 精準豁免：只在「我的訂單：無對外單卡預購的防呆」檢查期間，豁免這一盒 GET /api/my/orders/<盒> 的 404（API 與對應的主控台訊息）
let guard = null // { path, hits: [status...] }
const add = (name, status, note = '') => checks.push({ name, status, note })
const short = (s, n = 120) => String(s).replace(/\s+/g, ' ').slice(0, n)

function findChrome() {
    const candidates = [
        process.env.CHROME_PATH,
        path.join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/usr/bin/google-chrome',
    ]
    const found = candidates.find((p) => p && fs.existsSync(p))
    if (!found) throw new Error('找不到 Chrome／Edge，請設定 CHROME_PATH')
    return found
}

// ---- 網路：攔截與記錄 ----
const net = { r2Puts: [], r2Gets: 0, confirmMocked: [], exportReq: null, exportRes: null }
let fixture = null // 固定小圖（PNG），讀 R2 的圖與上傳選檔都用它
let fixturePath = null

function corsHeaders() {
    return {
        'Access-Control-Allow-Origin': BASE_URL,
        'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
        'Access-Control-Allow-Headers': '*',
    }
}

function wireNetwork(page, r2Hosts) {
    page.on('request', (req) => {
        const url = req.url()
        if (url.startsWith('data:') || url.startsWith('blob:')) return req.continue()
        const u = new URL(url)
        if (isLocalUrl(url)) {
            // 已知不驗：上傳後的伺服器確認（會向 R2 查檔案）改由腳本回成功，不寫資料庫
            if (req.method() === 'PUT' && /^\/api\/admin\/skus\/\d+\/ruten-image$/.test(u.pathname)) {
                let imageUrl = null
                try {
                    imageUrl = JSON.parse(req.postData() ?? '{}').imageUrl ?? null
                } catch {}
                net.confirmMocked.push(u.pathname)
                return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, imageUrl }) })
            }
            return req.continue()
        }
        if (isR2Host(u.hostname, r2Hosts)) {
            if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: corsHeaders(), body: '' })
            if (req.method() === 'PUT') {
                const h = req.headers()
                net.r2Puts.push({ host: u.hostname, contentType: h['content-type'] ?? '', signed: u.searchParams.has('X-Amz-Signature') })
                return req.respond({ status: 200, headers: corsHeaders(), body: '' })
            }
            net.r2Gets++
            return req.respond({ status: 200, headers: corsHeaders(), contentType: 'image/png', body: fixture ?? Buffer.alloc(0) })
        }
        blocked.add(u.hostname)
        return req.abort('blockedbyclient')
    })
    page.on('response', async (res) => {
        const req = res.request()
        if (!isLocalUrl(res.url())) return
        const u = new URL(res.url())
        if (guard && req.method() === 'GET' && u.pathname === guard.path) {
            guard.hits.push(res.status())
            if (res.status() === 404) return
        }
        if (u.pathname.startsWith('/api/') && res.status() >= 400) apiErrors.push({ where, method: req.method(), path: u.pathname, status: res.status() })
        if (req.method() === 'POST' && /^\/api\/admin\/boxes\/[^/]+\/ruten$/.test(u.pathname)) {
            net.exportReq = JSON.parse(req.postData() ?? '{}')
            net.exportRes = { status: res.status(), contentType: res.headers()['content-type'] ?? '' }
        }
    })
    page.on('console', (m) => {
        if (m.type() !== 'error') return
        const text = m.text()
        if (/ERR_BLOCKED_BY_CLIENT/.test(text)) return // 被腳本擋下的外部請求，另外列在「擋下的網域」
        // 主控台的 404 訊息不帶網址：用訊息來源網址比對，只豁免防呆檢查那一支請求
        if (guard && /\b404\b/.test(text)) {
            const src = m.location()?.url ?? ''
            if (src && isLocalUrl(src) && new URL(src).pathname === guard.path) return
        }
        consoleErrors.push({ where, text: short(text, 160) })
    })
    page.on('pageerror', (e) => consoleErrors.push({ where, text: short(`[pageerror] ${e.message}`, 160) }))
}

// ---- 工具 ----
async function goto(page, p) {
    // dev 站有常駐連線（HMR），不等 networkidle；載入後再等網路短暫靜止（第一次編譯可能較久）
    // 載入被中斷（dev 站編譯完整頁重載）時重試一次
    try {
        await page.goto(BASE_URL + p, { waitUntil: 'load', timeout: 180000 })
    } catch (e) {
        if (!/ERR_ABORTED|detached|destroyed/i.test(e.message)) throw e
        await page.goto(BASE_URL + p, { waitUntil: 'load', timeout: 180000 })
    }
    await page.waitForNetworkIdle({ idleTime: 800, timeout: 20000 }).catch(() => {})
}

async function shot(page, name) {
    const file = `${name}.png`
    await page.screenshot({ path: path.join(outDir, file), fullPage: false })
    return file
}

// 測試登入：腳本直接打 API（只打 localhost），再把 session cookie 放進瀏覽器；不經過頁面，避免頁面跳轉打斷
async function login(page, nickname, role, passcode) {
    const res = await fetch(`${BASE_URL}/api/auth/test-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname, role, passcode }),
    })
    const data = await res.json().catch(() => null)
    if (res.status !== 200 || !data?.success) throw new Error(`測試登入失敗（${role}）：HTTP ${res.status} ${data?.error ?? ''}`)
    const cookies = res.headers.getSetCookie().map((c) => {
        const [pair] = c.split(';')
        const i = pair.indexOf('=')
        return { name: pair.slice(0, i).trim(), value: pair.slice(i + 1).trim(), url: BASE_URL }
    })
    if (!cookies.length) throw new Error('測試登入沒有回傳 cookie')
    sessionCookie = cookies.map((c) => `${c.name}=${c.value}`).join('; ')
    await page.setCookie(...cookies)
    await goto(page, '/help')
}

// 讀 API（腳本端帶目前的登入 cookie，只打 localhost）
let sessionCookie = ''
async function getJson(_page, p) {
    const res = await fetch(BASE_URL + p, { headers: { cookie: sessionCookie } })
    return { status: res.status, data: await res.json().catch(() => null) }
}

// 頁面巡檢：橫向溢出、截圖；主控台與 API 錯誤由監聽器記錄
async function inspectPage(page, label, p, vp) {
    where = `${label}@${vp.name}`
    const before = { api: apiErrors.length, con: consoleErrors.length }
    try {
        await goto(page, p)
    } catch (e) {
        return add(`${label}（${vp.name}）`, 'FAIL', `載入失敗：${short(e.message, 80)}`)
    }
    // dev 站第一次編譯常會整頁重新載入：遇到執行環境被換掉就等它載完再量一次
    const measure = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    let overflow
    for (let tries = 0; ; tries++) {
        try {
            overflow = await measure()
            break
        } catch (e) {
            if (tries >= 4) return add(`${label}（${vp.name}）`, 'FAIL', `頁面一直跳轉：${short(e.message, 60)}（停在 ${page.url()}）`)
            await new Promise((r) => setTimeout(r, 1500))
            await page.waitForNetworkIdle({ idleTime: 800, timeout: 20000 }).catch(() => {})
        }
    }
    const landed = new URL(page.url()).pathname + new URL(page.url()).search
    const file = await shot(page, `${label}-${vp.name}`)
    const problems = []
    if (overflow > 1) problems.push(`橫向溢出 ${overflow}px`)
    if (landed !== p.split('#')[0]) problems.push(`被導到 ${landed}`)
    if (apiErrors.length > before.api) problems.push(`API 錯誤 ${apiErrors.length - before.api} 筆`)
    if (consoleErrors.length > before.con) problems.push(`主控台錯誤 ${consoleErrors.length - before.con} 筆`)
    add(`${label}（${vp.name}）`, problems.length ? 'FAIL' : 'PASS', problems.length ? `${problems.join('、')}｜${file}` : file)
}

// ---- 深色模式對比度（只跑手機尺寸；色票與寬度無關） ----
// 文字色對「實際看到的背景」：背景常是透明的，沿著上層一路合成（最底當白色）；顏色字串交給 canvas 轉成 RGB（oklch 等格式也能算）
// 排除：看不見的（隱藏、sr-only、寬高很小）、停用或半透明的（disabled:opacity-40 本來就淡）、壓在圖片／漸層上的（算不出背景）
// 分級：< 2.5 高風險（這次壞掉的都在 1.1～2.1）、2.5～3 提示（次要灰字常落在這區，不算失敗）
async function auditColors(page) {
    return page.evaluate(() => {
        const cv = document.createElement('canvas')
        cv.width = cv.height = 1
        const ctx = cv.getContext('2d', { willReadFrequently: true })
        const cache = new Map()
        const rgba = (c) => {
            if (cache.has(c)) return cache.get(c)
            ctx.clearRect(0, 0, 1, 1)
            ctx.fillStyle = '#000'
            ctx.fillStyle = c
            ctx.fillRect(0, 0, 1, 1)
            const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
            const v = { r, g, b, a: a / 255 }
            cache.set(c, v)
            return v
        }
        const over = (top, base) => ({
            r: top.r * top.a + base.r * (1 - top.a),
            g: top.g * top.a + base.g * (1 - top.a),
            b: top.b * top.a + base.b * (1 - top.a),
            a: 1,
        })
        const lum = ({ r, g, b }) => {
            const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
            return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
        }
        const hex = ({ r, g, b }) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
        const out = []
        const seen = new Set()
        for (const el of document.body.querySelectorAll('*')) {
            if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'svg', 'PATH', 'path'].includes(el.tagName)) continue
            const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(' ').trim()
            if (!own || !/[\p{L}\p{N}]/u.test(own)) continue
            const rect = el.getBoundingClientRect()
            if (rect.width < 4 || rect.height < 4) continue
            const cs = getComputedStyle(el)
            if (cs.visibility !== 'visible' || cs.display === 'none') continue
            if (el.closest('button:disabled, fieldset:disabled, [aria-disabled="true"], input:disabled')) continue
            // 背景：由自己往上收集，遇到圖片／漸層就不判；任何一層半透明（opacity < 1）就不判
            const layers = []
            let skip = false
            for (let n = el; n; n = n.parentElement) {
                const ns = getComputedStyle(n)
                if (ns.backgroundImage !== 'none' || Number(ns.opacity) < 1) {
                    skip = true
                    break
                }
                const bg = rgba(ns.backgroundColor)
                if (bg.a > 0) layers.push(bg)
                if (bg.a >= 1) break
            }
            if (skip) continue
            let bg = { r: 255, g: 255, b: 255, a: 1 }
            for (const l of layers.reverse()) bg = over(l, bg)
            const fgRaw = rgba(cs.color)
            if (fgRaw.a === 0) continue
            const fg = over(fgRaw, bg)
            const [l1, l2] = [lum(fg), lum(bg)].sort((a, b) => b - a)
            const ratio = (l1 + 0.05) / (l2 + 0.05)
            if (ratio >= 3) continue
            const text = own.slice(0, 30)
            const key = `${text}|${hex(fg)}|${hex(bg)}`
            if (seen.has(key)) continue
            seen.add(key)
            const level = ratio < 2.5 ? '高風險' : '提示'
            if (level === '高風險') el.style.outline = '3px solid #ff00ff'
            out.push({ level, ratio: Math.round(ratio * 100) / 100, text, fg: hex(fg), bg: hex(bg) })
        }
        return out
    })
}

// ---- 手機小按鈕（只列報告參考，不算失敗）：按鈕、role=button、非行內的連結，寬高較小的一邊 < 32px ----
async function auditTapTargets(page) {
    return page.evaluate(() => {
        const out = []
        const seen = new Set()
        for (const el of document.querySelectorAll('button, [role="button"], a[href]')) {
            if (el.matches(':disabled, [aria-disabled="true"]')) continue
            const cs = getComputedStyle(el)
            if (cs.visibility !== 'visible' || cs.display === 'none') continue
            if (el.tagName === 'A' && cs.display === 'inline') continue
            const r = el.getBoundingClientRect()
            if (r.width < 2 || r.height < 2) continue
            if (Math.min(r.width, r.height) >= 32) continue
            const text = (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 24) || '（無文字）'
            const key = `${text}|${Math.round(r.width)}x${Math.round(r.height)}`
            if (seen.has(key)) continue
            seen.add(key)
            out.push({ text, w: Math.round(r.width), h: Math.round(r.height) })
        }
        return out
    })
}

// 手機頁面巡檢後，順手量小按鈕
async function inspectMobile(page, label, p) {
    await inspectPage(page, label, p, VIEWPORTS[0])
    const list = await auditTapTargets(page).catch(() => [])
    for (const t of list) smallTargets.push({ where: label, ...t })
}

// 深色模式巡檢一頁：一般巡檢＋對比度；有高風險就框起來另存一張整頁截圖，項目算失敗
async function inspectDark(page, label, p) {
    const name = `${label}（深色）`
    await inspectPage(page, name, p, VIEWPORTS[0])
    const dark = await page
        .waitForFunction(() => document.documentElement.classList.contains('player-dark'), { timeout: 10000 })
        .then(() => true)
        .catch(() => false)
    if (!dark) return add(`${name} 對比度`, 'FAIL', '頁面沒有套上深色模式（player-dark）')
    await recordColors(page, name)
}

async function recordColors(page, name) {
    const list = await auditColors(page).catch((e) => (add(`${name} 對比度`, 'FAIL', `量測中斷：${short(e.message, 60)}`), null))
    if (!list) return
    for (const c of list) colorIssues.push({ where: name, ...c })
    const high = list.filter((c) => c.level === '高風險')
    const warn = list.length - high.length
    if (high.length) {
        const file = `${name}-對比度.png`
        await page.screenshot({ path: path.join(outDir, file), fullPage: true })
        add(`${name} 對比度`, 'FAIL', `高風險 ${high.length} 處（洋紅框）：${high.slice(0, 3).map((c) => `「${c.text}」${c.ratio}:1`).join('、')}｜${file}`)
    } else add(`${name} 對比度`, 'PASS', warn ? `提示 ${warn} 處（2.5～3:1，見下方清單）` : '全部 ≥ 3:1')
}

// 分卡頁復原條（深色）：勾第一位完成 → 量對比 → 按復原改回；勾選只存在這台的本機儲存，不動伺服器資料
async function checkPickUndo(page) {
    const name = '分卡頁復原條（深色）'
    where = name
    try {
        const box = await page.$('input[type=checkbox][aria-label^="標記第"]')
        if (!box) return add(name, 'SKIP', '這組沒有群友')
        if (await box.evaluate((el) => el.checked)) return add(name, 'SKIP', '第一位已經勾完成（不動既有勾選）')
        await box.click()
        const shown = await page
            .waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '復原'), { timeout: 3000 })
            .then(() => true)
            .catch(() => false)
        if (!shown) return add(name, 'FAIL', '勾完成後沒有出現「復原」')
        await recordColors(page, name)
        await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '復原')?.click())
        await new Promise((r) => setTimeout(r, 300))
        const undone = await box.evaluate((el) => !el.checked)
        add(`${name}：按復原改回`, undone ? 'PASS' : 'FAIL', undone ? '' : '按復原後仍是已完成（請手動取消勾選）')
    } catch (e) {
        add(name, 'FAIL', `檢查中斷：${short(e.message, 80)}`)
    }
}

async function setViewport(page, vp) {
    await page.setViewport({ width: vp.width, height: vp.height, isMobile: !!vp.isMobile, hasTouch: !!vp.hasTouch, deviceScaleFactor: vp.deviceScaleFactor ?? 1 })
}

// 找 Z 開頭測試卡盒的露天頁：優先「有剩卡又有價格、沒結束」可導出的；沒有就退而求其次找沒結束、有品項的（只測上傳）
// 一盒一份庫存：只看現在的露天・庫存（不帶 sale）
async function pickBox(page) {
    const ruten = async (code, sale) => {
        const r = await getJson(page, `/api/admin/boxes/${encodeURIComponent(code)}/ruten${sale ? `?sale=${sale}` : ''}`)
        if (!r.data?.success || r.data.box?.history) return null
        const items = r.data.items ?? []
        if (!items.length) return null
        // 可導出（預設勾選）：有剩、沒導出過（導出過的預設不勾）、有價格
        return { code, sale, exportable: items.some((i) => i.qty > 0 && !i.exportedAt && (i.groupPrice !== null || i.rutenPrice !== null)) }
    }
    if (argBox) {
        if (!/^Z/i.test(argBox)) throw new Error('--box 只接受 Z 開頭的測試卡盒')
        return (await ruten(argBox.toUpperCase(), argSale)) ?? { code: argBox.toUpperCase(), sale: argSale, exportable: false, unusable: true }
    }
    const list = await getJson(page, '/api/admin/boxes')
    let fallback = null
    for (const b of (list.data?.boxes ?? []).filter((b) => /^Z/.test(b.code)).slice(0, 30)) {
        // 露天・庫存一盒一頁（?sale= 只剩已結束的舊露天上架，只能看）
        for (const sale of [null]) {
            const hit = await ruten(b.code, sale)
            if (hit?.exportable) return hit
            fallback ??= hit
        }
    }
    return fallback ?? (list.data?.boxes ?? []).filter((b) => /^Z/.test(b.code)).map((b) => ({ code: b.code, sale: null, exportable: false, unusable: true }))[0] ?? null
}

// 「我的訂單」API 只看單卡預購（PREORDER）：沒有、或還是草稿就回 404「找不到此卡盒」；已封存仍算對外
const hasLivePreorder = (b) => (b?.sales ?? []).some((s) => s.kind === 'PREORDER' && s.status !== 'DRAFT')

// 整盒預購：整合測試留下的 ZBXL（喊單中、同時開單卡預購）、ZBXP（已公布到貨、CDP 群友配到沒結帳、另有專屬價訂單），還沒結束的才用
const liveBoxPreorder = (b) => (b?.sales ?? []).some((s) => s.kind === 'BOX_PREORDER' && s.status !== 'DRAFT' && s.status !== 'ARCHIVED')

// 畫面內容檢查：等到該出現的字都出現（資料是載入後才抓），且不該出現的字沒有出現
// tab：先點這個分頁（例如財務頁的「各卡盒」；預設分頁看不到要檢查的區塊時，不點就等於沒驗）
async function checkText(page, name, p, needles, forbidden = [], tab = null) {
    try {
        await goto(page, p)
        if (tab) {
            const clicked = await page
                .waitForFunction(
                    (t) => {
                        const b = [...document.querySelectorAll('[role="tab"]')].find((e) => e.textContent.includes(t))
                        if (b) b.click()
                        return !!b && b.getAttribute('aria-selected') === 'true'
                    },
                    { timeout: 30000 },
                    tab
                )
                .then(() => true)
                .catch(() => false)
            if (!clicked) return add(name, 'FAIL', `找不到或點不到「${tab}」分頁`)
            await page.waitForNetworkIdle({ idleTime: 800, timeout: 20000 }).catch(() => {})
        }
        const ok = await page
            .waitForFunction((n) => n.every((s) => document.body.innerText.includes(s)), { timeout: 30000 }, needles)
            .then(() => true)
            .catch(() => false)
        const text = await page.evaluate(() => document.body.innerText)
        const missing = needles.filter((s) => !text.includes(s))
        const leaked = forbidden.filter((s) => text.includes(s))
        if (ok && leaked.length === 0) add(name, 'PASS', p)
        else add(name, 'FAIL', [missing.length ? `沒看到「${missing.join('」「')}」` : '', leaked.length ? `不該出現「${leaked.join('」「')}」` : ''].filter(Boolean).join('、'))
    } catch (e) {
        add(name, 'FAIL', `載入失敗：${short(e.message, 80)}`)
    }
}

// 我的訂單：無對外單卡預購的防呆（要以群友身分呼叫）
// 通過條件：這支 API 回 404（沒有任何 200），且畫面有回到我的訂單的連結、沒有訂單內容（不看提示文字）
async function checkOrdersGuard(page, code) {
    const name = `我的訂單：無對外單卡預購的防呆（${code}）`
    where = '我的訂單防呆'
    guard = { path: `/api/my/orders/${code}`, hits: [] }
    const before = { api: apiErrors.length, con: consoleErrors.length }
    try {
        await setViewport(page, VIEWPORTS[0])
        await goto(page, `/orders/${code}`)
        await page.waitForFunction(() => !!document.body && !document.body.innerText.includes('載入訂單中'), { timeout: 30000 }).catch(() => {})
        const screen = await page.evaluate((code) => {
            const back = document.querySelector('a[href="/orders"]')
            const box = back?.parentElement
            return {
                back: !!back,
                // 防呆畫面只有提示＋返回連結；有訂單內容時會出現卡盒代號、按鈕等
                bare: !!box && box.children.length <= 2 && !box.querySelector('button, img, ul, table'),
                showsCode: document.body.innerText.includes(code),
            }
        }, code)
        const file = await shot(page, '我的訂單-防呆')
        const problems = []
        if (!guard.hits.includes(404)) problems.push(`沒有擋下（API ${guard.hits.join('/') || '沒呼叫'}）`)
        if (guard.hits.some((st) => st !== 404)) problems.push(`API 回了非 404：${guard.hits.join('/')}`)
        if (!screen.back) problems.push('缺少回到我的訂單的連結')
        if (!screen.bare || screen.showsCode) problems.push('畫面出現訂單內容')
        if (apiErrors.length > before.api) problems.push(`其他 API 錯誤 ${apiErrors.length - before.api} 筆`)
        if (consoleErrors.length > before.con) problems.push(`其他主控台錯誤 ${consoleErrors.length - before.con} 筆`)
        add(name, problems.length ? 'FAIL' : 'PASS', `${problems.join('、') || '404 已擋下、畫面為防呆提示'}｜這盒群友訂單頁的正常顯示本次未驗證｜${file}`)
    } catch (e) {
        add(name, 'FAIL', `檢查中斷：${short(e.message, 80)}`)
    } finally {
        guard = null
    }
}

// ---- 露天：照片上傳（方案 b：只驗拿上傳網址＋PUT） ----
async function testUpload(page) {
    where = '露天照片上傳'
    const btn = await page.$('button[aria-label$="拍實卡照或選圖"]:not([disabled])')
    if (!btn) return add('照片上傳：拿上傳網址＋PUT', 'SKIP', '沒有還沒拍實卡照的品項')
    const label = (await btn.evaluate((b) => b.getAttribute('aria-label'))).replace(/ 拍實卡照或選圖$/, '')
    const signP = page.waitForResponse((r) => r.request().method() === 'POST' && /\/ruten-image$/.test(r.url()), { timeout: 60000 })
    const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 10000 }), btn.click()])
    await chooser.accept([fixturePath])
    const sign = await signP
    const signData = await sign.json().catch(() => null)
    const okSign = sign.status() === 200 && signData?.success && typeof signData.uploadUrl === 'string'
    await page.waitForFunction((l) => !!document.querySelector(`button[aria-label="${l} 管理實卡照"]`) || !!document.querySelector('[role=dialog] #app-dialog-message'), { timeout: 30000 }, label).catch(() => {})
    const failMsg = await page.evaluate(() => document.querySelector('[role=dialog] #app-dialog-message')?.textContent ?? '')
    const put = net.r2Puts.at(-1)
    const problems = []
    if (!okSign) problems.push(`拿上傳網址失敗 HTTP ${sign.status()}`)
    if (!put) problems.push('沒有送出 R2 PUT')
    else if (!put.signed) problems.push('PUT 網址沒有簽章')
    else if (!/image\/jpeg/.test(put.contentType)) problems.push(`PUT Content-Type 是 ${put.contentType}`)
    if (failMsg) problems.push(`畫面提示：${short(failMsg, 60)}`)
    const file = await shot(page, 'ruten-upload')
    add('照片上傳：拿上傳網址＋PUT', problems.length ? 'FAIL' : 'PASS', `${label}｜${problems.join('、') || '已壓成 JPEG 並送出預簽 PUT'}｜${file}`)
    add('照片上傳：伺服器向 R2 確認檔案存在', 'KNOWN', 'MVP 已知不驗（腳本攔下回成功、不寫資料庫）；之後用測試 bucket（方案 a）或整合測試補')
    if (failMsg) await page.evaluate(() => document.querySelector('[role=dialog] button:last-of-type')?.click())
}

// ---- 露天：導出 CSV＋ZIP ----
// 自動處理導出途中的對話框：一律選「不改狀態」的路（兩邊都賣、略過沒價格的、照目前版本）；遇到紅色危險確認就取消並中止
async function handleDialogs(page) {
    return page.evaluate(() => {
        const btns = [...document.querySelectorAll('button')]
        const byText = (t) => btns.find((b) => b.textContent.trim().startsWith(t))
        const both = byText('兩邊都賣')
        if (both) return both.click(), 'choice：兩邊都賣，直接導出'
        const skip = byText('略過這')
        if (skip) return skip.click(), `沒價格：${skip.textContent.trim()}`
        const msg = (el) => el.querySelector('#app-dialog-message')?.textContent?.trim() ?? ''
        const ask = document.querySelector('[role=alertdialog]')
        if (ask) {
            const bs = ask.querySelectorAll('button')
            const confirm = bs[bs.length - 1]
            if (confirm.className.includes('bg-red')) return bs[0].click(), `DANGER：${msg(ask)}`
            return confirm.click(), `確認：${msg(ask)}`
        }
        const note = document.querySelector('[role=dialog][aria-describedby=app-dialog-message]')
        if (note) {
            const text = msg(note)
            note.querySelector('button:last-of-type')?.click()
            return `通知：${text}`
        }
        return null
    })
}

function parseCsv(text) {
    const rows = []
    let row = []
    let cell = ''
    let quoted = false
    const endCell = () => {
        row.push(cell)
        cell = ''
    }
    for (let i = 0; i < text.length; i++) {
        const c = text[i]
        if (quoted) {
            if (c === '"' && text[i + 1] === '"') {
                cell += '"'
                i++
            } else if (c === '"') quoted = false
            else cell += c
        } else if (c === '"') quoted = true
        else if (c === ',') endCell()
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && text[i + 1] === '\n') i++
            endCell()
            rows.push(row)
            row = []
        } else cell += c
    }
    if (cell || row.length) {
        endCell()
        rows.push(row)
    }
    return rows.filter((r) => r.some((x) => x !== ''))
}

// 這次導出勾了幾項（新版送 items，舊版送 skuIds）
const exportCount = () => (net.exportReq?.items ?? net.exportReq?.skuIds ?? []).length

async function testExport(page, browser) {
    where = '露天導出'
    const cdp = await browser.target().createCDPSession()
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir, eventsEnabled: true })
    // 露天・庫存區有出來
    const invText = await page.evaluate(() => document.body.innerText)
    add('露天・庫存區', invText.includes('📦 庫存') && invText.includes('露天已賣') && !invText.includes('目前剩餘') && !invText.includes('手上現貨') ? 'PASS' : 'FAIL', '庫存區只講庫存（不出現目前剩餘、手上現貨）')
    // 批次補貨模式：進去截圖、按取消（不送出）
    const clickText = (t) => page.evaluate((t) => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === t && !x.disabled); b?.click(); return !!b }, t)
    if (await clickText('批次補貨')) {
        await new Promise((r) => setTimeout(r, 300))
        const inputs = await page.$$eval('input[aria-label^="補貨 "]', (els) => els.length)
        const file = await shot(page, 'ruten-batch-restock')
        add('露天・庫存：批次補貨模式', inputs > 0 ? 'PASS' : 'FAIL', `${inputs} 個補貨欄（沒送出）｜${file}`)
        await clickText('取消')
    } else add('露天・庫存：批次補貨模式', 'FAIL', '找不到「批次補貨」按鈕')
    // 照預設勾選導出（沒導出過的預設勾、導出過的預設不勾；導出後會清除導出標記，重跑也有東西可導）
    const exportBtn = await page.evaluateHandle(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('導出露天')))
    if (!exportBtn.asElement() || (await exportBtn.evaluate((b) => b.disabled))) return add('露天導出 CSV＋ZIP', 'SKIP', '導出按鈕不能按（沒有可導出品項或已結束）')
    await exportBtn.asElement().click()

    const csvPath = path.join(dlDir, 'ruten_auction_new.csv')
    const zipPath = path.join(dlDir, 'images.zip')
    const deadline = Date.now() + 90000
    let aborted = null
    while (Date.now() < deadline) {
        const d = await handleDialogs(page)
        if (d) {
            dialogs.push(short(d, 100))
            if (d.startsWith('DANGER')) { aborted = '遇到危險確認，已取消'; break }
            if (d.startsWith('通知') && /失敗|錯誤|請勾選/.test(d)) { aborted = short(d, 100); break }
        }
        // 導出前的導出張數視窗（不是 ask/notify）：照預設張數按「導出（N 張）」
        if (!net.exportReq) await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find((b) => /^導出（/.test(b.textContent.trim()))?.click())
        const expectZip = (net.exportReq?.photoSkuIds?.length ?? 0) > 0
        const done = fs.existsSync(csvPath) && (!expectZip || fs.existsSync(zipPath)) && !fs.readdirSync(dlDir).some((f) => f.endsWith('.crdownload'))
        if (done) break
        await new Promise((r) => setTimeout(r, 500))
    }
    const file = await shot(page, 'ruten-export')
    if (aborted) return add('露天導出 CSV＋ZIP', 'FAIL', `${aborted}｜${file}`)
    if (!net.exportRes) return add('露天導出 CSV＋ZIP', 'FAIL', `沒有送出導出請求（逾時）｜${file}`)
    if (net.exportRes.status !== 200) return add('露天導出 CSV＋ZIP', 'FAIL', `導出 API HTTP ${net.exportRes.status}｜${file}`)
    // 收尾：把這次導出的品項清除導出標記（目前剩餘本來就不扣），測試庫重跑也有東西可導
    const undo = await page.evaluate(async (items) => {
        const api = `/api/admin/boxes/${location.pathname.split('/')[3]}/ruten`
        const r = await fetch(api, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'unlist', items: items.map((i) => ({ skuId: i.skuId })) }) })
        return r.ok ? items.length : 0
    }, net.exportReq?.items ?? [])
    add('露天導出：導出後清除導出標記', undo === (net.exportReq?.items ?? []).length ? 'PASS' : 'FAIL', `清除 ${undo} / ${(net.exportReq?.items ?? []).length} 項`)
    if (!fs.existsSync(csvPath)) return add('露天導出 CSV＋ZIP', 'FAIL', `沒有下載到 CSV｜${file}`)

    // CSV：編碼、欄位、列數
    const big5 = /big5/i.test(net.exportRes.contentType)
    const rows = parseCsv(iconv.decode(fs.readFileSync(csvPath), big5 ? 'big5' : 'utf8').replace(/^\uFEFF/, ''))
    const header = rows[0] ?? []
    const data = rows.slice(1)
    const imgCol = header.indexOf('圖片1')
    const problems = []
    if (imgCol < 0) problems.push('CSV 找不到「圖片1」欄')
    if (data.some((r) => r.length !== header.length)) problems.push('有列的欄位數和標題不同')
    if (data.length === 0) problems.push('CSV 沒有資料列')
    if (data.length > (exportCount() ?? 0)) problems.push('CSV 列數多於勾選品項')
    if (header.some((h) => h.includes('\uFFFD'))) problems.push('標題有亂碼')
    add('露天導出：CSV 格式', problems.length ? 'FAIL' : 'PASS', `${big5 ? 'Big5' : 'UTF-8'}、${header.length} 欄、${data.length} 列（勾選 ${exportCount() ?? 0}）${problems.length ? '｜' + problems.join('、') : ''}`)

    // ZIP：檔名和 CSV「圖片1」對得上
    const photoCount = net.exportReq?.photoSkuIds?.length ?? 0
    if (photoCount === 0) return add('露天導出：ZIP 對應 CSV 圖片1', 'SKIP', '這次沒有任何品項有照片或參考圖')
    if (!fs.existsSync(zipPath)) return add('露天導出：ZIP 對應 CSV 圖片1', 'FAIL', '有照片品項但沒有下載到 images.zip')
    const entries = Object.keys(unzipSync(new Uint8Array(fs.readFileSync(zipPath))))
    const named = imgCol < 0 ? [] : data.map((r) => r[imgCol]).filter(Boolean)
    const missing = named.filter((n) => !entries.includes(n))
    const zp = []
    if (entries.length !== photoCount) zp.push(`ZIP ${entries.length} 張、請求帶 ${photoCount} 項`)
    if (missing.length) zp.push(`CSV 寫了 ZIP 沒有的檔：${missing.slice(0, 3).join('、')}`)
    add('露天導出：ZIP 對應 CSV 圖片1', zp.length ? 'FAIL' : 'PASS', `ZIP ${entries.length} 張、CSV 填 ${named.length} 項（R2 讀圖 ${net.r2Gets} 次皆為假圖）${zp.length ? '｜' + zp.join('、') : ''}`)
}

function writeReport(meta) {
    const icon = { PASS: '✅', FAIL: '❌', SKIP: '⏭️', KNOWN: 'ℹ️' }
    const count = (s) => checks.filter((c) => c.status === s).length
    const lines = [
        `# CDP 巡檢報告 ${stamp}`,
        '',
        `- 站台：${BASE_URL}｜群友頁卡盒：${meta.playerBox ?? '（無）'}｜露天卡盒：${meta.box ? `${meta.box.code}${meta.box.sale ? `（販售 ${meta.box.sale}）` : ''}` : '（沒有可用的 Z 開頭卡盒）'}｜瀏覽器：${path.basename(meta.chrome)}`,
        `- 結果：通過 ${count('PASS')}、失敗 ${count('FAIL')}、略過 ${count('SKIP')}、已知不驗 ${count('KNOWN')}`,
        '',
        '| 項目 | 結果 | 說明 |',
        '|---|---|---|',
        ...checks.map((c) => `| ${c.name} | ${icon[c.status]} | ${String(c.note).replace(/\|/g, '／')} |`),
    ]
    const section = (title, arr, fmt) => {
        if (!arr.length) return
        lines.push('', `## ${title}（${arr.length}）`, ...arr.slice(0, 20).map(fmt))
        if (arr.length > 20) lines.push(`- …還有 ${arr.length - 20} 筆`)
    }
    // 涵蓋範圍：避免「全部通過但其實一半略過」的假安心
    lines.push('', '## 涵蓋範圍', '', '| 區塊 | 頁面 | 狀態 | 說明 |', '|---|---|---|---|')
    for (const c of coverage) lines.push(`| ${c.area} | ${c.label} | ${c.status === '已巡' ? '✅ 已巡' : '⏭️ 略過'} | ${c.reason} |`)
    const high = colorIssues.filter((c) => c.level === '高風險')
    section('深色模式對比度：高風險（< 2.5:1，畫面上框洋紅色）', high, (c) => `- ${c.where}：「${c.text}」${c.ratio}:1（字 ${c.fg}／底 ${c.bg}）`)
    section('深色模式對比度：提示（2.5～3:1，次要灰字常在這區）', colorIssues.filter((c) => c.level === '提示'), (c) => `- ${c.where}：「${c.text}」${c.ratio}:1（字 ${c.fg}／底 ${c.bg}）`)
    section('手機小按鈕（寬或高 < 32px，只供參考、不算失敗）', smallTargets, (t) => `- ${t.where}：「${t.text}」${t.w}×${t.h}`)
    section('API 錯誤', apiErrors, (e) => `- ${e.where}：${e.method} ${e.path} → ${e.status}`)
    section('主控台錯誤', consoleErrors, (e) => `- ${e.where}：${e.text}`)
    section('導出時自動處理的對話框', dialogs, (d) => `- ${d}`)
    section('擋下的外部網域', [...blocked], (h) => `- ${h}`)
    fs.writeFileSync(path.join(outDir, 'summary.md'), lines.join('\n') + '\n')
    return count('FAIL')
}

async function main() {
    const { passcode, r2Hosts } = checkSafety()
    await checkDevServer()
    const chrome = findChrome()
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-profile-'))
    const browser = await puppeteer.launch({ executablePath: chrome, userDataDir: profile, headless: !headful, args: ['--no-first-run', '--no-default-browser-check', ...(process.env.CI ? ['--no-sandbox'] : [])] })
    let box = null
    let playerBoxCode = null
    try {
        const page = await browser.newPage()
        await page.setRequestInterception(true)
        wireNetwork(page, r2Hosts)
        page.setDefaultTimeout(60000)

        // 固定小圖：用瀏覽器自己截一塊純色區塊，免得放二進位檔進 repo
        await page.setContent('<div style="width:64px;height:64px;background:#e11d48"></div>')
        fixture = await page.screenshot({ clip: { x: 0, y: 0, width: 64, height: 64 } })
        fixturePath = path.join(outDir, 'fixture.png')
        fs.writeFileSync(fixturePath, fixture)

        // 先用店長身分挑測試卡盒
        await login(page, 'CDP巡檢店長', 'ADMIN', passcode)
        box = await pickBox(page)
        // 職責拆分：露天測試用 box（--box 或自動挑）；群友的卡盒頁／我的訂單另挑「Z 開頭、有對外單卡預購」的卡盒
        const zBoxes = ((await getJson(page, '/api/admin/boxes')).data?.boxes ?? []).filter((b) => /^Z/.test(b.code))
        const playerBox = zBoxes.find(hasLivePreorder) ?? null
        playerBoxCode = playerBox?.code ?? null
        const rutenBoxInfo = box ? zBoxes.find((b) => b.code === box.code) : null

        // 分卡頁：只用現成的分組連結（主動產生會讓既有連結失效），找有對外單卡預購的 Z 盒
        let pickToken = null
        for (const b of zBoxes.filter(hasLivePreorder).slice(0, 10)) {
            const r = await getJson(page, `/api/admin/boxes/${encodeURIComponent(b.code)}/pick-links`)
            const t = r.data?.links?.[0]?.token
            if (t) {
                pickToken = t
                break
            }
        }

        // 群友頁（大廳、說明、我的訂單總覽不綁卡盒，照常巡檢）
        await login(page, 'CDP巡檢群友', 'PLAYER', passcode)
        const playerPages = [['大廳', '/'], ['說明', '/help'], ['我的訂單總覽', '/orders'], ['隱私權', '/privacy'], ['服務條款', '/terms'], ['維護頁', '/maintenance']]
        if (playerBox) playerPages.push(['卡盒頁', `/box/${playerBox.code}`], ['我的訂單', `/orders/${playerBox.code}`])
        else {
            add('卡盒頁／我的訂單', 'SKIP', '找不到 Z 開頭、有非草稿單卡預購的卡盒，群友卡盒頁與訂單頁的正常顯示這次不驗')
            cover('群友', '卡盒頁、單盒訂單頁', '略過', '沒有 Z 開頭、有對外單卡預購的卡盒')
        }
        const boxOpen = zBoxes.find((b) => /^ZBXL/.test(b.code) && liveBoxPreorder(b))?.code ?? null
        const boxPub = zBoxes.find((b) => /^ZBXP/.test(b.code) && liveBoxPreorder(b))?.code ?? null
        if (boxOpen) playerPages.push(['整盒預購（喊單中）', `/box/${boxOpen}#box`])
        if (boxPub) playerPages.push(['整盒預購（已到貨）', `/box/${boxPub}#box`])
        if (!boxOpen || !boxPub) {
            add('整盒預購', 'SKIP', '找不到整合測試留下、還沒結束的 ZBXL／ZBXP（先跑 npm run integration）')
            cover('群友', '整盒預購（卡盒頁、大廳、我的訂單）', '略過', '沒有 ZBXL／ZBXP 測試盒')
        }
        for (const vp of VIEWPORTS) {
            await setViewport(page, vp)
            for (const [label, p] of playerPages) {
                if (vp === VIEWPORTS[0]) await inspectMobile(page, label, p)
                else await inspectPage(page, label, p, vp)
            }
        }
        for (const [label] of playerPages) cover('群友', label, '已巡', '手機＋桌面')
        // 整盒預購的內容：不只開得起來，該出現的區塊要出現（大廳整盒區、步進器、配到盒數、我的訂單的整盒卡片）
        if (boxOpen && boxPub) {
            await setViewport(page, VIEWPORTS[0])
            await checkText(page, '整盒預購：大廳有整盒預購區', '/', ['整盒預購', boxOpen])
            await checkText(page, '整盒預購：喊單中有單卡／整盒分頁、全團盒數與步進器', `/box/${boxOpen}#box`, ['單卡預購', '整盒預購', '全團已喊'])
            await checkText(page, '整盒預購：已到貨顯示配到盒數', `/box/${boxPub}#box`, ['已到貨', '配到 1 / 2 盒'])
            await checkText(page, '整盒預購：我的訂單列出整盒預購', '/orders', ['整盒預購', boxPub])
            cover('群友', '整盒預購內容（大廳整盒區、卡盒頁、我的訂單）', '已巡', `手機；${boxOpen}、${boxPub}`)
        }
        // 露天測試盒沒有對外單卡預購：確認「我的訂單」擋得住
        if (box && rutenBoxInfo && !hasLivePreorder(rutenBoxInfo)) await checkOrdersGuard(page, box.code)

        // 深色模式（只跑手機；開關存在本機，巡完關掉）
        await setViewport(page, VIEWPORTS[0])
        await goto(page, '/help')
        await page.evaluate(() => localStorage.setItem('player-dark-mode', '1'))
        for (const [label, p] of playerPages) await inspectDark(page, label, p)
        if (pickToken) {
            await inspectDark(page, '分卡頁', `/pick/${pickToken}`)
            await checkPickUndo(page)
            cover('深色', '分卡頁（含復原條）', '已巡', '用現成的分組連結')
        } else cover('深色', '分卡頁', '略過', '沒有現成、未過期的分組連結（不主動產生，避免既有連結失效）')
        await page.evaluate(() => localStorage.removeItem('player-dark-mode'))
        cover('深色', playerPages.map(([l]) => l).join('、'), '已巡', '手機')

        // 後台
        await login(page, 'CDP巡檢店長', 'ADMIN', passcode)
        for (const vp of VIEWPORTS) {
            await setViewport(page, vp)
            if (vp === VIEWPORTS[0]) await inspectMobile(page, '後台首頁', '/admin')
            else await inspectPage(page, '後台首頁', '/admin', vp)
        }
        cover('後台', '後台首頁', '已巡', '手機＋桌面')
        // 店長在手機上常用的頁面：只打開看，不按會改資料的按鈕
        await setViewport(page, VIEWPORTS[0])
        const adminPages = [['財務', '/admin/finance'], ['會員', '/admin/members'], ['操作紀錄', '/admin/logs'], ['系統設定', '/admin/system']]
        const settingsBox = playerBox?.code ?? box?.code ?? null
        if (settingsBox) adminPages.push(['設定頁', `/admin/settings/${settingsBox}`])
        else cover('後台', '設定頁', '略過', '沒有 Z 開頭的測試卡盒')
        // 開盒、訂單、退卡、帳單只對有單卡預購的卡盒有效（純上架露天的盒會 404）
        if (playerBox) {
            const c = playerBox.code
            adminPages.push(['開盒配卡', `/admin/opening/${c}`], ['訂單', `/admin/orders/${c}`], ['退卡', `/admin/returns/${c}`], ['帳單', `/admin/bills/${c}`], ['群內現貨訂單', `/admin/shop-orders/${c}`], ['開單卡預購', `/admin/sell/${c}`])
        } else cover('後台', '開盒配卡、訂單、退卡、帳單、開單卡預購', '略過', '沒有 Z 開頭、有對外單卡預購的卡盒')
        adminPages.push(['新增卡盒', '/admin/boxes/new'])
        if (boxOpen && boxPub) adminPages.push(['整盒預購管理（喊單中）', `/admin/box-preorder/${boxOpen}`], ['整盒預購管理（已到貨）', `/admin/box-preorder/${boxPub}`])
        else cover('後台', '整盒預購管理', '略過', '沒有 ZBXL／ZBXP 測試盒')
        for (const [label, p] of adminPages) await inspectMobile(page, label, p)
        cover('後台', adminPages.map(([l]) => l).join('、'), '已巡', '手機')

        // 整盒預購的隱私：管理員看得到 🔒 成本價、專屬價；助手的整盒頁、財務頁、會員頁（畫面與 API）都不能有
        if (boxOpen && boxPub) {
            const cost = CDP_COST.toLocaleString()
            await checkText(page, '整盒預購：管理員看得到成本價', `/admin/box-preorder/${boxPub}`, ['成本價', cost, '配到'])
            await checkText(page, '整盒預購：管理員的財務頁有整盒預購', '/admin/finance', [boxPub], [], '各卡盒')
            await checkText(page, '整盒預購：管理員的會員頁有整盒專屬價', '/admin/members', ['整盒專屬價'])
            await login(page, 'CDP巡檢助手', 'ASSISTANT', passcode)
            for (const [label, p] of [['整盒預購管理（助手）', `/admin/box-preorder/${boxPub}`], ['財務（助手）', '/admin/finance'], ['會員（助手）', '/admin/members']]) await inspectMobile(page, label, p)
            await checkText(page, '整盒預購：助手的整盒頁沒有成本價、專屬價訂單只寫由管理員收款', `/admin/box-preorder/${boxPub}`, ['配到', '由管理員收款'], ['成本價', cost, '整盒專屬價'])
            await checkText(page, '整盒預購：助手的財務頁沒有整盒預購', '/admin/finance', ['各卡盒'], [boxPub], '各卡盒') // ZBXL 也開單卡預購，財務頁可以有它的單卡列
            await checkText(page, '整盒預購：助手的會員頁沒有專屬價設定', '/admin/members', ['CDP巡檢群友'], ['整盒專屬價', '成本價'])
            const [bp, fin, users] = await Promise.all([`/api/admin/boxes/${boxPub}/box-preorder`, '/api/admin/finance', '/api/admin/users'].map((u) => getJson(page, u)))
            const apiOk =
                bp.status === 200 &&
                !('costPrice' in (bp.data?.sale ?? {})) &&
                !JSON.stringify(bp.data).includes(String(CDP_COST)) &&
                fin.status === 200 &&
                !JSON.stringify(fin.data).includes(boxPub) &&
                users.status === 200 &&
                (users.data?.users ?? []).every((u) => !('privateTerm' in u))
            add('整盒預購：助手的 API（整盒、財務、會員）沒有成本價、整盒列、專屬價', apiOk ? 'PASS' : 'FAIL', `HTTP ${bp.status} / ${fin.status} / ${users.status}`)
            cover('後台', '整盒預購管理、財務、會員（助手）', '已巡', '手機；畫面與 API 都不含成本價、專屬價、整盒預購列')
            await login(page, 'CDP巡檢店長', 'ADMIN', passcode)
        }

        if (!box || box.unusable) {
            cover('後台', '露天頁（上傳、導出）', '略過', '沒有可用的 Z 開頭露天測試盒')
            add('露天上傳與導出', 'SKIP', '找不到露天頁可用（沒結束、有品項）的 Z 開頭卡盒（可用 --box ZCODE --sale 販售id 指定）')
        } else {
            cover('後台', '露天頁（上傳、導出）', '已巡', `桌面；${box.code}${box.sale ? `（販售 ${box.sale}）` : ''}`)
            await setViewport(page, VIEWPORTS[1])
            await inspectPage(page, '露天頁', `/admin/ruten/${box.code}${box.sale ? `?sale=${box.sale}` : ''}`, VIEWPORTS[1])
            where = '露天頁'
            const ready = await page
                .waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('導出露天')), { timeout: 90000 })
                .then(() => true)
                .catch(() => false)
            const loaded = await shot(page, '露天頁-載入後')
            if (!ready) {
                const text = await page.evaluate(() => document.body.innerText).catch(() => '')
                add('露天頁載入', 'FAIL', `90 秒內沒出現「導出露天」：${short(text, 80)}｜${loaded}`)
            } else {
                await testUpload(page)
                if (box.exportable) await testExport(page, browser)
                else add('露天導出 CSV＋ZIP', 'SKIP', '這個販售沒有「有張數又有價格」的品項；測試庫目前沒有可導出的 Z 開頭販售')
            }
        }
    } finally {
        await browser.close()
        try {
            fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
        } catch {}
    }
    return writeReport({ box, chrome, playerBox: playerBoxCode })
}

main()
    .then((fails) => {
        console.log(`CDP 巡檢完成：${path.relative(process.cwd(), outDir)}${path.sep}summary.md（失敗 ${fails} 項）`)
        process.exit(fails ? 1 : 0)
    })
    .catch((e) => {
        console.error(`CDP 巡檢中止：${e.message}`)
        if (process.env.CDP_DEBUG) console.error(e.stack)
        try {
            writeReport({ box: null, chrome: '' })
        } catch {}
        process.exit(2)
    })
