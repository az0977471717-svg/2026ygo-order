// 整合測試：群內現貨（kind = SHOP）後台，用獨立的測試盒 ZSHPxxxx（沒有預購的周邊式卡盒）
// 2a：公布、預約、停止的狀態；現貨價防覆蓋；群內已賣從還能賣扣掉；有預購沒公布配卡時不能開
// 2b：群友端：卡盒頁與大廳的現貨、下單核對價格、同一張沒結帳的訂單繼續加、結帳後再買開新的一張、停止後還能結帳、預約公布前看不到也買不了
export async function runShop({ api, must, q, check, jars, key, stamp }) {
    const X = `ZSHP${stamp}`
    const T = '群內現貨'
    const shopApi = `/api/admin/boxes/${X}/shop`
    const rutenApi = `/api/admin/boxes/${X}/ruten`
    await must('admin', 'POST', '/api/admin/boxes', { code: X, name: `整合測試群內現貨 ${X}`, releaseDate: new Date().toISOString() })
    for (const n of [1, 2]) await must('admin', 'POST', `/api/admin/boxes/${X}/cards`, { cardNumber: `${X}-00${n}`, name: `現貨${n}`, rarities: ['R'] })
    const skus = await q(`SELECT s.id FROM card_skus s JOIN cards c ON c.id = s.card_id JOIN boxes b ON b.id = c.box_id WHERE b.code = $1 ORDER BY c.card_number`, [X])
    const [a, b] = skus.map((s) => s.id)
    const [{ id: boxId }] = await q(`SELECT id FROM boxes WHERE code = $1`, [X])

    // ---------- 1 沒有預購：準備中 → 預約 → 取消預約 → 公布 → 停止 ----------
    const s0 = await must('admin', 'GET', shopApi)
    check(`${T}：狀態`, '沒開過是準備中、沒有預購可以開', s0.state === 'DRAFT' && s0.openBlock === null, `${s0.state} ${s0.openBlock ?? ''}`)
    const later = new Date(Date.now() + 86_400_000).toISOString()
    const sch = await must('admin', 'POST', shopApi, { action: 'open', openAt: later })
    check(`${T}：狀態`, '預約公布：狀態是預約公布', sch.state === 'SCHEDULED', sch.message)
    const cancel = await must('admin', 'POST', shopApi, { action: 'stop' })
    check(`${T}：狀態`, '取消預約變成已停止', cancel.state === 'STOPPED' && /取消預約/.test(cancel.message), cancel.message)
    const open = await must('admin', 'POST', shopApi, { action: 'open', openAt: null })
    const again = await api('admin', 'POST', shopApi, { action: 'open', openAt: null })
    check(`${T}：狀態`, '立即公布；已開放再按公布回 409', open.state === 'OPEN' && again.status === 409, `${open.state}／${again.status}`)
    const [{ n: shopSales }] = await q(`SELECT count(*)::int AS n FROM sales WHERE box_id = $1 AND kind = 'SHOP'`, [boxId])
    check(`${T}：狀態`, '一盒只有一個群內現貨（停了再開沿用同一個）', shopSales === 1, `${shopSales} 個`)
    const far = await api('admin', 'POST', shopApi, { action: 'open', openAt: new Date(Date.now() + 61 * 86_400_000).toISOString() })
    check(`${T}：狀態`, '預約超過 60 天擋下', far.status === 400, far.data?.error)
    const helper = await api('E', 'POST', shopApi, { action: 'stop' })
    check(`${T}：權限`, '助手不能停止群內現貨', helper.status === 403, `${helper.status}`)
    const [{ n: logs }] = await q(`SELECT count(*)::int AS n FROM audit_logs WHERE box_id = $1 AND action_type IN ('SHOP_OPEN', 'SHOP_STOP')`, [boxId])
    check(`${T}：紀錄`, '公布、停止都記操作紀錄', logs === 3, `${logs} 筆`)

    // ---------- 2 現貨價：助手可以改；別人剛改過整批不存 ----------
    const p1 = await api('E', 'PUT', shopApi, { items: [{ skuId: a, shopPrice: 100, expected: null }] })
    const p2 = await api('admin', 'PUT', shopApi, { items: [{ skuId: a, shopPrice: 120, expected: null }, { skuId: b, shopPrice: 50, expected: null }] })
    const prices = await q(`SELECT id, shop_price AS p FROM card_skus WHERE id = ANY($1) ORDER BY id`, [[a, b]])
    check(`${T}：現貨價`, '助手改價成功；另一人照舊價送出回 409、整批不存', p1.data?.success && p2.status === 409 && prices.map((r) => r.p).join(',') === '100,', `${p2.status} ${p2.data?.error ?? ''}；${JSON.stringify(prices)}`)
    const neg = await api('admin', 'PUT', shopApi, { items: [{ skuId: b, shopPrice: -1 }] })
    check(`${T}：現貨價`, '負數擋下', neg.status === 400, neg.data?.error)
    const live = await must('admin', 'GET', rutenApi)
    check(`${T}：現貨價`, '露天公式基準價用現貨價（庫存頁帶出現貨價）', live.items?.find((i) => i.skuId === a)?.shopPrice === 100)

    // ---------- 3 群內已賣從還能賣扣掉（2b 之前先用資料庫放一張群內現貨的明細模擬） ----------
    await must('admin', 'PATCH', rutenApi, { op: 'restock', skuId: a, qty: 3 })
    const [{ id: shopSaleId }] = await q(`SELECT id FROM sales WHERE box_id = $1 AND kind = 'SHOP'`, [boxId])
    const [{ id: orderId }] = await q(`INSERT INTO orders (sale_id, user_id, round) VALUES ($1, $2, 1) RETURNING id`, [shopSaleId, jars.A.id])
    await q(`INSERT INTO order_card_tickets (order_id, sku_id, ticket_no, status, is_allocated, ordered_price) VALUES ($1, $2, 1, 'ACTIVE', true, 100), ($1, $2, 1, 'ACTIVE', true, 100)`, [orderId, a])
    const st = (await must('admin', 'GET', rutenApi)).items.find((i) => i.skuId === a).stock
    check(`${T}：庫存`, '群內已賣 2 張：目前剩餘 3 → 1', st.shop === 2 && st.available === 1, JSON.stringify(st))
    const ded = await api('admin', 'PATCH', rutenApi, { op: 'deduct', skuId: a, qty: 2 })
    const sold2 = await api('admin', 'PATCH', rutenApi, { op: 'sold', skuId: a, qty: 2 })
    check(`${T}：庫存`, '群友買走的卡不能再扣減、也不能記露天賣出（撞單）', ded.status === 409 && sold2.status === 409 && /撞單/.test(sold2.data?.error ?? ''), `${ded.data?.error}／${sold2.data?.error}`)
    const card = await q(`SELECT c.id FROM cards c JOIN card_skus s ON s.card_id = c.id WHERE s.id = $1`, [a])
    const delCard = await api('admin', 'DELETE', `/api/admin/cards/${card[0].id}`)
    check(`${T}：庫存`, '群內現貨賣過的卡不能刪', !delCard.data?.success, `${delCard.status} ${delCard.data?.error ?? ''}`)

    // ---------- 3b 群友買現貨（2b） ----------
    const boxApi = `/api/box/${X}`
    await must('admin', 'PATCH', rutenApi, { op: 'restock', skuId: a, qty: 5 }) // 手上 8、群內已賣 2 → 能買 6
    await must('admin', 'PATCH', rutenApi, { op: 'restock', skuId: b, qty: 2 }) // b 沒有現貨價（周邊要填才賣）
    const page = await must('A', 'GET', boxApi)
    check(`${T}：卡盒頁`, '沒有預購的盒子：狀態是 SHOP、現貨開放中；只列有價格的品項', page.box.status === 'SHOP' && page.leftovers?.[a] === 6 && page.leftoverPrices?.[a] === 100 && !(b in (page.leftovers ?? {})), JSON.stringify({ s: page.box.status, l: page.leftovers, p: page.leftoverPrices }))
    const lobby = await must('A', 'GET', '/api/lobby/leftovers')
    check(`${T}：大廳`, '大廳現貨區帶剩餘張數', lobby.leftovers?.[X]?.total === 6, JSON.stringify(lobby.leftovers?.[X]))
    const noPrice = await api('A', 'POST', '/api/order', { boxId, items: [{ skuId: a, qty: 1 }], submissionKey: key() })
    const oldPrice = await api('A', 'POST', '/api/order', { boxId, items: [{ skuId: a, qty: 1 }], prices: { [a]: 90 }, submissionKey: key() })
    check(`${T}：下單`, '沒帶價格回 400；價格跟現在不同回 409 PRICE_CHANGED', noPrice.status === 400 && oldPrice.status === 409 && oldPrice.data?.code === 'PRICE_CHANGED', `${noPrice.status}／${oldPrice.status} ${oldPrice.data?.error}`)
    const buy1 = await api('A', 'POST', '/api/order', { boxId, items: [{ skuId: a, qty: 2 }], prices: { [a]: 100 }, submissionKey: key() })
    const orderRows = async () => q(`SELECT o.id, o.round, o.checked_out_at, count(t.id) FILTER (WHERE t.status = 'ACTIVE')::int AS n FROM orders o LEFT JOIN order_card_tickets t ON t.order_id = o.id WHERE o.sale_id = $1 AND o.user_id = $2 GROUP BY o.id ORDER BY o.round`, [shopSaleId, jars.A.id])
    let rows = await orderRows()
    check(`${T}：下單`, '還沒結帳的那張繼續加（同一張 round 1，共 4 張）', buy1.data?.success && rows.length === 1 && rows[0].n === 4, `${buy1.data?.message ?? buy1.data?.error}；${JSON.stringify(rows)}`)
    const [{ p: ordered }] = await q(`SELECT min(ordered_price)::int AS p FROM order_card_tickets WHERE order_id = $1`, [rows[0].id])
    const over = await api('A', 'POST', '/api/order', { boxId, items: [{ skuId: a, qty: 5 }], prices: { [a]: 100 }, submissionKey: key() })
    check(`${T}：下單`, '下單價寫在明細上；買超過能買的張數擋下', ordered === 100 && over.status === 409, `${ordered}／${over.status} ${over.data?.error}`)
    const nopriceSku = await api('A', 'POST', '/api/order', { boxId, items: [{ skuId: b, qty: 1 }], prices: { [b]: 0 }, submissionKey: key() })
    check(`${T}：下單`, '沒有現貨價的品項買不到', nopriceSku.status === 409, nopriceSku.data?.error)
    const my = await must('A', 'GET', '/api/my/orders')
    const myShop = my.orders.find((o) => o.box.code === X && o.kind === 'SHOP')
    check(`${T}：我的訂單`, '列出現貨訂單、待結帳、金額用下單價', myShop?.round === 1 && myShop.total === 400 && !myShop.checkedOutAt, JSON.stringify(myShop && { r: myShop.round, t: myShop.total }))
    const mine = await must('A', 'GET', `/api/my/orders/${X}`)
    const shopList = await must('A', 'GET', `/api/my/orders/${X}/shop`)
    check(`${T}：我的訂單`, '沒有預購的盒子只回盒名；現貨訂單另外列', mine.box === null && mine.shopOnly?.code === X && shopList.orders.length === 1 && shopList.shopOpen, JSON.stringify({ so: mine.shopOnly, n: shopList.orders.length }))
    const ckApi = `/api/box/${X}/shop-checkout`
    const badTotal = await api('A', 'POST', ckApi, { orderId: rows[0].id, expectedTotal: 300 })
    const otherUser = await api('B', 'POST', ckApi, { orderId: rows[0].id, expectedTotal: 400 })
    const ck = await api('A', 'POST', ckApi, { orderId: rows[0].id, expectedTotal: 400 })
    const [{ n: snap }] = await q(`SELECT count(*)::int AS n FROM order_card_tickets WHERE order_id = $1 AND status = 'ACTIVE' AND unit_price_snapshot = 100`, [rows[0].id])
    check(`${T}：結帳`, '金額不對回 409、別人的訂單 404；結帳把下單價鎖進單價', badTotal.status === 409 && otherUser.status === 404 && ck.data?.success && snap === 4, `${badTotal.status}／${otherUser.status}／${ck.data?.message ?? ck.data?.error}／${snap}`)
    const buy2 = await api('A', 'POST', '/api/order', { boxId, items: [{ skuId: a, qty: 1 }], prices: { [a]: 100 }, submissionKey: key() })
    rows = await orderRows()
    check(`${T}：下單`, '結帳後再買開新的一張（round 2）', buy2.data?.success && rows.length === 2 && rows[1].round === 2 && rows[1].n === 1, JSON.stringify(rows))
    const k = key()
    const r1 = await api('A', 'POST', '/api/order', { boxId, items: [{ skuId: a, qty: 1 }], prices: { [a]: 100 }, submissionKey: k })
    const r2 = await api('A', 'POST', '/api/order', { boxId, items: [{ skuId: a, qty: 1 }], prices: { [a]: 100 }, submissionKey: k })
    rows = await orderRows()
    check(`${T}：下單`, '同一個送出編號重送只買一次', r1.data?.success && r2.data?.success && rows[1].n === 2, JSON.stringify(rows))
    await must('admin', 'POST', shopApi, { action: 'stop' })
    const stopped = await api('A', 'POST', '/api/order', { boxId, items: [{ skuId: a, qty: 1 }], prices: { [a]: 100 }, submissionKey: key() })
    const ck2 = await api('A', 'POST', ckApi, { orderId: rows[1].id, expectedTotal: 200 })
    const gone = await api('A', 'GET', boxApi)
    check(`${T}：停止後`, '停止後買不到、卡盒頁看不到；沒結帳的照樣能結帳', stopped.status !== 200 && ck2.data?.success && gone.status === 404, `${stopped.status}／${ck2.data?.message ?? ck2.data?.error}／${gone.status}`)
    // ---------- 3c 後台群內現貨訂單（2c）：代加、代為退卡、代結帳並收款、確認收款、交卡、財務 ----------
    const adminApi = `/api/admin/boxes/${X}/shop-orders`
    const list = await must('admin', 'GET', `${adminApi}?stock=1`)
    check(`${T}：後台`, '列出 A 的 2 張現貨訂單（都已結帳）、停止後仍列代加清單', list.state === 'STOPPED' && list.orders.length === 2 && list.orders.every((o) => o.checkedOutAt) && list.stock?.find((s) => s.skuId === a)?.price === 100, JSON.stringify({ s: list.state, n: list.orders.length, st: list.stock }))
    const stockA = list.stock.find((s) => s.skuId === a).qty
    const addOld = await api('admin', 'POST', adminApi, { action: 'add', userId: jars.A.id, items: [{ skuId: a, qty: 2 }], prices: { [a]: 90 }, submissionKey: key() })
    const add = await api('admin', 'POST', adminApi, { action: 'add', userId: jars.A.id, items: [{ skuId: a, qty: 2 }], prices: { [a]: 100 }, submissionKey: key() })
    rows = await orderRows()
    check(`${T}：代加`, '停止後店長仍可代加（結帳過開第 3 張）；價格不對 409', addOld.status === 409 && add.data?.success && rows.length === 3 && rows[2].round === 3 && rows[2].n === 2, `${addOld.status}／${add.data?.message ?? add.data?.error}／${JSON.stringify(rows)}`)
    const [paid] = await q(`SELECT id FROM order_card_tickets WHERE order_id = $1 LIMIT 1`, [rows[0].id])
    const r3 = await q(`SELECT id FROM order_card_tickets WHERE order_id = $1 AND status = 'ACTIVE' ORDER BY id`, [rows[2].id])
    const noReason = await api('admin', 'POST', adminApi, { action: 'return', ticketIds: [r3[1].id], reason: '' })
    const paidRet = await api('admin', 'POST', adminApi, { action: 'return', ticketIds: [paid.id], reason: '整合測試' })
    const ret = await api('admin', 'POST', adminApi, { action: 'return', ticketIds: [r3[1].id], reason: '整合測試：LINE 告知' })
    const stockA2 = (await must('admin', 'GET', `${adminApi}?stock=1`)).stock.find((s) => s.skuId === a)?.qty
    check(`${T}：代為退卡`, '沒填原因 400、已結帳的 409；退掉沒結帳的 1 張，還能賣加回', noReason.status === 400 && paidRet.status === 409 && ret.data?.success && stockA2 === stockA - 1, `${noReason.status}／${paidRet.status}／${ret.data?.message ?? ret.data?.error}／${stockA}→${stockA2}`)
    const badCo = await api('admin', 'POST', adminApi, { action: 'checkout', orderId: rows[2].id, expectedTotal: 200 })
    const co = await api('admin', 'POST', adminApi, { action: 'checkout', orderId: rows[2].id, expectedTotal: 100 })
    const [o3] = await q(`SELECT checkout_total AS t, paid_confirmed_at IS NOT NULL AS paid FROM orders WHERE id = $1`, [rows[2].id])
    check(`${T}：代結帳`, '金額不對 409；代結帳並收款 $100', badCo.status === 409 && co.data?.success && o3.t === 100 && o3.paid, `${badCo.status}／${co.data?.message ?? co.data?.error}／${JSON.stringify(o3)}`)
    const conf = await api('E', 'POST', adminApi, { action: 'confirm', orderIds: [rows[0].id, rows[1].id, rows[2].id] })
    const helperCancel = await api('E', 'POST', adminApi, { action: 'cancelPay', orderId: rows[0].id })
    const cancelPay = await api('admin', 'POST', adminApi, { action: 'cancelPay', orderId: rows[1].id })
    check(`${T}：收款`, '助手確認收款 2 張（第 3 張已收略過）；助手不能取消、管理員可以', /確認收款 2 張.*\$600[\s\S]*略過 1 張/.test(conf.data?.message ?? '') && helperCancel.status === 403 && cancelPay.data?.success, `${conf.data?.message ?? conf.data?.error}／${helperCancel.status}／${cancelPay.data?.message ?? cancelPay.data?.error}`)
    const dv = await api('E', 'POST', adminApi, { action: 'deliver', orderId: rows[0].id, delivered: true })
    const dvAgain = await api('E', 'POST', adminApi, { action: 'deliver', orderId: rows[0].id, delivered: true })
    const myDone = await must('A', 'GET', '/api/my/orders?history=1')
    check(`${T}：交卡`, '標記已交卡；重按 409；結帳＋收款＋交卡的訂單移到歷史', dv.data?.success && dvAgain.status === 409 && (myDone.orders ?? []).some((o) => o.orderId === rows[0].id), `${dv.data?.message ?? dv.data?.error}／${dvAgain.status}／${JSON.stringify((myDone.orders ?? []).map((o) => o.orderId))}`)
    const fin = await must('admin', 'GET', '/api/admin/finance')
    const finRow = fin.boxes.find((x) => x.code === X && x.kind === 'SHOP')
    check(`${T}：財務`, '財務頁群內現貨一列：已結帳 3 張訂單 $700', finRow?.checkedOutCount === 3 && finRow.checkedOutTotal === 700, JSON.stringify(finRow))
    const [{ n: shopLogs }] = await q(`SELECT count(*)::int AS n FROM audit_logs WHERE box_id = $1 AND action_type IN ('SHOP_DELIVER', 'TICKET_RETURN_BY_ADMIN', 'PAYMENT_CONFIRM', 'PAYMENT_CANCEL')`, [boxId])
    check(`${T}：紀錄`, '交卡、代為退卡、收款（代結帳 1＋確認 2）、取消收款都記操作紀錄', shopLogs === 6, `${shopLogs} 筆`)

    await must('admin', 'POST', shopApi, { action: 'open', openAt: new Date(Date.now() + 3_600_000).toISOString() })
    const sch2 = await api('A', 'GET', boxApi)
    const schBuy = await api('A', 'POST', '/api/order', { boxId, items: [{ skuId: a, qty: 1 }], prices: { [a]: 100 }, submissionKey: key() })
    const schLobby = await must('A', 'GET', '/api/lobby/leftovers')
    check(`${T}：預約公布`, '公布時間前看不到張數、買不了、大廳不列', sch2.data?.box?.status === 'SHOP' && sch2.data?.leftovers === null && schBuy.status !== 200 && !schLobby.leftovers?.[X], `${sch2.status} ${JSON.stringify(sch2.data?.leftovers)}／${schBuy.status} ${schBuy.data?.error}`)

    // ---------- 4 有預購還沒公布配卡：不能開群內現貨 ----------
    await must('admin', 'POST', shopApi, { action: 'stop' })
    await must('admin', 'POST', `/api/admin/boxes/${X}/sales`, {
        kind: 'PREORDER',
        openAt: new Date(Date.now() - 60_000).toISOString(),
        closeAt: new Date(Date.now() + 3_600_000).toISOString(),
        skuIds: [b],
        publish: true,
    })
    const blocked = await api('admin', 'POST', shopApi, { action: 'open', openAt: null })
    check(`${T}：預購優先`, '預購還沒公布配卡：重新公布群內現貨擋下', blocked.status === 409 && /公布配卡/.test(blocked.data?.error ?? ''), blocked.data?.error)

    console.log(`群內現貨測試盒 ${X}`)
    return X
}
