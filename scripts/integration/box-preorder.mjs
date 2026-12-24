// 整合測試：整盒預購（純 API），用獨立的測試盒 ZBOXxxxx（沒有卡表）
// 1 開團（階梯、每人上限、成本價）；0 卡表的卡盒頁不 404
// 2 隱私：助手看不到成本價、專屬設定訂單的金額、會員專屬價；群友回應不含成本價與別人的單價
// 3 喊單：每人上限、全團盒數套階梯、減少從最後退、加喊發新號碼牌；叫貨後不能自己改
// 4 公布到貨（砍單）依號碼牌配盒；代為退盒遞補；停用會員退回並遞補；已結帳、被退過的不遞補
// 5 結帳：金額不符回 PRICE_CHANGED；覆寫價優先、結帳後不能再改；已結帳退盒自動開退款
// 6 財務、退款清單、提醒：整盒預購只給管理員；助手不能確認有專屬設定訂單的收款
export async function runBoxPreorder({ api, must, q, check, login, jars, stamp }) {
    const X = `ZBOX${stamp}`
    const T = '整盒預購'
    const COST = 1777 // 成本價：挑一個不會在其他欄位出現的數字，方便檢查回應裡有沒有漏
    await login('E', '測助手', 'ASSISTANT')
    // W1～W4：這段專用的群友（W3 成本價元老、W4 之後會被停用再恢復）
    for (const k of ['W1', 'W2', 'W3', 'W4']) await login(k, `測整${k}${stamp}`, 'PLAYER')
    const base = `/api/admin/boxes/${X}/box-preorder`
    const mine = `/api/box/${X}/box-preorder`

    // ---------- 1 開團 ----------
    await must('admin', 'POST', '/api/admin/boxes', { code: X, name: `整合測試整盒 ${X}`, releaseDate: new Date().toISOString() })
    const byAssistant = await api('E', 'POST', base, { basePrice: 2500, openAt: new Date().toISOString(), closeAt: new Date(Date.now() + 3_600_000).toISOString() })
    check(`${T}：開團`, '助手不能開整盒預購', byAssistant.status === 403, byAssistant.data?.error)
    const raised = await api('admin', 'POST', base, { basePrice: 2500, tiers: [{ minBoxes: 3, unitPrice: 2600 }], openAt: new Date().toISOString(), closeAt: new Date(Date.now() + 3_600_000).toISOString() })
    check(`${T}：開團`, '階梯價要比基準價便宜', raised.status === 400, raised.data?.error)
    await must('admin', 'POST', base, {
        basePrice: 2500,
        tiers: [
            { minBoxes: 3, unitPrice: 2400 },
            { minBoxes: 5, unitPrice: 2300 },
        ],
        openAt: new Date(Date.now() - 60_000).toISOString(),
        closeAt: new Date(Date.now() + 3_600_000).toISOString(),
        maxPerUser: 2,
        costPrice: COST,
        publish: true,
    })
    const page = await fetch(`${(await import('../cdp/safety.mjs')).BASE_URL}/box/${X}`)
    check(`${T}：開團`, '還沒匯入卡表、只開整盒預購的卡盒頁不會 404', page.status === 200, String(page.status))
    const up = await api('admin', 'PATCH', base, { action: 'update', basePrice: 2600, tiers: [], openAt: new Date(Date.now() - 60_000).toISOString(), closeAt: new Date(Date.now() + 3_600_000).toISOString() })
    check(`${T}：開團`, '開放後價格只能調降', up.status === 409 && /只能調降/.test(up.data?.error ?? ''), up.data?.error)

    // W3 成本價元老
    const termByAssistant = await api('E', 'PUT', `/api/admin/users/${jars.W3.id}/private-terms`, { term: { discountType: 'COST' } })
    check(`${T}：隱私`, '助手不能設定會員專屬價', termByAssistant.status === 403, termByAssistant.data?.error)
    await must('admin', 'PUT', `/api/admin/users/${jars.W3.id}/private-terms`, { term: { discountType: 'COST' }, note: '元老' })

    // ---------- 3 喊單 ----------
    const over = await api('W1', 'POST', mine, { qty: 3 })
    check(`${T}：喊單`, '超過每人上限被擋', over.status === 400 && /最多喊 2 盒/.test(over.data?.error ?? ''), over.data?.error)
    await must('W1', 'POST', mine, { qty: 2 }) // #1 #2
    await must('W2', 'POST', mine, { qty: 1 }) // #3
    await must('W3', 'POST', mine, { qty: 1 }) // #4
    await must('W4', 'POST', mine, { qty: 1 }) // #5
    await must('W1', 'POST', mine, { qty: 1 }) // 退 #2
    const v1 = await must('W1', 'POST', mine, { qty: 2 }) // 加 #6
    check(`${T}：喊單`, '減少從最後喊的退、加喊發新號碼牌', JSON.stringify(v1.mine?.ticketNos) === '[1,6]', JSON.stringify(v1.mine?.ticketNos))
    check(`${T}：喊單`, '全團 5 盒套到「5 盒起 $2,300」', v1.sale?.total === 5 && v1.sale?.groupPrice === 2300, `${v1.sale?.total} / ${v1.sale?.groupPrice}`)

    // ---------- 2 隱私 ----------
    const w1View = await api('W1', 'GET', mine)
    const w3View = await must('W3', 'GET', mine)
    check(`${T}：隱私`, '群友的回應不含成本價', !JSON.stringify(w1View.data).includes(String(COST)))
    check(`${T}：隱私`, '成本價元老只看到自己的每盒價（成本價），標成專屬', w3View.myPrice?.unitPrice === COST && w3View.myPrice?.special === true, JSON.stringify(w3View.myPrice))
    const asView = await must('E', 'GET', base)
    const w3Row = asView.orders.find((o) => o.userId === jars.W3.id)
    check(
        `${T}：隱私`,
        '助手看不到成本價、會員折扣，有專屬設定的訂單沒有金額（由管理員收款）',
        !('costPrice' in asView.sale) && !('hasCostMembers' in asView) && w3Row?.adminOnly === true && w3Row?.unitPrice === null && !('term' in w3Row) && !JSON.stringify(asView).includes(String(COST)),
        JSON.stringify(w3Row)
    )
    const adView = await must('admin', 'GET', base)
    check(`${T}：隱私`, '管理員看得到成本價與會員折扣', adView.sale.costPrice === COST && adView.orders.find((o) => o.userId === jars.W3.id)?.term?.discountType === 'COST')
    const users = await must('E', 'GET', '/api/admin/users')
    check(`${T}：隱私`, '助手的會員清單沒有專屬價欄位', users.users.every((u) => !('privateTerm' in u)))
    const ovByAssistant = await api('E', 'POST', `${base}/orders`, { action: 'override', orderId: w3Row.orderId, price: 100 })
    check(`${T}：隱私`, '助手不能覆寫單價', ovByAssistant.status === 403, ovByAssistant.data?.error)

    // ---------- 3 叫貨 ----------
    await must('admin', 'PATCH', base, { action: 'close' })
    const late = await api('W2', 'POST', mine, { qty: 0 })
    check(`${T}：叫貨`, '叫貨後群友不能自己退', late.status === 409, late.data?.error)

    // ---------- 4 公布到貨（砍單：實到 3 盒）----------
    await must('admin', 'PATCH', base, { action: 'arrive', arrived: 3, finalPrice: 2350 })
    const allocated = async (who) => (await must(who, 'GET', mine)).mine?.allocated ?? 0
    check(`${T}：配盒`, '依號碼牌配 3 盒：W1 #1、W2 #3、W3 #4；W4 #5 與 W1 #6 沒配到', (await allocated('W1')) === 1 && (await allocated('W2')) === 1 && (await allocated('W3')) === 1 && (await allocated('W4')) === 0)

    // 代為退 W2（沒結帳）→ 遞補下一個號碼牌 W4 #5
    const w2Order = adView.orders.find((o) => o.userId === jars.W2.id).orderId
    const noReason = await api('admin', 'POST', `${base}/orders`, { action: 'return', orderId: w2Order, count: 1, reason: '' })
    check(`${T}：退盒`, '代為退盒要填原因', noReason.status === 400)
    await must('admin', 'POST', `${base}/orders`, { action: 'return', orderId: w2Order, count: 1, reason: '整合測試：群友說不要了' })
    check(`${T}：退盒`, '退掉的配盒遞補給下一個號碼牌（W4）', (await allocated('W4')) === 1 && (await allocated('W2')) === 0)

    // 停用 W4 → 配到沒結帳的退回、遞補給 W1 #6
    const dis = await must('admin', 'PATCH', `/api/admin/users/${jars.W4.id}`, { status: 'DISABLED' })
    check(`${T}：停用`, '停用會員退回配到沒結帳的盒子並遞補（W1 補到第 2 盒）', (await allocated('W1')) === 2 && /整盒預購/.test(dis.message ?? ''), dis.message)
    await must('admin', 'PATCH', `/api/admin/users/${jars.W4.id}`, { status: 'APPROVED' })
    check(`${T}：停用`, '恢復後被退過的人不會再補回', (await allocated('W4')) === 0)

    // ---------- 5 結帳 ----------
    const wrong = await api('W1', 'POST', `${mine}/checkout`, { expectedTotal: 1 })
    check(`${T}：結帳`, '金額不符回 PRICE_CHANGED', wrong.status === 409 && wrong.data?.code === 'PRICE_CHANGED', wrong.data?.error)
    await must('W1', 'POST', `${mine}/checkout`, { expectedTotal: 4700 })
    const w3Order = w3Row.orderId
    await must('admin', 'POST', `${base}/orders`, { action: 'override', orderId: w3Order, price: 1800 })
    const stale = await api('W3', 'POST', `${mine}/checkout`, { expectedTotal: COST })
    check(`${T}：結帳`, '店長改了單價，照舊金額結帳回 PRICE_CHANGED', stale.status === 409 && stale.data?.code === 'PRICE_CHANGED')
    await must('W3', 'POST', `${mine}/checkout`, { expectedTotal: 1800 })
    const lockedOv = await api('admin', 'POST', `${base}/orders`, { action: 'override', orderId: w3Order, price: 1000 })
    check(`${T}：結帳`, '已結帳的訂單不能再改覆寫價', lockedOv.status === 409, lockedOv.data?.error)
    const snap = await q(`SELECT checkout_total, box_unit_price_snapshot FROM orders WHERE id = $1`, [w3Order])
    check(`${T}：結帳`, '覆寫價優先（比成本價高也用覆寫）、鎖在結帳單價', snap[0]?.checkout_total === 1800 && snap[0]?.box_unit_price_snapshot === 1800, JSON.stringify(snap[0]))

    // ---------- 6 收款、退款、財務的隱私 ----------
    const confirmByAssistant = await api('E', 'POST', `${base}/orders`, { action: 'confirmPaid', orderId: w3Order })
    check(`${T}：收款`, '助手不能確認有專屬設定訂單的收款', confirmByAssistant.status === 403, confirmByAssistant.data?.error)
    const w1Order = adView.orders.find((o) => o.userId === jars.W1.id).orderId
    const confirmW1 = await api('E', 'POST', `${base}/orders`, { action: 'confirmPaid', orderId: w1Order })
    check(`${T}：收款`, '一般訂單助手可以確認收款', confirmW1.data?.success, confirmW1.data?.error)
    await must('admin', 'POST', `${base}/orders`, { action: 'return', orderId: w3Order, count: 1, reason: '整合測試：已結帳退盒' })
    const refund = await q(`SELECT amount, status FROM order_adjustments WHERE order_id = $1`, [w3Order])
    check(`${T}：退盒`, '已結帳的退盒自動開退款（退 $1,800）', refund.length === 1 && refund[0].amount === -1800 && refund[0].status === 'OPEN', JSON.stringify(refund))
    const asAdj = await must('E', 'GET', '/api/admin/adjustments')
    const adAdj = await must('admin', 'GET', '/api/admin/adjustments')
    const hasBox = (list) => JSON.stringify(list).includes(X)
    check(`${T}：財務`, '退款清單：助手看不到整盒預購的退款、管理員看得到', !hasBox(asAdj) && hasBox(adAdj))
    const asFin = await must('E', 'GET', '/api/admin/finance')
    const adFin = await must('admin', 'GET', '/api/admin/finance')
    check(
        `${T}：財務`,
        '財務頁：助手的回應沒有整盒預購那一列，管理員有',
        !asFin.boxes.some((b) => b.code === X) && adFin.boxes.some((b) => b.code === X && b.kind === 'BOX_PREORDER'),
    )
    const refundId = (await q(`SELECT id FROM order_adjustments WHERE order_id = $1`, [w3Order]))[0].id
    const closeByAssistant = await api('E', 'POST', `/api/admin/adjustments/${refundId}`, { note: '助手試試' })
    check(`${T}：財務`, '助手不能結清整盒預購的退款', closeByAssistant.status === 404)
    const myW1 = await must('W1', 'GET', '/api/my/orders')
    const row = myW1.boxOrders?.find((b) => b.code === X)
    check(`${T}：我的訂單`, '我的訂單列出整盒預購：配到 2 盒、$4,700、已結帳不用再結', row?.allocated === 2 && row?.total === 4700 && row?.needsCheckout === false, JSON.stringify(row))

    // 結束
    await must('admin', 'POST', `/api/admin/adjustments/${refundId}`, { note: '整合測試結清' })
    await must('admin', 'PATCH', base, { action: 'archive' })
    const after = await api('W2', 'GET', mine)
    check(`${T}：結束`, '結束後群友卡盒頁看不到整盒預購', after.status === 404)
    const extra = await runBoxExtra({ api, must, q, check, jars, stamp, T })
    const forCdp = await leaveBoxesForCdp({ must, q, login, jars, stamp })
    return { code: X, extra, forCdp }
}

