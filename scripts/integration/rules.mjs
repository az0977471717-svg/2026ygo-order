// 整合測試：帳務、配卡、權限的不變量（純 API，不開瀏覽器），用獨立的測試盒 ZRULxxxx，不影響主流程那盒
// 1 多次改價＋補買剩卡的逐張退款　2 調低開出張數後退卡只補缺口　3 重送同一張單、搶最後 1 張剩卡
// 4 截單到公布不能下單／取消／退卡、定版後買的剩卡不能自己退　5 公布後有變動不能重新公布　6 助手權限、?sale= 格式、露天上架恢復衝突
export async function runRules({ api, must, q, check, login, jars, key, sleep, stamp }) {
    const R = `ZRUL${stamp}`
    await login('E', '測助手', 'ASSISTANT')
    await must('admin', 'POST', '/api/admin/boxes', { code: R, name: `整合測試規則 ${R}`, releaseDate: new Date().toISOString() })
    const names = ['P', 'Q', 'S', 'L', 'M', 'K']
    for (const [i, k] of names.entries()) {
        await must('admin', 'POST', `/api/admin/boxes/${R}/cards`, { cardNumber: `${R}-${String(i + 1).padStart(3, '0')}`, name: `規則${k}`, rarities: ['R'] })
    }
    const rows = await q(`SELECT s.id, c.card_number AS num FROM card_skus s JOIN cards c ON c.id = s.card_id JOIN boxes b ON b.id = c.box_id WHERE b.code = $1`, [R])
    const sku = Object.fromEntries(names.map((k, i) => [k, rows.find((r) => r.num === `${R}-${String(i + 1).padStart(3, '0')}`).id]))
    await must('admin', 'POST', `/api/admin/boxes/${R}/sales`, {
        kind: 'PREORDER',
        openAt: new Date(Date.now() - 60_000).toISOString(),
        closeAt: new Date(Date.now() + 3_600_000).toISOString(),
        skuIds: Object.values(sku),
        publish: true,
    })
    const [{ id: saleId, box_id: boxId }] = await q(`SELECT s.id, s.box_id FROM sales s JOIN boxes b ON b.id = s.box_id WHERE b.code = $1 AND s.kind = 'PREORDER'`, [R])
    const orderRaw = (who, items, submissionKey = key()) => api(who, 'POST', '/api/order', { boxId, items, submissionKey })
    const ticketsOf = (who, k) =>
        q(
            `SELECT t.id, t.status, t.is_allocated AS alloc, t.refunded_amount AS refunded FROM order_card_tickets t JOIN orders o ON o.id = t.order_id
             WHERE o.sale_id = $1 AND o.user_id = $2 AND t.sku_id = $3 ORDER BY t.id`,
            [saleId, jars[who].id, sku[k]]
        )
    const leftoverOf = async (k) => (await must('admin', 'GET', `/api/admin/boxes/${R}/leftovers`)).items.find((i) => i.skuId === sku[k])?.qty ?? 0
    // 定版後的現貨改由群內現貨賣：下單帶畫面上的價格；明細在群內現貨的訂單
    const shopPrices = async () => (await must('A', 'GET', `/api/box/${R}`)).leftoverPrices ?? {}
    const shopOrderRaw = async (who, items) => {
        const prices = await shopPrices()
        return api(who, 'POST', '/api/order', { boxId, items, prices: Object.fromEntries(items.map((i) => [i.skuId, prices[i.skuId] ?? 0])), submissionKey: key() })
    }
    const shopTicketsOf = (who, k) =>
        q(
            `SELECT t.id, t.status, t.ordered_price AS price, o.id AS order_id FROM order_card_tickets t JOIN orders o ON o.id = t.order_id JOIN sales s ON s.id = o.sale_id
             WHERE s.box_id = $1 AND s.kind = 'SHOP' AND o.user_id = $2 AND t.sku_id = $3 ORDER BY t.id`,
            [boxId, jars[who].id, sku[k]]
        )
    const T = '規則'

    // ---------- 3a 重送同一張單：同一個 submissionKey 同時送兩次、之後再送一次，只建一張號碼牌 ----------
    const sk = key()
    const dup = await Promise.all([orderRaw('A', [{ skuId: sku.P, qty: 1 }], sk), orderRaw('A', [{ skuId: sku.P, qty: 1 }], sk)])
    const again = await orderRaw('A', [{ skuId: sku.P, qty: 1 }], sk)
    const aP = await ticketsOf('A', 'P')
    check(`${T}：重送`, '同一張單同時送兩次再重送一次，只有 1 張號碼牌', aP.length === 1 && [...dup, again].every((r) => r.data?.success), `號碼牌 ${aP.length} 張；回應 ${[...dup, again].map((r) => r.status).join('/')}`)

    // 其他預購：P 三人搶 2 張（A、B 配到，C 排隊）；Q、S 只有 A
    await must('A', 'POST', '/api/order', { boxId, items: [{ skuId: sku.Q, qty: 1 }, { skuId: sku.S, qty: 1 }], submissionKey: key() })
    await must('B', 'POST', '/api/order', { boxId, items: [{ skuId: sku.P, qty: 1 }], submissionKey: key() })
    await must('C', 'POST', '/api/order', { boxId, items: [{ skuId: sku.P, qty: 1 }], submissionKey: key() })

    // ---------- 4a 截單到公布配卡：群友不能下單、取消、申請退卡 ----------
    await must('admin', 'PATCH', `/api/admin/boxes/${R}`, { closeNow: true })
    await sleep(1200)
    const cOrder = await orderRaw('A', [{ skuId: sku.M, qty: 1 }])
    const cCancel = await api('A', 'POST', `/api/tickets/${aP[0].id}/cancel`)
    const cReturn = await api('A', 'POST', `/api/box/${R}/return-requests`, { ticketIds: [aP[0].id] })
    check(`${T}：配卡中`, '截單後下單回 409', cOrder.status === 409, cOrder.data?.error)
    check(`${T}：配卡中`, '截單後取消號碼牌回 409', cCancel.status === 409, cCancel.data?.error)
    check(`${T}：配卡中`, '公布前申請退卡回 409', cReturn.status === 409, cReturn.data?.error)

    // 開盒、定價、公布：P 開 2、Q 1、S 2、L/M/K 各 1（沒人訂，公布後都是剩卡）
    await must('admin', 'PUT', `/api/admin/boxes/${R}/allocation`, {
        items: names.map((k) => ({ skuId: sku[k], pulledQty: { P: 2, Q: 1, S: 2 }[k] ?? 1 })),
    })
    await must('admin', 'PUT', `/api/admin/boxes/${R}/prices`, { items: names.map((k) => ({ skuId: sku[k], price: { P: 100, Q: 50, S: 100 }[k] ?? 30 })) })
    await must('admin', 'POST', `/api/admin/boxes/${R}/allocation`, {})
    const cP = await ticketsOf('C', 'P')
    check(`${T}：準備`, '公布配卡：P 由 A、B 配到，C 排隊', (await ticketsOf('A', 'P'))[0]?.alloc && (await ticketsOf('B', 'P'))[0]?.alloc && !cP[0]?.alloc)

    // ---------- 5 + 6 公布後有待審退卡 → 不能重新公布；助手可以核准退卡；核准後仍不能重新公布 ----------
    const [aQ] = await ticketsOf('A', 'Q')
    await must('A', 'POST', `/api/box/${R}/return-requests`, { ticketIds: [aQ.id] })
    const rp1 = await api('admin', 'POST', `/api/admin/boxes/${R}/allocation`, {})
    check(`${T}：重新公布`, '有待審退卡時擋下（409）', rp1.status === 409 && /待審核/.test(rp1.data?.error ?? ''), rp1.data?.error)
    const approve = await api('E', 'POST', `/api/admin/boxes/${R}/returns`, { ticketIds: [aQ.id], approve: true })
    check(`${T}：助手`, '助手可以核准退卡', approve.data?.success, approve.data?.message ?? approve.data?.error)
    const rp2 = await api('admin', 'POST', `/api/admin/boxes/${R}/allocation`, {})
    check(`${T}：重新公布`, '已核准退卡後仍擋下（409）', rp2.status === 409 && /公布後退掉/.test(rp2.data?.error ?? ''), rp2.data?.error)

    // ---------- 2 調低開出張數（超配）後代退：只補缺口，不遞補給排隊的 C，也不變成剩卡 ----------
    await must('admin', 'PUT', `/api/admin/boxes/${R}/allocation`, { items: [{ skuId: sku.P, pulledQty: 1 }], reason: '整合測試：開出張數算錯' })
    const [aP2] = await ticketsOf('A', 'P')
    const over = await api('admin', 'POST', `/api/admin/boxes/${R}/proxy-return`, { ticketIds: [aP2.id], backfill: true, reason: '整合測試：超配退卡' })
    const cP2 = await ticketsOf('C', 'P')
    const leftP = await leftoverOf('P')
    check(`${T}：超配`, '代退訊息寫「填補超配缺口 1 張」', over.data?.success && /填補超配缺口 1 張/.test(over.data?.message ?? ''), over.data?.message ?? over.data?.error)
    check(`${T}：超配`, '排隊的 C 沒有被遞補', cP2[0] && !cP2[0].alloc && cP2[0].status === 'ACTIVE')
    check(`${T}：超配`, 'P 的剩卡是 0', leftP === 0, `剩卡 ${leftP}`)

    // ---------- 定版，開群內現貨（定版後才能開） ----------
    const earlyShop = await api('admin', 'POST', `/api/admin/boxes/${R}/shop`, { action: 'open', openAt: null })
    check(`${T}：群內現貨`, '定版前不能開群內現貨', earlyShop.status === 409 && /定版/.test(earlyShop.data?.error ?? ''), earlyShop.data?.error)
    await must('admin', 'POST', `/api/admin/boxes/${R}/price-lock`, { lock: true })
    await must('admin', 'POST', `/api/admin/boxes/${R}/shop`, { action: 'open', openAt: null })
    const oldWay = await orderRaw('B', [{ skuId: sku.L, qty: 1 }])
    check(`${T}：群內現貨`, '沒帶價格的舊頁面買現貨擋下（400）', oldWay.status === 400, `${oldWay.status} ${oldWay.data?.error ?? ''}`)

    // ---------- 3b 現貨只剩 1 張（L），B、C 同時搶：只有一人成功，還能賣不變負數 ----------
    const race = await Promise.all([shopOrderRaw('B', [{ skuId: sku.L, qty: 1 }]), shopOrderRaw('C', [{ skuId: sku.L, qty: 1 }])])
    const won = race.filter((r) => r.data?.success).length
    const [{ n: lSold }] = await q(
        `SELECT count(*)::int AS n FROM order_card_tickets t JOIN orders o ON o.id = t.order_id JOIN sales s ON s.id = o.sale_id WHERE s.box_id = $1 AND s.kind = 'SHOP' AND t.sku_id = $2 AND t.status = 'ACTIVE'`,
        [boxId, sku.L]
    )
    const leftL = (await must('A', 'GET', `/api/box/${R}`)).leftovers?.[sku.L] ?? 0
    check(`${T}：搶現貨`, '兩人同時搶最後 1 張：1 成功、1 失敗', won === 1 && race.some((r) => r.status === 409), race.map((r) => `${r.status} ${r.data?.error ?? '成功'}`).join('／'))
    check(`${T}：搶現貨`, 'L 只賣出 1 張、卡盒頁不再列', lSold === 1 && leftL === 0, `賣出 ${lSold}、還能買 ${leftL}`)

    // ---------- 5 群內現貨賣出後：重新公布擋下 ----------
    const rp3 = await api('admin', 'POST', `/api/admin/boxes/${R}/allocation`, {})
    check(`${T}：重新公布`, '群內現貨賣出後擋下', rp3.status === 409 && /群內現貨賣出|公布後/.test(rp3.data?.error ?? ''), rp3.data?.error)

    // ---------- 4b 群內現貨買的卡：群友不能申請退卡；店長代為退卡後回到還能賣、大廳張數跟著更新 ----------
    const winner = race[0].data?.success ? 'B' : 'C'
    const [wL] = await shopTicketsOf(winner, 'L')
    const selfReturn = await api(winner, 'POST', `/api/box/${R}/return-requests`, { ticketIds: [wL.id] })
    check(`${T}：群內現貨`, '群友申請退卡被擋下', selfReturn.status >= 400, `${selfReturn.status} ${selfReturn.data?.error ?? ''}`)
    const lobbyL = async () => (await must('A', 'GET', '/api/lobby/leftovers')).leftovers?.[R]?.total ?? 0
    const lobbyBefore = await lobbyL()
    const proxyL = await api('admin', 'POST', `/api/admin/boxes/${R}/shop-orders`, { action: 'return', ticketIds: [wL.id], reason: '整合測試：代為退卡' })
    const [wL2] = await q(`SELECT status FROM order_card_tickets WHERE id = $1`, [wL.id])
    const lobbyAfter = await lobbyL()
    check(`${T}：群內現貨`, '店長代為退卡：卡回到還能賣、大廳現貨張數立刻加 1', proxyL.data?.success && wL2.status === 'CANCELLED' && lobbyAfter === lobbyBefore + 1, `${proxyL.data?.message ?? proxyL.data?.error}／${lobbyBefore}→${lobbyAfter}`)

    // ---------- 1 多次改價＋結帳後買現貨：預購的退款不吃現貨、現貨維持下單價 ----------
    // A 結帳 S $100 → 修正成 80（退 20）→ 行情調整回 90 → A 買 1 張現貨 S（下單價 $90，另一張訂單結帳）→ 修正成 85：
    // 預購那張已退到 80 不再退；現貨那張是群內現貨的下單價，改群友價不影響（群內現貨沒有補結帳）
    const reprice = (price, kind) => must('admin', 'POST', `/api/admin/boxes/${R}/reprice`, { skuId: sku.S, price, kind, reason: `整合測試 ${kind} ${price}` })
    const priceAdj = () =>
        q(`SELECT a.amount FROM order_adjustments a JOIN orders o ON o.id = a.order_id WHERE o.sale_id = $1 AND o.user_id = $2 AND a.source = 'PRICE_CHANGE' ORDER BY a.id`, [
            saleId,
            jars.A.id,
        ])
    await must('A', 'POST', `/api/box/${R}/checkout`, { expectedTotal: 100 })
    await reprice(80, 'CORRECTION')
    await reprice(90, 'MARKET')
    const buyS = await shopOrderRaw('A', [{ skuId: sku.S, qty: 1 }])
    const [sShop] = await shopTicketsOf('A', 'S')
    const ckS = await api('A', 'POST', `/api/box/${R}/shop-checkout`, { orderId: sShop?.order_id, expectedTotal: 90 })
    await reprice(85, 'CORRECTION')
    const adj = (await priceAdj()).map((r) => r.amount)
    const sTickets = await ticketsOf('A', 'S')
    const [{ n: shopAdj }] = await q(`SELECT count(*)::int AS n FROM order_adjustments WHERE order_id = $1`, [sShop?.order_id ?? 0])
    check(`${T}：改價退款`, '結帳後買現貨：下單價 $90、另一張訂單結帳', buyS.data?.success && sShop?.price === 90 && ckS.data?.success, `${buyS.data?.error ?? ''} ${sShop?.price} ${ckS.data?.error ?? ''}`)
    check(`${T}：改價退款`, '預購只記第一次修正（退 20），現貨訂單沒有調整帳', JSON.stringify(adj) === '[-20]' && shopAdj === 0, `${JSON.stringify(adj)}／現貨 ${shopAdj} 筆`)
    check(`${T}：改價退款`, '預購那張已退 20', JSON.stringify(sTickets.map((t) => t.refunded)) === '[20]', JSON.stringify(sTickets.map((t) => t.refunded)))

    // ---------- 6 助手不能做管理員專屬的事（回 403），可以核准新會員 ----------
    const assistantTries = [
        ['定版', 'POST', `/api/admin/boxes/${R}/price-lock`, { lock: false }],
        ['封存', 'POST', `/api/admin/boxes/${R}/archive`, { archive: true }],
        ['改角色', 'PATCH', `/api/admin/users/${jars.B.id}`, { role: 'ADMIN' }],
        ['刪除卡盒', 'DELETE', `/api/admin/boxes/${R}`, undefined],
    ]
    for (const [label, method, p, body] of assistantTries) {
        const r = await api('E', method, p, body)
        check(`${T}：助手`, `助手不能${label}（403）`, r.status === 403, `${r.status} ${r.data?.error ?? ''}`)
    }
    await login('F', `測待審${stamp}`, 'PLAYER')
    await q(`UPDATE shop_members SET status = 'PENDING' WHERE user_id = $1`, [jars.F.id])
    const approveMember = await api('E', 'PATCH', `/api/admin/users/${jars.F.id}`, { status: 'APPROVED' })
    check(`${T}：助手`, '助手可以核准新會員', approveMember.data?.success, approveMember.data?.error ?? '')

    // ---------- 6 ?sale= 格式不對：查不到販售（404），不會退回成單卡預購 ----------
    const badArchive = await api('admin', 'POST', `/api/admin/boxes/${R}/archive?sale=undefined`, { archive: true })
    const badRuten = await api('admin', 'POST', `/api/admin/boxes/${R}/ruten?sale=abc`, { skuIds: [sku.M] })
    const [{ status: preStatus }] = await q(`SELECT status FROM sales WHERE id = $1`, [saleId])
    check(`${T}：?sale=`, '?sale=undefined 封存回 404，單卡預購沒被封存', badArchive.status === 404 && preStatus !== 'ARCHIVED', `${badArchive.status}；預購狀態 ${preStatus}`)
    check(`${T}：?sale=`, '?sale=abc 導出露天回 404', badRuten.status === 404, `${badRuten.status} ${badRuten.data?.error ?? ''}`)

    // ---------- 6 舊的露天上架：不能再建立、不能恢復；歷史頁看當時的露天價與張數，不是現在的 ----------
    const newStock = await api('admin', 'POST', `/api/admin/boxes/${R}/sales`, { kind: 'STOCK', items: [{ skuId: sku.K, qty: 1 }] })
    check(`${T}：露天上架`, '不能再建立上架露天（改到露天・庫存）', newStock.status === 400 && /露天・庫存/.test(newStock.data?.error ?? ''), newStock.data?.error)
    // 模擬搬移前的舊資料：一次已結束的露天上架，當時露天價 111、手上 2 張
    const [{ id: oldStock }] = await q(`INSERT INTO sales (box_id, kind, status, status_before_archive) VALUES ($1, 'STOCK', 'ARCHIVED', 'DRAFT') RETURNING id`, [boxId])
    await q(`INSERT INTO sale_items (sale_id, sku_id, pulled_qty, ruten_price) VALUES ($1, $2, 2, 111)`, [oldStock, sku.K])
    await must('admin', 'PUT', `/api/admin/boxes/${R}/ruten`, { items: [{ skuId: sku.K, rutenPrice: 222 }] })
    const hist = await must('admin', 'GET', `/api/admin/boxes/${R}/ruten?sale=${oldStock}`)
    const hk = hist.items?.find((i) => i.skuId === sku.K)
    check(`${T}：露天上架`, '已結束的露天上架看當時的露天價（111），現在改成 222 不影響', hist.box?.history === true && hk?.rutenPrice === 111, `history ${hist.box?.history}；露天價 ${hk?.rutenPrice}、張數 ${hk?.qty}`)
    const live = await must('admin', 'GET', `/api/admin/boxes/${R}/ruten`)
    check(`${T}：露天上架`, '現在的露天・庫存看品項上的露天價 222', live.items?.find((i) => i.skuId === sku.K)?.rutenPrice === 222)
    const histOp = await api('admin', 'PATCH', `/api/admin/boxes/${R}/ruten?sale=${oldStock}`, { op: 'restock', skuId: sku.K, qty: 1 })
    check(`${T}：露天上架`, '已結束的露天上架只能看（改庫存 409）', histOp.status === 409, histOp.data?.error)
    const restore = await api('admin', 'POST', `/api/admin/boxes/${R}/archive?sale=${oldStock}`, { archive: false })
    check(`${T}：露天上架`, '舊的露天上架不能恢復（已併進露天・庫存）', restore.status === 409, restore.data?.error)

    console.log(`規則測試盒 ${R}（販售 ${saleId}）`)
    return R
}
