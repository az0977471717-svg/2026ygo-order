// 整合測試：多人同時編輯與我的訂單範圍（純 API），用獨立的測試盒 ZCONxxxx
// 1 露天・庫存：兩人同時扣減不互相蓋掉、兩人同時記露天賣出最後一張只成功一個；群內現貨買最後一張與露天賣出同時送出也只成功一個
// 2 開盒配卡：兩人都看到未填，先存的生效，後存的回 409 並帶最新張數
// 3 我的訂單：結束且結清的盒子不在預設清單，在 ?history=1
export async function runConcurrency({ api, must, q, check, login, key, sleep, stamp }) {
    const X = `ZCON${stamp}`
    const T = '同時編輯'
    await login('J', `測同J${stamp}`, 'PLAYER')
    await must('admin', 'POST', '/api/admin/boxes', { code: X, name: `整合測試同時編輯 ${X}`, releaseDate: new Date().toISOString() })
    await must('admin', 'POST', `/api/admin/boxes/${X}/cards`, { cardNumber: `${X}-001`, name: '同時A', rarities: ['R'] })
    await must('admin', 'POST', `/api/admin/boxes/${X}/cards`, { cardNumber: `${X}-002`, name: '同時B', rarities: ['R'] })
    const rows = await q(`SELECT s.id, c.card_number AS num FROM card_skus s JOIN cards c ON c.id = s.card_id JOIN boxes b ON b.id = c.box_id WHERE b.code = $1`, [X])
    const skuA = rows.find((r) => r.num === `${X}-001`).id
    const skuB = rows.find((r) => r.num === `${X}-002`).id

    // ---------- 1 露天・庫存：每個庫存操作先鎖卡盒，同時操作依序執行 ----------
    const ruten = `/api/admin/boxes/${X}/ruten`
    const stockOf = async (skuId) => (await q(`SELECT on_hand_qty AS "onHand", ruten_sold_qty AS sold FROM card_skus WHERE id = $1`, [skuId]))[0]
    const op = (who, kind, skuId, qty) => api(who, 'PATCH', ruten, { op: kind, skuId, qty })
    await must('admin', 'PATCH', ruten, { op: 'restock', skuId: skuA, qty: 3 })
    const both = await Promise.all([op('admin', 'deduct', skuA, 1), op('E', 'deduct', skuA, 1)])
    const a = await stockOf(skuA)
    check(`${T}：露天・庫存`, '兩人同時從 3 張各扣 1，結果是 1（不會互相蓋掉）', both.every((r) => r.data?.success) && a.onHand === 1, `手上 ${a.onHand}；${both.map((r) => r.data?.error ?? '成功').join('／')}`)
    const race = await Promise.all([op('admin', 'sold', skuA, 1), op('E', 'sold', skuA, 1)])
    const a2 = await stockOf(skuA)
    const st = race.map((r) => r.status).sort()
    check(`${T}：露天・庫存`, '兩人同時記露天賣出最後一張：一個成功、一個擋下（撞單提示）', st[0] === 200 && st[1] === 409 && a2.sold === 1 && race.some((r) => /撞單/.test(r.data?.error ?? '')), `${st.join('、')}；露天已賣 ${a2.sold}`)
    const over = await op('admin', 'deduct', skuA, 1)
    check(`${T}：露天・庫存`, '都賣掉了：扣減手上現貨擋下（目前剩餘不能小於 0）', over.status === 409 && (await stockOf(skuA)).onHand === 1, `${over.status} ${over.data?.error ?? ''}`)
    // 更正回來再扣掉，後面的預購從 0 開始
    await must('admin', 'PATCH', ruten, { op: 'unsell', skuId: skuA, qty: 1 })
    await must('admin', 'PATCH', ruten, { op: 'deduct', skuId: skuA, qty: 1 })
    // 露天改價：兩人都看到未指定，助手先存 500，店長後存 600 → 409 帶最新露天價，不覆寫
    const rutenPrice = async (skuId) => (await q(`SELECT ruten_price FROM card_skus WHERE id = $1`, [skuId]))[0].ruten_price
    await must('E', 'PUT', ruten, { items: [{ skuId: skuA, rutenPrice: 500, expected: null }] })
    const lateRuten = await api('admin', 'PUT', ruten, { items: [{ skuId: skuA, rutenPrice: 600, expected: null }, { skuId: skuB, rutenPrice: 700, expected: null }] })
    const [ra, rb] = [await rutenPrice(skuA), await rutenPrice(skuB)]
    check(`${T}：露天改價`, '對方先存了，後存的回 409 並帶最新露天價、整批不存', lateRuten.status === 409 && lateRuten.data?.conflicts?.[0]?.value === 500 && ra === 500 && rb === null, `${lateRuten.status} ${lateRuten.data?.error ?? ''}；A ${ra}、B ${rb}`)

    // ---------- 2 開盒配卡：先存的生效，後存的回 409 ----------
    await must('admin', 'POST', `/api/admin/boxes/${X}/sales`, {
        kind: 'PREORDER',
        openAt: new Date(Date.now() - 60_000).toISOString(),
        closeAt: new Date(Date.now() + 3_600_000).toISOString(),
        skuIds: [skuA, skuB],
        publish: true,
    })
    const [{ id: saleId, box_id: boxId }] = await q(`SELECT s.id, s.box_id FROM sales s JOIN boxes b ON b.id = s.box_id WHERE b.code = $1 AND s.kind = 'PREORDER'`, [X])
    await must('J', 'POST', '/api/order', { boxId, items: [{ skuId: skuA, qty: 1 }], submissionKey: key() })
    await must('admin', 'PATCH', `/api/admin/boxes/${X}`, { closeNow: true })
    await sleep(1200)
    const pulled = async (skuId) => (await q(`SELECT pulled_qty FROM sale_items WHERE sale_id = $1 AND sku_id = $2`, [saleId, skuId]))[0].pulled_qty
    await must('E', 'PUT', `/api/admin/boxes/${X}/allocation`, { items: [{ skuId: skuA, pulledQty: 2, expected: null }] })
    const late = await api('admin', 'PUT', `/api/admin/boxes/${X}/allocation`, {
        items: [
            { skuId: skuA, pulledQty: 1, prefilled: true, expected: null },
            { skuId: skuB, pulledQty: 1, expected: null },
        ],
    })
    const [pa, pb] = [await pulled(skuA), await pulled(skuB)]
    check(`${T}：開盒`, '對方先存了，後存的回 409 並帶最新張數', late.status === 409 && late.data?.conflicts?.[0]?.skuId === skuA && late.data.conflicts[0].pulledQty === 2, `${late.status} ${late.data?.error ?? ''}`)
    check(`${T}：開盒`, '整批不存：對方的 2 張沒被洗掉，B 也沒存', pa === 2 && pb === null, `A ${pa}、B ${pb}`)
    const ok = await api('admin', 'PUT', `/api/admin/boxes/${X}/allocation`, { items: [{ skuId: skuB, pulledQty: 1, expected: null }] })
    check(`${T}：開盒`, '換成最新值後再存成功', ok.data?.success && (await pulled(skuB)) === 1, ok.data?.error ?? '')

    // ---------- 定價：同一個品項兩邊都從未定價開始改，後存的回 409 ----------
    const refPrice = async (skuId) => (await q(`SELECT reference_price FROM sale_items WHERE sale_id = $1 AND sku_id = $2`, [saleId, skuId]))[0].reference_price
    await must('admin', 'PUT', `/api/admin/boxes/${X}/prices`, { items: [{ skuId: skuA, price: 80, expected: null }] })
    const latePrice = await api('admin', 'PUT', `/api/admin/boxes/${X}/prices`, { items: [{ skuId: skuA, price: 90, expected: null }, { skuId: skuB, price: 90, expected: null }] })
    const [pra, prb] = [await refPrice(skuA), await refPrice(skuB)]
    check(`${T}：定價`, '另一台裝置先存了，後存的回 409 並帶最新價格、整批不存', latePrice.status === 409 && latePrice.data?.conflicts?.[0]?.value === 80 && pra === 80 && prb === null, `${latePrice.status} ${latePrice.data?.error ?? ''}；A ${pra}、B ${prb}`)

    // ---------- 3 我的訂單：結束且結清的盒子移到 ?history=1 ----------
    await must('admin', 'PUT', `/api/admin/boxes/${X}/prices`, { items: [{ skuId: skuA, price: 100 }, { skuId: skuB, price: 100 }] })
    await must('admin', 'POST', `/api/admin/boxes/${X}/allocation`, {})
    await must('admin', 'POST', `/api/admin/boxes/${X}/price-lock`, { lock: true })
    // 定版後開群內現貨，剩卡在群內現貨賣
    await must('admin', 'POST', `/api/admin/boxes/${X}/shop`, { action: 'open', openAt: null })
    // ---------- 大廳剩卡數（快取 3 秒）：買現貨後立刻更新 ----------
    const lobbyTotal = async () => (await must('J', 'GET', '/api/lobby/leftovers')).leftovers?.[X]?.total
    const t1 = await lobbyTotal()
    await login('K', `測同K${stamp}`, 'PLAYER')
    await must('K', 'POST', '/api/order', { boxId, items: [{ skuId: skuB, qty: 1 }], prices: { [skuB]: 100 }, submissionKey: key() })
    const t2 = await lobbyTotal()
    check(`${T}：大廳剩卡`, '買剩卡後大廳剩卡數立刻減少（不用等快取過期）', t1 === 2 && t2 === 1, `買前 ${t1}、買後 ${t2}`)
    // 剩最後一張 A（共用池：群內與露天同時掛著）：群友買和店長記露天賣出同時按，只會成功一個，目前剩餘不會小於 0
    const [buy, sold] = await Promise.all([
        api('K', 'POST', '/api/order', { boxId, items: [{ skuId: skuA, qty: 1 }], prices: { [skuA]: 100 }, submissionKey: key() }),
        op('admin', 'sold', skuA, 1),
    ])
    const okCount = [buy.data?.success, sold.data?.success].filter(Boolean).length
    const t3 = await lobbyTotal()
    check(`${T}：一份庫存`, '群內買最後一張與露天賣出同時送出：只成功一個', okCount === 1 && (t3 ?? 0) === 0, `群內 ${buy.status}、露天賣出 ${sold.status}；大廳剩 ${t3}`)

    const has = (r) => (r.orders ?? []).some((o) => o.box.code === X)
    const before = await must('J', 'GET', '/api/my/orders')
    check(`${T}：我的訂單`, '進行中的盒子在預設清單', has(before))
    await must('admin', 'POST', `/api/admin/boxes/${X}/archive`, { archive: true })
    const unpaid = await must('J', 'GET', '/api/my/orders')
    check(`${T}：我的訂單`, '已結束但還沒結帳：仍在預設清單（要結帳）', has(unpaid))
    await must('J', 'POST', `/api/box/${X}/checkout`, { expectedTotal: 100 })
    const [after, hist] = [await must('J', 'GET', '/api/my/orders'), await must('J', 'GET', '/api/my/orders?history=1')]
    check(`${T}：我的訂單`, '結束且結清：不在預設清單、在已結束的卡盒', !has(after) && has(hist), `預設 ${has(after)}、歷史 ${has(hist)}`)

    console.log(`同時編輯測試盒 ${X}`)
    return X
}