// 補充：已結帳有沒配到的號碼牌時代為退盒、取消專屬價後舊單仍只給管理員、取消收款只限管理員、財務頁手動退款／補收、歷史不列 0 盒空單
// 另一盒 ZBXCxxxx；號碼牌：W1 #1、W3 #2、W2 #3、W1 #4，W4 #5 叫貨前自己取消；實到 3 盒 → W1 #4 沒配到
async function runBoxExtra({ api, must, q, check, jars, stamp, T }) {
    const X = `ZBXC${stamp}`
    const base = `/api/admin/boxes/${X}/box-preorder`
    const mine = `/api/box/${X}/box-preorder`
    await must('admin', 'POST', '/api/admin/boxes', { code: X, name: `整合測試整盒補充 ${X}`, releaseDate: new Date().toISOString() })
    await must('admin', 'POST', base, {
        basePrice: 1000,
        tiers: [],
        openAt: new Date(Date.now() - 60_000).toISOString(),
        closeAt: new Date(Date.now() + 3_600_000).toISOString(),
        costPrice: 800,
        publish: true,
    })
    await must('admin', 'PUT', `/api/admin/users/${jars.W3.id}/private-terms`, { term: { discountType: 'COST' } })
    await must('W1', 'POST', mine, { qty: 1 })
    await must('W3', 'POST', mine, { qty: 1 })
    await must('W2', 'POST', mine, { qty: 1 })
    await must('W1', 'POST', mine, { qty: 2 })
    await must('W4', 'POST', mine, { qty: 1 })
    await must('W4', 'POST', mine, { qty: 0 })
    await must('admin', 'PATCH', base, { action: 'close' })
    await must('admin', 'PATCH', base, { action: 'arrive', arrived: 3, finalPrice: 1000 })
    await must('W1', 'POST', `${mine}/checkout`, { expectedTotal: 1000 })
    await must('W3', 'POST', `${mine}/checkout`, { expectedTotal: 800 })
    await must('W2', 'POST', `${mine}/checkout`, { expectedTotal: 1000 })
    const view = await must('admin', 'GET', base)
    const orderOf = (who) => view.orders.find((o) => o.userId === jars[who].id).orderId
    const [w1, w2, w3] = [orderOf('W1'), orderOf('W2'), orderOf('W3')]

    // 1 已結帳：只能退配到的盒子
    const tooMany = await api('admin', 'POST', `${base}/orders`, { action: 'return', orderId: w1, count: 2, reason: '整合測試' })
    check(`${T}：已結帳退盒`, '已結帳的單只能退配到的盒數（W1 配到 1 盒，退 2 盒被擋）', tooMany.status === 400, tooMany.data?.error)
    await must('admin', 'POST', `${base}/orders`, { action: 'return', orderId: w1, count: 1, reason: '整合測試：已結帳退配到的' })
    const w1Tickets = await q(`SELECT ticket_no, status, is_allocated FROM box_tickets WHERE order_id = $1 ORDER BY ticket_no`, [w1])
    const w1Refund = await q(`SELECT amount FROM order_adjustments WHERE order_id = $1 AND status = 'OPEN'`, [w1])
    check(
        `${T}：已結帳退盒`,
        '退掉的是配到的 #1、開退款 $1,000；沒配到的 #4 留著，已結帳不遞補給自己',
        w1Tickets[0]?.status === 'CANCELLED' && w1Tickets[1]?.status === 'ACTIVE' && !w1Tickets[1]?.is_allocated && w1Refund.length === 1 && w1Refund[0].amount === -1000,
        JSON.stringify({ w1Tickets, w1Refund })
    )

    // 2 取消元老設定後，已結帳舊單鎖定的成本價仍不給助手
    await must('admin', 'PUT', `/api/admin/users/${jars.W3.id}/private-terms`, { term: null })
    const asView = await must('E', 'GET', base)
    const w3Row = asView.orders.find((o) => o.orderId === w3)
    check(`${T}：隱私`, '取消專屬價後，舊單（鎖定 $800）助手仍看不到金額', w3Row?.adminOnly === true && w3Row?.unitPrice === null && w3Row?.total === null, JSON.stringify(w3Row))
    const asConfirm = await api('E', 'POST', `${base}/orders`, { action: 'confirmPaid', orderId: w3 })
    check(`${T}：隱私`, '取消專屬價後，助手仍不能確認舊單收款', asConfirm.status === 403, asConfirm.data?.error)

    // 3 取消收款只限管理員
    await must('E', 'POST', `${base}/orders`, { action: 'confirmPaid', orderId: w2 })
    const asCancel = await api('E', 'POST', `${base}/orders`, { action: 'cancelPaid', orderId: w2 })
    const adCancel = await api('admin', 'POST', `${base}/orders`, { action: 'cancelPaid', orderId: w2 })
    check(`${T}：收款`, '助手可以確認一般整盒訂單收款，但取消收款只限管理員', asCancel.status === 403 && adCancel.data?.success, `${asCancel.status} / ${adCancel.data?.error ?? ''}`)

    // 4 財務頁手動開退款／補收
    const adj = { boxCode: X, userId: jars.W2.id, amount: 30, direction: 'CHARGE', reason: '整合測試：運費' }
    const asBox = await api('E', 'POST', '/api/admin/adjustments', { ...adj, saleKind: 'BOX_PREORDER' })
    const asDefault = await api('E', 'POST', '/api/admin/adjustments', adj)
    check(`${T}：手動補收`, '助手不能掛到整盒預購（指定整盒被擋、預設只找單卡預購的單）', asBox.status === 403 && asDefault.status === 404, `${asBox.status} / ${asDefault.status}`)
    const adBox = await api('admin', 'POST', '/api/admin/adjustments', { ...adj, saleKind: 'BOX_PREORDER' })
    const w2Adj = await q(`SELECT amount FROM order_adjustments WHERE order_id = $1`, [w2])
    check(`${T}：手動補收`, '管理員可以對整盒預購的單手動補收', adBox.data?.success && w2Adj.some((a) => a.amount === 30), adBox.data?.error)

    // 5 結束後歷史不列 0 盒空單
    for (const a of await q(`SELECT a.id FROM order_adjustments a JOIN orders o ON o.id = a.order_id WHERE o.sale_id = (SELECT s.id FROM sales s JOIN boxes b ON b.id = s.box_id WHERE b.code = $1 AND s.kind = 'BOX_PREORDER') AND a.status = 'OPEN'`, [X])) {
        await must('admin', 'POST', `/api/admin/adjustments/${a.id}`, { note: '整合測試結清' })
    }
    await must('admin', 'PATCH', base, { action: 'archive' })
    const w4Hist = await must('W4', 'GET', '/api/my/orders?history=1')
    const w1Hist = await must('W1', 'GET', '/api/my/orders?history=1')
    check(
        `${T}：歷史`,
        '已結束的整盒預購：叫貨前自己全取消的 W4 不列，曾結帳的 W1 有列',
        !(w4Hist.boxOrders ?? []).some((b) => b.code === X) && (w1Hist.boxOrders ?? []).some((b) => b.code === X),
        JSON.stringify((w4Hist.boxOrders ?? []).map((b) => b.code))
    )
    const disable = await runBoxDisable({ api, must, check, jars, stamp, T })
    return { code: X, disable }
}

