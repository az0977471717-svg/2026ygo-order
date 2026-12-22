// 整合測試：群內現貨的補充情境（純 API），用兩個獨立的測試盒 ZSHXxxxx、ZSHZxxxx
// 1 已封存的舊預購盒開群內現貨：封存後補手上現貨、公布，大廳與卡盒頁看得到、群友能買能結帳，我的訂單預購與現貨分開
// 2 還沒結帳但店長已標記交卡的現貨訂單，再買開下一張（round + 1）
// 3 群內現貨賣出後調低預購開出張數被擋（提示先代為退卡）；買最後一張 vs 調低同時送出只成功一個、還能賣不變負數
// 4 群內現貨逾期提醒：未結帳、已結帳未確認收款調到 8 天前，/api/admin/overdue 列出
export async function runShopExtra({ api, must, q, check, jars, key, sleep, stamp }) {
    const T = '群內現貨補充'
    const DAY = 24 * 3_600_000

    // 開一盒單卡預購：names 的卡各建一張（R），orders 先下單，再截單、填開出張數與價格、公布、定版
    async function preorderBox(X, names, { orders = [], pulled, prices }) {
        await must('admin', 'POST', '/api/admin/boxes', { code: X, name: `整合測試群內現貨補充 ${X}`, releaseDate: new Date().toISOString() })
        for (const [i, k] of names.entries()) {
            await must('admin', 'POST', `/api/admin/boxes/${X}/cards`, { cardNumber: `${X}-00${i + 1}`, name: `補充${k}`, rarities: ['R'] })
        }
        const rows = await q(`SELECT s.id, c.card_number AS num FROM card_skus s JOIN cards c ON c.id = s.card_id JOIN boxes b ON b.id = c.box_id WHERE b.code = $1`, [X])
        const sku = Object.fromEntries(names.map((k, i) => [k, rows.find((r) => r.num === `${X}-00${i + 1}`).id]))
        await must('admin', 'POST', `/api/admin/boxes/${X}/sales`, {
            kind: 'PREORDER',
            openAt: new Date(Date.now() - 60_000).toISOString(),
            closeAt: new Date(Date.now() + 3_600_000).toISOString(),
            skuIds: Object.values(sku),
            publish: true,
        })
        const [{ box_id: boxId }] = await q(`SELECT s.box_id FROM sales s JOIN boxes b ON b.id = s.box_id WHERE b.code = $1 AND s.kind = 'PREORDER'`, [X])
        for (const [who, k] of orders) await must(who, 'POST', '/api/order', { boxId, items: [{ skuId: sku[k], qty: 1 }], submissionKey: key() })
        await must('admin', 'PATCH', `/api/admin/boxes/${X}`, { closeNow: true })
        await sleep(1200)
        await must('admin', 'PUT', `/api/admin/boxes/${X}/allocation`, { items: names.map((k) => ({ skuId: sku[k], pulledQty: pulled[k] })) })
        await must('admin', 'PUT', `/api/admin/boxes/${X}/prices`, { items: names.map((k) => ({ skuId: sku[k], price: prices[k] })) })
        await must('admin', 'POST', `/api/admin/boxes/${X}/allocation`, {})
        await must('admin', 'POST', `/api/admin/boxes/${X}/price-lock`, { lock: true })
        return { sku, boxId }
    }
    const shopRows = (X, who) =>
        q(
            `SELECT o.id, o.round, o.checked_out_at, o.delivered_at, count(t.id) FILTER (WHERE t.status = 'ACTIVE')::int AS n
             FROM orders o JOIN sales s ON s.id = o.sale_id JOIN boxes b ON b.id = s.box_id LEFT JOIN order_card_tickets t ON t.order_id = o.id
             WHERE b.code = $1 AND s.kind = 'SHOP' AND o.user_id = $2 GROUP BY o.id ORDER BY o.round`,
            [X, jars[who].id]
        )
    const buy = (who, boxId, skuId, price) => api(who, 'POST', '/api/order', { boxId, items: [{ skuId, qty: 1 }], prices: { [skuId]: price }, submissionKey: key() })

    // ---------- 1 已封存的舊預購盒開群內現貨 ----------
    const X1 = `ZSHX${stamp}`
    const b1 = await preorderBox(X1, ['P', 'Q'], { orders: [['A', 'P']], pulled: { P: 1, Q: 1 }, prices: { P: 100, Q: 50 } })
    await must('A', 'POST', `/api/box/${X1}/checkout`, { expectedTotal: 100 })
    await must('admin', 'POST', `/api/admin/boxes/${X1}/archive`, { archive: true })
    await must('admin', 'PATCH', `/api/admin/boxes/${X1}/ruten`, { op: 'restock', skuId: b1.sku.Q, qty: 5 })
    const open1 = await api('admin', 'POST', `/api/admin/boxes/${X1}/shop`, { action: 'open', openAt: null })
    const page1 = await must('B', 'GET', `/api/box/${X1}`)
    const lobby1 = await must('B', 'GET', '/api/lobby/leftovers')
    const qtyQ = page1.leftovers?.[b1.sku.Q] ?? 0
    check(
        `${T}：封存盒`,
        '預購封存後補現貨、公布群內現貨：卡盒頁與大廳看得到（沒人訂的剩卡也算）',
        open1.data?.success && qtyQ === 6 && page1.leftoverPrices?.[b1.sku.Q] === 50 && lobby1.leftovers?.[X1]?.total === 6,
        `${open1.data?.message ?? open1.data?.error}／卡盒頁 ${qtyQ}／大廳 ${JSON.stringify(lobby1.leftovers?.[X1])}`
    )
    const bBuy = await buy('B', b1.boxId, b1.sku.Q, 50)
    const [bOrd] = await shopRows(X1, 'B')
    const bCk = await api('B', 'POST', `/api/box/${X1}/shop-checkout`, { orderId: bOrd?.id, expectedTotal: 50 })
    check(`${T}：封存盒`, '群友買得到、結得了帳', bBuy.data?.success && bCk.data?.success, `${bBuy.data?.message ?? bBuy.data?.error}／${bCk.data?.message ?? bCk.data?.error}`)
    // A 預購已結帳 P；再買群內現貨 Q：預購那張不動，現貨另一張
    await must('A', 'POST', '/api/order', { boxId: b1.boxId, items: [{ skuId: b1.sku.Q, qty: 1 }], prices: { [b1.sku.Q]: 50 }, submissionKey: key() })
    const [aPre] = await q(
        `SELECT o.checkout_total AS t, count(t.id) FILTER (WHERE t.status = 'ACTIVE')::int AS n FROM orders o JOIN sales s ON s.id = o.sale_id JOIN boxes b ON b.id = s.box_id
         LEFT JOIN order_card_tickets t ON t.order_id = o.id WHERE b.code = $1 AND s.kind = 'PREORDER' AND o.user_id = $2 GROUP BY o.id`,
        [X1, jars.A.id]
    )
    const aActive = (await must('A', 'GET', '/api/my/orders')).orders ?? []
    const aHistory = (await must('A', 'GET', '/api/my/orders?history=1')).orders ?? []
    const aDetail = await must('A', 'GET', `/api/my/orders/${X1}`)
    const aShop = await must('A', 'GET', `/api/my/orders/${X1}/shop`)
    const shopRow = aActive.find((o) => o.box?.code === X1 && o.kind === 'SHOP')
    check(
        `${T}：封存盒`,
        '我的訂單：預購（已結帳、封存）在歷史不變，現貨另一列待結帳；明細頁照常有預購、現貨另外列',
        aPre?.t === 100 && aPre.n === 1 && shopRow?.round === 1 && aHistory.some((o) => o.box?.code === X1 && o.kind !== 'SHOP') &&
            !aActive.some((o) => o.box?.code === X1 && o.kind !== 'SHOP') && aDetail.box?.code === X1 && aShop.orders?.length === 1,
        JSON.stringify({ pre: aPre, shop: shopRow && { r: shopRow.round, t: shopRow.total }, hist: aHistory.filter((o) => o.box?.code === X1).map((o) => o.kind ?? 'PRE'), detail: aDetail.box?.code, n: aShop.orders?.length })
    )

    // ---------- 2 未結帳但已標記交卡，再買開下一張 ----------
    await buy('C', b1.boxId, b1.sku.Q, 50)
    const [c1] = await shopRows(X1, 'C')
    const dv = await api('admin', 'POST', `/api/admin/boxes/${X1}/shop-orders`, { action: 'deliver', orderId: c1?.id, delivered: true })
    const cBuy2 = await buy('C', b1.boxId, b1.sku.Q, 50)
    const cRows = await shopRows(X1, 'C')
    check(
        `${T}：交卡後再買`,
        '還沒結帳但已交卡的訂單不再加卡：開第 2 張（round 2），第 1 張維持 1 張',
        dv.data?.success && cBuy2.data?.success && cRows.length === 2 && cRows[0].n === 1 && !cRows[0].checked_out_at && cRows[0].delivered_at && cRows[1].round === 2 && cRows[1].n === 1,
        `${cBuy2.data?.message ?? cBuy2.data?.error}／${JSON.stringify(cRows.map((r) => ({ r: r.round, n: r.n, co: !!r.checked_out_at, dv: !!r.delivered_at })))}`
    )

    // ---------- 3 群內現貨賣出與調低開出張數 ----------
    const X2 = `ZSHZ${stamp}`
    const b2 = await preorderBox(X2, ['L'], { pulled: { L: 2 }, prices: { L: 80 } })
    await must('admin', 'POST', `/api/admin/boxes/${X2}/shop`, { action: 'open', openAt: null })
    const L = b2.sku.L
    const bL = await buy('B', b2.boxId, L, 80)
    const lower = await api('admin', 'PUT', `/api/admin/boxes/${X2}/allocation`, { items: [{ skuId: L, pulledQty: 0, expected: 2 }] })
    check(
        `${T}：調低`,
        '群內現貨賣出後調低到比賣出還少：409，提示先代為退卡',
        bL.data?.success && lower.status === 409 && /群內現貨賣出.*代為退卡/.test(lower.data?.error ?? ''),
        `${lower.status} ${lower.data?.error ?? ''}`
    )
    // 還能賣 1 張：C 買最後一張 vs 調低到 1 同時送出，只能成功一個
    const race = await Promise.all([buy('C', b2.boxId, L, 80), api('admin', 'PUT', `/api/admin/boxes/${X2}/allocation`, { items: [{ skuId: L, pulledQty: 1, expected: 2 }] })])
    const ok = race.map((r) => r.status === 200)
    const [st] = await q(
        `SELECT i.pulled_qty AS pulled,
                (SELECT count(*)::int FROM order_card_tickets t JOIN orders o ON o.id = t.order_id JOIN sales s ON s.id = o.sale_id
                 WHERE s.box_id = $1 AND s.kind = 'SHOP' AND t.sku_id = $2 AND t.status = 'ACTIVE') AS sold
         FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.box_id = $1 AND s.kind = 'PREORDER' AND i.sku_id = $2`,
        [b2.boxId, L]
    )
    check(
        `${T}：調低併發`,
        '買最後一張 vs 調低同時送出：只成功一個，還能賣（開出 − 群內已賣）不會變負數',
        ok.filter(Boolean).length === 1 && race.find((r) => r.status !== 200)?.status === 409 && st.pulled - st.sold === 0,
        `${race.map((r) => `${r.status} ${r.data?.error ?? '成功'}`).join('／')}；開出 ${st.pulled}、群內已賣 ${st.sold}`
    )

    // ---------- 4 群內現貨逾期提醒 ----------
    // B 在 X2 的現貨沒結帳、B 在 X1 已結帳沒確認收款：都調到 8 天前
    // 欄位是不帶時區的 timestamp（存 UTC）：傳 ISO 字串，避免 pg 用本機時區換算
    const ago = new Date(Date.now() - 8 * DAY).toISOString()
    const [bX2] = await shopRows(X2, 'B')
    await q(`UPDATE order_card_tickets SET allocated_at = $2, created_at = $2 WHERE order_id = $1`, [bX2.id, ago])
    await q(`UPDATE orders SET checked_out_at = $2 WHERE id = $1`, [bOrd.id, ago])
    const od = await must('admin', 'GET', '/api/admin/overdue')
    const unpaid = (od.unpaid ?? []).find((r) => r.userId === jars.B.id && r.boxCode === X2)
    const unconfirmed = (od.unconfirmed ?? []).find((r) => r.userId === jars.B.id && r.boxCode === X1)
    check(
        `${T}：逾期`,
        '8 天前的現貨未結帳、已結帳未確認收款都列出（標第幾張、金額用下單價）',
        unpaid?.shopRound === 1 && unpaid.days >= 8 && unpaid.amount === 80 && !unpaid.supplement && unconfirmed?.shopRound === 1 && unconfirmed.days >= 8 && unconfirmed.amount === 50,
        JSON.stringify({ unpaid, unconfirmed })
    )
    const home = await must('admin', 'GET', '/api/admin/overdue')
    check(`${T}：逾期`, '重新讀一次結果一樣（沒有重複列）', (home.unpaid ?? []).filter((r) => r.userId === jars.B.id && r.boxCode === X2).length === 1)

    console.log(`群內現貨補充測試盒 ${X1}、${X2}`)
    return [X1, X2]
}
