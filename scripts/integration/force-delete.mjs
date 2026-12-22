// 整合測試：強制刪除型錄（測試資料用，lib/box/box-delete；純 API），用四個獨立的測試盒
// ZFDL 測試團剛好 3 位已結帳（預購＋群內現貨、同一人多張訂單去重）：一般刪除擋、助手 403、缺原因 400、未結清補退款擋、結清後成功
// ZFDM 已結帳 4 位：安全閥擋下（可能是正式團）
// ZFDN 只有露天、沒有訂單：一般刪除擋、強制成功
// ZFDP 純群內現貨（沒有定版）：沒人買時帶 force 回 400；有人結帳後一般刪除擋、強制成功
import { BASE_URL } from '../cdp/safety.mjs'

export async function runForceDelete({ api, must, q, check, jars, key, sleep, stamp, pm, goto, shot, text }) {
    const T = '強制刪除'
    const del = (who, X, body) => api(who, 'DELETE', `/api/admin/boxes/${X}`, { confirmCode: X, ...body })
    const preview = (X) => must('admin', 'GET', `/api/admin/boxes/${X}/delete-preview`)
    const exists = async (X) => (await q(`SELECT count(*)::int AS n FROM boxes WHERE code = $1`, [X]))[0].n === 1

    async function makeBox(X, names) {
        await must('admin', 'POST', '/api/admin/boxes', { code: X, name: `整合測試強制刪除 ${X}`, releaseDate: new Date().toISOString() })
        for (const [i, k] of names.entries()) {
            await must('admin', 'POST', `/api/admin/boxes/${X}/cards`, { cardNumber: `${X}-00${i + 1}`, name: `刪除${k}`, rarities: ['R'] })
        }
        const rows = await q(`SELECT s.id, c.card_number AS num FROM card_skus s JOIN cards c ON c.id = s.card_id JOIN boxes b ON b.id = c.box_id WHERE b.code = $1`, [X])
        const [{ id: boxId }] = await q(`SELECT id FROM boxes WHERE code = $1`, [X])
        return { boxId, sku: Object.fromEntries(names.map((k, i) => [k, rows.find((r) => r.num === `${X}-00${i + 1}`).id])) }
    }
    // 開預購 → orders 下單 → 截單 → 開出張數、價格 → 公布 → 定版
    async function preorder(X, b, { orders, pulled, prices }) {
        await must('admin', 'POST', `/api/admin/boxes/${X}/sales`, {
            kind: 'PREORDER',
            openAt: new Date(Date.now() - 60_000).toISOString(),
            closeAt: new Date(Date.now() + 3_600_000).toISOString(),
            skuIds: Object.values(b.sku),
            publish: true,
        })
        for (const [who, k] of orders) await must(who, 'POST', '/api/order', { boxId: b.boxId, items: [{ skuId: b.sku[k], qty: 1 }], submissionKey: key() })
        await must('admin', 'PATCH', `/api/admin/boxes/${X}`, { closeNow: true })
        await sleep(1200)
        const ks = Object.keys(b.sku)
        await must('admin', 'PUT', `/api/admin/boxes/${X}/allocation`, { items: ks.map((k) => ({ skuId: b.sku[k], pulledQty: pulled[k] })) })
        await must('admin', 'PUT', `/api/admin/boxes/${X}/prices`, { items: ks.map((k) => ({ skuId: b.sku[k], price: prices[k] })) })
        await must('admin', 'POST', `/api/admin/boxes/${X}/allocation`, {})
        await must('admin', 'POST', `/api/admin/boxes/${X}/price-lock`, { lock: true })
    }
    const shopBuy = async (who, X, boxId, skuId, price, checkout) => {
        await must(who, 'POST', '/api/order', { boxId, items: [{ skuId, qty: 1 }], prices: { [skuId]: price }, submissionKey: key() })
        if (!checkout) return
        const [o] = await q(
            `SELECT o.id FROM orders o JOIN sales s ON s.id = o.sale_id JOIN boxes b ON b.id = s.box_id WHERE b.code = $1 AND s.kind = 'SHOP' AND o.user_id = $2 AND o.checked_out_at IS NULL`,
            [X, jars[who].id]
        )
        await must(who, 'POST', `/api/box/${X}/shop-checkout`, { orderId: o.id, expectedTotal: price })
    }

    // ---------- ZFDL：剛好 3 位已結帳 ----------
    const L = `ZFDL${stamp}`
    const bl = await makeBox(L, ['P', 'Q'])
    await preorder(L, bl, { orders: [['A', 'P'], ['B', 'Q']], pulled: { P: 1, Q: 2 }, prices: { P: 100, Q: 50 } })
    await must('A', 'POST', `/api/box/${L}/checkout`, { expectedTotal: 100 })
    await must('B', 'POST', `/api/box/${L}/checkout`, { expectedTotal: 50 })
    await must('admin', 'POST', `/api/admin/boxes/${L}/shop`, { action: 'open', openAt: null })
    await shopBuy('C', L, bl.boxId, bl.sku.Q, 50, true) // C 結帳群內現貨
    await must('admin', 'PATCH', `/api/admin/boxes/${L}/ruten`, { op: 'restock', skuId: bl.sku.Q, qty: 2 })
    await shopBuy('A', L, bl.boxId, bl.sku.Q, 50, true) // A 預購＋群內現貨都結帳：仍算 1 位
    await shopBuy('A', L, bl.boxId, bl.sku.Q, 50, false) // A 第 2 張現貨沒結帳
    const pv = await preview(L)
    check(
        `${T}：預覽`,
        '同一人預購＋多張現貨依人去重：3 位群友、已結帳 3 位；要強制、沒被安全閥擋',
        pv.summary.orders === 3 && pv.summary.players.length === 3 && pv.summary.checkedOutPlayers === 3 && pv.summary.checkedOutTotal === 250 && pv.force.needed && pv.force.block === null,
        JSON.stringify({ o: pv.summary.orders, p: pv.summary.players, co: pv.summary.checkedOutPlayers, t: pv.summary.checkedOutTotal, f: pv.force })
    )
    const csvRes = await fetch(`${BASE_URL}/api/admin/boxes/${L}/orders-export`, { headers: { cookie: jars.admin.cookie } })
    const csv = await csvRes.text()
    check(`${T}：CSV`, '訂單 CSV 含販售欄、下單價，群內現貨訂單也在', csv.includes('販售') && csv.includes('下單價') && csv.includes('群內現貨 #2') && csv.includes('預購'), csv.split('\n')[0])
    const normal = await del('admin', L, { withOrders: true })
    const helper = await del('E', L, { withOrders: true, force: true, reason: '整合測試' })
    const noReason = await del('admin', L, { withOrders: true, force: true, reason: '  ' })
    const badCode = await api('admin', 'DELETE', `/api/admin/boxes/${L}`, { confirmCode: 'WRONG', withOrders: true, force: true, reason: '整合測試' })
    check(
        `${T}：權限與檢查`,
        '一般刪除 409（已定版）；助手 403；沒填原因、代號錯都 400',
        normal.status === 409 && helper.status === 403 && noReason.status === 400 && badCode.status === 400,
        `${normal.status} ${normal.data?.error}／${helper.status}／${noReason.status}／${badCode.status}`
    )
    await must('admin', 'POST', '/api/admin/adjustments', { boxCode: L, userId: jars.B.id, amount: 10, direction: 'REFUND', reason: '整合測試：未結清' })
    const openAdj = await del('admin', L, { withOrders: true, force: true, reason: '整合測試' })
    check(`${T}：安全閥`, '還有未結清的退款／補收：強制刪除 409', openAdj.status === 409 && /沒結清/.test(openAdj.data?.error ?? '') && (await exists(L)), `${openAdj.status} ${openAdj.data?.error}`)
    const [{ id: adjId }] = await q(
        `SELECT a.id FROM order_adjustments a JOIN orders o ON o.id = a.order_id JOIN sales s ON s.id = o.sale_id WHERE s.box_id = $1 AND a.status = 'OPEN'`,
        [bl.boxId]
    )
    await must('admin', 'POST', `/api/admin/adjustments/${adjId}`, { note: '整合測試結清' })
    const forced = await del('admin', L, { withOrders: true, force: true, reason: '整合測試：測試盒清掉' })
    const [{ n: left }] = await q(`SELECT count(*)::int AS n FROM sales WHERE box_id = $1`, [bl.boxId])
    const [log] = await q(`SELECT before_val FROM audit_logs WHERE box_id = $1 AND action_type = 'BOX_DELETE' ORDER BY id DESC LIMIT 1`, [bl.boxId])
    const lobby = await must('A', 'GET', '/api/lobby/leftovers')
    check(
        `${T}：成功`,
        '結清後強制刪除成功：販售、訂單一起刪；操作紀錄記 force、原因與已結帳摘要；大廳不再列',
        forced.data?.success && !(await exists(L)) && left === 0 && log?.before_val?.force === true && log.before_val.reason === '整合測試：測試盒清掉' && log.before_val.checkedOutPlayers === 3 && !lobby.leftovers?.[L],
        `${forced.data?.message ?? forced.data?.error}／${JSON.stringify(log?.before_val && { f: log.before_val.force, r: log.before_val.reason, c: log.before_val.checkedOutPlayers })}`
    )

    // ---------- ZFDM：已結帳 4 位 ----------
    const M = `ZFDM${stamp}`
    const bm = await makeBox(M, ['P'])
    await preorder(M, bm, { orders: [['A', 'P'], ['B', 'P'], ['C', 'P'], ['D', 'P']], pulled: { P: 4 }, prices: { P: 10 } })
    for (const who of ['A', 'B', 'C', 'D']) await must(who, 'POST', `/api/box/${M}/checkout`, { expectedTotal: 10 })
    const pvM = await preview(M)
    const four = await del('admin', M, { withOrders: true, force: true, reason: '整合測試' })
    check(
        `${T}：安全閥`,
        '已結帳 4 位（超過 3 位）：預覽說明擋下、強制刪除 409，資料還在',
        /正式團/.test(pvM.force.block ?? '') && four.status === 409 && /正式團/.test(four.data?.error ?? '') && (await exists(M)),
        `${pvM.force.block}／${four.status}`
    )

    // ---------- ZFDN：只有露天、沒有訂單 ----------
    const N = `ZFDN${stamp}`
    const bn = await makeBox(N, ['P'])
    await must('admin', 'PATCH', `/api/admin/boxes/${N}/ruten`, { op: 'restock', skuId: bn.sku.P, qty: 3 })
    await must('admin', 'PUT', `/api/admin/boxes/${N}/ruten`, { items: [{ skuId: bn.sku.P, rutenPrice: 100 }] })
    const exp = await api('admin', 'POST', `/api/admin/boxes/${N}/ruten`, { items: [{ skuId: bn.sku.P, qty: 2 }] })
    if (exp.status !== 200) throw new Error(`導出失敗 ${exp.status}`)
    const pvN = await preview(N)
    // 畫面：設定頁展開刪除區（網址 #delete），再展開「這是測試資料，仍要永久刪除」
    if (pm) {
        await goto(pm, `/admin/settings/${N}#delete`)
        await sleep(800)
        await pm.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('這是測試資料'))?.click())
        await sleep(400)
        await pm.evaluate(() => document.getElementById('delete')?.scrollIntoView({ block: 'start' }))
        await sleep(300)
        const body = await text(pm)
        await shot(pm, '9-force-delete')
        check(`${T}：畫面`, '只有露天的型錄展開就看到建議封存與「仍要永久刪除」，紅框列出露天掛著張數與強制刪除按鈕', body.includes('建議') && body.includes('露天掛著 2') && body.includes('強制永久刪除') && body.includes('不會一起下架'), '')
    }
    const nNormal = await del('admin', N, {})
    const nForce = await del('admin', N, { force: true, reason: '整合測試：露天測試' })
    check(
        `${T}：只有露天`,
        '沒有訂單但導出過露天：展開預覽就看得到要強制、一般刪除 409、強制成功',
        pvN.force.needed && pvN.summary.rutenListedQty === 2 && nNormal.status === 409 && /上過露天/.test(nNormal.data?.error ?? '') && nForce.data?.success && !(await exists(N)),
        `${JSON.stringify(pvN.force)} 露天掛著 ${pvN.summary.rutenListedQty}／${nNormal.status}／${nForce.data?.message ?? nForce.data?.error}`
    )

    // ---------- ZFDP：純群內現貨（沒有定版） ----------
    const P = `ZFDP${stamp}`
    const bp = await makeBox(P, ['P'])
    await must('admin', 'PATCH', `/api/admin/boxes/${P}/ruten`, { op: 'restock', skuId: bp.sku.P, qty: 5 })
    await must('admin', 'PUT', `/api/admin/boxes/${P}/shop`, { items: [{ skuId: bp.sku.P, shopPrice: 30, expected: null }] })
    await must('admin', 'POST', `/api/admin/boxes/${P}/shop`, { action: 'open', openAt: null })
    const notNeeded = await del('admin', P, { force: true, reason: '整合測試' })
    check(`${T}：不用強制`, '沒人買的型錄帶 force 回 400（請用一般刪除），資料還在', notNeeded.status === 400 && (await exists(P)), `${notNeeded.status} ${notNeeded.data?.error}`)
    await shopBuy('B', P, bp.boxId, bp.sku.P, 30, true)
    const pvP = await preview(P)
    const pNormal = await del('admin', P, { withOrders: true })
    const pForce = await del('admin', P, { withOrders: true, force: true, reason: '整合測試：周邊測試' })
    check(
        `${T}：純群內現貨`,
        '沒有定版但有人結帳：要強制、一般刪除（勾了連同訂單）也 409、強制成功',
        !pvP.summary.priceLocked && pvP.force.needed && pNormal.status === 409 && /位群友結帳/.test(pNormal.data?.error ?? '') && pForce.data?.success && !(await exists(P)),
        `${JSON.stringify(pvP.force)}／${pNormal.status} ${pNormal.data?.error}／${pForce.data?.message ?? pForce.data?.error}`
    )

    console.log(`強制刪除測試盒 ${L}、${M}、${N}、${P}（${M} 留著）`)
    return [L, M, N, P]
}