// 停用再核准恢復排隊、有人沒結帳不能結束
// 另一盒 ZBXDxxxx；號碼牌：W4 #1 #2、W2 #3、W1 #4；實到 1 盒 → W4 #1 配到
async function runBoxDisable({ api, must, check, jars, stamp, T }) {
    const X = `ZBXD${stamp}`
    const base = `/api/admin/boxes/${X}/box-preorder`
    const mine = `/api/box/${X}/box-preorder`
    const allocated = async (who) => (await must(who, 'GET', mine)).mine?.allocated ?? 0
    await must('admin', 'POST', '/api/admin/boxes', { code: X, name: `整合測試整盒停用 ${X}`, releaseDate: new Date().toISOString() })
    await must('admin', 'POST', base, { basePrice: 1000, tiers: [], openAt: new Date(Date.now() - 60_000).toISOString(), closeAt: new Date(Date.now() + 3_600_000).toISOString(), publish: true })
    await must('W4', 'POST', mine, { qty: 2 })
    await must('W2', 'POST', mine, { qty: 1 })
    await must('W1', 'POST', mine, { qty: 1 })
    await must('admin', 'PATCH', base, { action: 'close' })
    await must('admin', 'PATCH', base, { action: 'arrive', arrived: 1, finalPrice: 1000 })

    const early = await api('admin', 'PATCH', base, { action: 'archive' })
    check(`${T}：結束`, '有人配到盒子還沒結帳（一般群友）不能結束', early.status === 409 && /還沒結帳/.test(early.data?.error ?? ''), early.data?.error)

    // 停用 W4 → #1 退回，跳過 W4 自己的 #2，補給 W2 #3
    await must('admin', 'PATCH', `/api/admin/users/${jars.W4.id}`, { status: 'DISABLED' })
    await must('admin', 'PATCH', `/api/admin/users/${jars.W4.id}`, { status: 'APPROVED' })
    check(`${T}：停用`, '停用退回跳過停用者自己排隊的號碼牌，補給下一位（W2）', (await allocated('W2')) === 1 && (await allocated('W4')) === 0)

    // 代為退 W2 → 重新核准的 W4 #2 排在 W1 #4 前面，恢復排隊補到
    const view = await must('admin', 'GET', base)
    const w2 = view.orders.find((o) => o.userId === jars.W2.id).orderId
    await must('admin', 'POST', `${base}/orders`, { action: 'return', orderId: w2, count: 1, reason: '整合測試：停用後恢復排隊' })
    check(`${T}：停用`, '重新核准後沒配到的號碼牌恢復排隊（W4 #2 先於 W1 #4 補到）', (await allocated('W4')) === 1 && (await allocated('W1')) === 0)

    await must('W4', 'POST', `${mine}/checkout`, { expectedTotal: 1000 })
    const done = await api('admin', 'PATCH', base, { action: 'archive' })
    const active = await must('W4', 'GET', '/api/my/orders')
    const hist = await must('W4', 'GET', '/api/my/orders?history=1')
    check(
        `${T}：結束`,
        '配到的都結帳後可以結束；我的訂單只出現在已結束、不在進行中',
        done.data?.success && !(active.boxOrders ?? []).some((b) => b.code === X) && (hist.boxOrders ?? []).some((b) => b.code === X),
        done.data?.error
    )
    return { code: X }
}

