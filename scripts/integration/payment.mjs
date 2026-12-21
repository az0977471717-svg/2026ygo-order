// 整合測試：確認收款、代結帳並收款、調低開出張數要不要填原因（純 API），用獨立的測試盒 ZPAYxxxx
// 1 調低張數：沒人排隊不用填原因、群友也看不到；有人排隊沒填原因被擋；超配（低於已配張數）仍允許
// 2 群友自己結帳 → 待店長確認；助手確認收款；助手不能取消、管理員可以
// 另：有剩卡沒定價：定版不擋，後台回傳數量給確認視窗與橫幅提醒
// 3 代結帳並收款：金額不符被擋、成功後已結帳＋已收款、操作紀錄記 byAdmin；已結帳的人不能再代結帳
export async function runPayment({ api, must, q, check, login, jars, key, sleep, stamp }) {
    const X = `ZPAY${stamp}`
    const T = '收款'
    await login('E', '測助手', 'ASSISTANT')
    await must('admin', 'POST', '/api/admin/boxes', { code: X, name: `整合測試收款 ${X}`, releaseDate: new Date().toISOString() })
    const names = ['P', 'Q', 'S', 'L'] // L：沒人訂、不定價，公布後是沒定價的剩卡
    for (const [i, k] of names.entries()) {
        await must('admin', 'POST', `/api/admin/boxes/${X}/cards`, { cardNumber: `${X}-00${i + 1}`, name: `收款${k}`, rarities: ['R'] })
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
    const [{ id: saleId, box_id: boxId }] = await q(`SELECT s.id, s.box_id FROM sales s JOIN boxes b ON b.id = s.box_id WHERE b.code = $1`, [X])
    // A：P、Q；B：S、P（P 只開 1 張，B 排隊）
    await must('A', 'POST', '/api/order', { boxId, items: [{ skuId: sku.P, qty: 1 }, { skuId: sku.Q, qty: 1 }], submissionKey: key() })
    await must('B', 'POST', '/api/order', { boxId, items: [{ skuId: sku.S, qty: 1 }, { skuId: sku.P, qty: 1 }], submissionKey: key() })
    await must('admin', 'PATCH', `/api/admin/boxes/${X}`, { closeNow: true })
    await sleep(1200)
    await must('admin', 'PUT', `/api/admin/boxes/${X}/allocation`, { items: [{ skuId: sku.P, pulledQty: 1 }, { skuId: sku.Q, pulledQty: 3 }, { skuId: sku.S, pulledQty: 1 }, { skuId: sku.L, pulledQty: 2 }] })
    await must('admin', 'PUT', `/api/admin/boxes/${X}/prices`, { items: [{ skuId: sku.P, price: 100 }, { skuId: sku.Q, price: 50 }, { skuId: sku.S, price: 30 }] })
    await must('admin', 'POST', `/api/admin/boxes/${X}/allocation`, {})

    // ---------- 1 調低開出張數 ----------
    const q1 = await api('admin', 'PUT', `/api/admin/boxes/${X}/allocation`, { items: [{ skuId: sku.Q, pulledQty: 1, expected: 3 }] })
    const qLog = await q(`SELECT after_val FROM audit_logs WHERE sale_id = $1 AND action_type = 'PULLED_QTY_DECREASE' AND sku_id = $2`, [saleId, sku.Q])
    check(`${T}：調低`, '沒人排隊（Q 只剩卡變少）不用填原因，照樣記操作紀錄', q1.data?.success && qLog.length === 1, q1.data?.error)
    const p1 = await api('admin', 'PUT', `/api/admin/boxes/${X}/allocation`, { items: [{ skuId: sku.P, pulledQty: 0, expected: 1 }] })
    check(`${T}：調低`, '有人排隊（P 的 B）沒填原因被擋', p1.status === 409 && /排隊/.test(p1.data?.error ?? ''), p1.data?.error)
    const p2 = await api('admin', 'PUT', `/api/admin/boxes/${X}/allocation`, { items: [{ skuId: sku.P, pulledQty: 0, expected: 1 }], reason: '整合測試：卡片損壞' })
    check(`${T}：調低`, '填了原因可以調到比已配還少（超配）', p2.data?.success, p2.data?.error)
    await must('admin', 'PUT', `/api/admin/boxes/${X}/allocation`, { items: [{ skuId: sku.P, pulledQty: 1, expected: 0 }] })
    const bP = await q(`SELECT t.is_allocated FROM order_card_tickets t JOIN orders o ON o.id = t.order_id WHERE o.sale_id = $1 AND o.user_id = $2 AND t.sku_id = $3`, [saleId, jars.B.id, sku.P])
    check(`${T}：調低`, '超配後調回原本張數，不會多配給排隊的 B', bP[0] && !bP[0].is_allocated)
    const bView = await must('B', 'GET', `/api/my/orders/${X}`)
    check(
        `${T}：調低`,
        '排隊的群友只看到有填原因的調低',
        (bView.qtyChanges ?? []).length === 1 && bView.qtyChanges[0].reason === '整合測試：卡片損壞',
        JSON.stringify(bView.qtyChanges)
    )
    await must('admin', 'POST', `/api/admin/boxes/${X}/price-lock`, { lock: true })
    // 定版後群友卡盒頁才把沒定價的剩卡列為不能買
    const skus = await must('admin', 'GET', `/api/admin/boxes/${X}/skus`)
    const boxView = await must('A', 'GET', `/api/box/${X}`)
    check(
        `${T}：剩卡沒定價`,
        '定版不擋；後台回傳沒定價的剩卡 1 項（L），群友卡盒頁同一項不能買',
        skus.box?.unpricedLeftoverCount === 1 && JSON.stringify(boxView.unpricedLeftovers) === JSON.stringify([sku.L]),
        `${skus.box?.unpricedLeftoverCount} / ${JSON.stringify(boxView.unpricedLeftovers)}`
    )

    // ---------- 2 群友結帳 → 助手確認收款 → 取消 ----------
    await must('A', 'POST', `/api/box/${X}/checkout`, { expectedTotal: 150 })
    const bills = await must('E', 'GET', `/api/admin/boxes/${X}/player-bills`)
    const aRow = bills.players.find((p) => p.userId === jars.A.id)
    check(`${T}：確認`, '群友結帳後是「待店長確認」', aRow?.checkedOutAt && !aRow.paidConfirmedAt && aRow.checkoutTotal === 150, JSON.stringify(aRow))
    const aMine = await must('A', 'GET', `/api/my/orders/${X}`)
    check(`${T}：確認`, '我的訂單看到還沒確認', aMine.checkout && aMine.checkout.paidConfirmedAt === null)
    const conf = await must('E', 'POST', `/api/admin/boxes/${X}/payments`, { action: 'confirm', userIds: [jars.A.id, jars.B.id] })
    const [aOrd] = await q(`SELECT paid_confirmed_at, paid_confirmed_by FROM orders WHERE sale_id = $1 AND user_id = $2`, [saleId, jars.A.id])
    check(`${T}：確認`, '助手可以確認收款；還沒結帳的 B 略過', conf.confirmed === 1 && aOrd.paid_confirmed_at && aOrd.paid_confirmed_by === jars.E.id && /略過 1 位/.test(conf.message), conf.message)
    const aMine2 = await must('A', 'GET', `/api/my/orders/${X}`)
    check(`${T}：確認`, '我的訂單看到店長已確認收款', !!aMine2.checkout?.paidConfirmedAt)
    const again = await must('admin', 'POST', `/api/admin/boxes/${X}/payments`, { action: 'confirm', userIds: [jars.A.id] })
    check(`${T}：確認`, '重複確認不會再記一次', again.confirmed === 0, again.message)
    const eCancel = await api('E', 'POST', `/api/admin/boxes/${X}/payments`, { action: 'cancel', userId: jars.A.id })
    check(`${T}：取消`, '助手不能取消收款（403）', eCancel.status === 403, eCancel.data?.error)
    await must('admin', 'POST', `/api/admin/boxes/${X}/payments`, { action: 'cancel', userId: jars.A.id })
    const [aOrd2] = await q(`SELECT paid_confirmed_at FROM orders WHERE sale_id = $1 AND user_id = $2`, [saleId, jars.A.id])
    const logs = await q(`SELECT action_type FROM audit_logs WHERE sale_id = $1 AND action_type IN ('PAYMENT_CONFIRM', 'PAYMENT_CANCEL') ORDER BY id`, [saleId])
    // 再確認一次，然後同時送兩次取消（模擬兩人同時按或連點）
    await must('admin', 'POST', `/api/admin/boxes/${X}/payments`, { action: 'confirm', userIds: [jars.A.id] })
    const cancelOnce = () => api('admin', 'POST', `/api/admin/boxes/${X}/payments`, { action: 'cancel', userId: jars.A.id })
    const [c1, c2] = await Promise.all([cancelOnce(), cancelOnce()])
    const cancels = await q(`SELECT count(*)::int n FROM audit_logs WHERE sale_id = $1 AND action_type = 'PAYMENT_CANCEL'`, [saleId])
    check(`${T}：取消`, '同時按兩次取消只記一筆、另一次回「還沒有確認收款」', [c1, c2].filter((r) => r.data?.success).length === 1 && cancels[0].n === 2 && [c1, c2].some((r) => r.status === 409), `${c1.status}/${c2.status} 取消紀錄 ${cancels[0].n}`)
    check(`${T}：取消`, '管理員取消後回到待確認，紀錄有確認與取消', aOrd2.paid_confirmed_at === null && logs.map((l) => l.action_type).join() === 'PAYMENT_CONFIRM,PAYMENT_CANCEL', logs.map((l) => l.action_type).join())

    // ---------- 3 代結帳並收款（B：S 30 元） ----------
    const wrong = await api('admin', 'POST', `/api/admin/boxes/${X}/payments`, { action: 'checkout', userId: jars.B.id, expectedTotal: 999 })
    check(`${T}：代結帳`, '金額和目前不符被擋', wrong.status === 409 && wrong.data?.code === 'PRICE_CHANGED', wrong.data?.error)
    const proxy = await api('E', 'POST', `/api/admin/boxes/${X}/payments`, { action: 'checkout', userId: jars.B.id, expectedTotal: 30 })
    const [bOrd] = await q(`SELECT checked_out_at, checkout_total, paid_confirmed_at FROM orders WHERE sale_id = $1 AND user_id = $2`, [saleId, jars.B.id])
    const [bLog] = await q(`SELECT actor_user_id, after_val FROM audit_logs WHERE sale_id = $1 AND action_type = 'ORDER_CHECKOUT' AND target_user_id = $2`, [saleId, jars.B.id])
    check(
        `${T}：代結帳`,
        '助手代結帳並收款：已結帳、已收款，結帳紀錄記代結帳的人與 byAdmin',
        proxy.data?.success && bOrd.checked_out_at && bOrd.checkout_total === 30 && bOrd.paid_confirmed_at && bLog?.actor_user_id === jars.E.id && bLog.after_val?.byAdmin === true,
        proxy.data?.error
    )
    const twice = await api('admin', 'POST', `/api/admin/boxes/${X}/payments`, { action: 'checkout', userId: jars.A.id, expectedTotal: 150 })
    check(`${T}：代結帳`, '已結帳的人不能再代結帳，提示剩卡到財務頁補收', twice.status === 409 && /財務頁確認補收/.test(twice.data?.error ?? ''), twice.data?.error)

    // ---------- 4 結帳超過 7 天沒確認收款的提醒：以人數計（同一位群友多盒只算 1 位） ----------
    await q(`UPDATE orders SET checked_out_at = now() - interval '8 days' WHERE sale_id = $1 AND user_id = $2`, [saleId, jars.A.id])
    const nav = await must('admin', 'GET', '/api/admin/nav-counts')
    const [{ people, orders }] = await q(
        `SELECT count(DISTINCT o.user_id)::int people, count(*)::int orders FROM orders o JOIN sales s ON s.id = o.sale_id JOIN boxes b ON b.id = s.box_id
         WHERE b.shop_id = (SELECT b2.shop_id FROM boxes b2 WHERE b2.code = $1) AND o.checked_out_at <= now() - interval '7 days' AND o.paid_confirmed_at IS NULL`,
        [X]
    )
    check(`${T}：提醒`, '頁首未確認收款以去重後的人數計', people >= 1 && nav.stale?.unconfirmed === people, `提醒 ${nav.stale?.unconfirmed}，人數 ${people}，筆數 ${orders}`)
    return { box: X }
}