// 留給 CDP 巡檢看的兩盒（不結束，由 integration:clean 清）；CDP 群友用 CDP 巡檢的同一個暱稱登入，兩盒都有他的訂單
// ZBXL 喊單中：同時開單卡預購（卡盒頁出現單卡／整盒分頁）、有階梯、有人喊 → 大廳整盒區、卡盒頁的階梯與步進器
// ZBXP 已公布到貨：W3 成本價元老（專屬價訂單）#1、CDP 群友 #2 #3、W1 #4，實到 2 盒 → W3 配 1、CDP 配 1 / 2，都沒結帳
//      → 我的訂單的整盒卡片、後台管理頁（一般訂單＋專屬價訂單）、財務頁；助手看不到成本價與專屬價訂單金額
async function leaveBoxesForCdp({ must, q, login, jars, stamp }) {
    await login('CDP', 'CDP巡檢群友', 'PLAYER')
    const open = async (code, name, extra = {}) => {
        await must('admin', 'POST', '/api/admin/boxes', { code, name, releaseDate: new Date().toISOString() })
        await must('admin', 'POST', `/api/admin/boxes/${code}/box-preorder`, {
            basePrice: 2000,
            tiers: [
                { minBoxes: 3, unitPrice: 1900 },
                { minBoxes: 6, unitPrice: 1800 },
            ],
            openAt: new Date(Date.now() - 60_000).toISOString(),
            closeAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
            maxPerUser: 3,
            publish: true,
            ...extra,
        })
    }
    const L = `ZBXL${stamp}`
    await open(L, `整合測試整盒（CDP 喊單中） ${L}`)
    await must('admin', 'POST', `/api/admin/boxes/${L}/cards`, { cardNumber: `${L}-001`, name: '卡L', rarities: ['R'] })
    const [sku] = await q(`SELECT s.id FROM card_skus s JOIN cards c ON c.id = s.card_id JOIN boxes b ON b.id = c.box_id WHERE b.code = $1`, [L])
    await must('admin', 'POST', `/api/admin/boxes/${L}/sales`, {
        kind: 'PREORDER',
        openAt: new Date(Date.now() - 60_000).toISOString(),
        closeAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        skuIds: [sku.id],
        publish: true,
    })
    await must('CDP', 'POST', `/api/box/${L}/box-preorder`, { qty: 2 })
    await must('W1', 'POST', `/api/box/${L}/box-preorder`, { qty: 1 })

    const P = `ZBXP${stamp}`
    await open(P, `整合測試整盒（CDP 待結帳） ${P}`, { costPrice: CDP_COST })
    await must('admin', 'PUT', `/api/admin/users/${jars.W3.id}/private-terms`, { term: { discountType: 'COST' }, note: 'CDP 巡檢：專屬價訂單' })
    await must('W3', 'POST', `/api/box/${P}/box-preorder`, { qty: 1 })
    await must('CDP', 'POST', `/api/box/${P}/box-preorder`, { qty: 2 })
    await must('W1', 'POST', `/api/box/${P}/box-preorder`, { qty: 1 })
    await must('admin', 'PATCH', `/api/admin/boxes/${P}/box-preorder`, { action: 'close' })
    await must('admin', 'PATCH', `/api/admin/boxes/${P}/box-preorder`, { action: 'arrive', arrived: 2, finalPrice: 2000 })
    return { open: L, published: P }
}

// CDP 檢查助手畫面不能出現的成本價（$1,555），兩邊要一致
export const CDP_COST = 1555
