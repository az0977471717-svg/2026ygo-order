// 整合測試：停用會員（純 API），用獨立的測試盒 ZDISxxxx
// 規則：停用的人不能拿到卡（lib/members/disabled-where）
// 1 公布前停用：公布配卡跳過他，卡給下一位　2 公布後停用：配到、沒結帳的卡退回並遞補，有退卡申請的直接核准
// 3 停用者不能結帳、不能代加現貨；停用時群內現貨沒結帳的卡退回庫存　4 封存前擋下停用者沒結帳的卡；封存後才停用的列在財務頁　5 清除個資後舊登入失效
export async function runDisable({ api, must, q, check, login, jars, key, sleep, stamp }) {
    const X = `ZDIS${stamp}`
    const T = '停用'
    // G1：公布前停用；G2：公布後停用；H、I：一般群友
    await login('G1', `測停一${stamp}`, 'PLAYER')
    await login('G2', `測停二${stamp}`, 'PLAYER')
    await login('H', `測停H${stamp}`, 'PLAYER')
    await login('I', `測停I${stamp}`, 'PLAYER')
    await must('admin', 'POST', '/api/admin/boxes', { code: X, name: `整合測試停用 ${X}`, releaseDate: new Date().toISOString() })
    const names = ['P', 'Y', 'W']
    for (const [i, k] of names.entries()) {
        await must('admin', 'POST', `/api/admin/boxes/${X}/cards`, { cardNumber: `${X}-${String(i + 1).padStart(3, '0')}`, name: `停用${k}`, rarities: ['R'] })
    }
    const rows = await q(`SELECT s.id, c.card_number AS num FROM card_skus s JOIN cards c ON c.id = s.card_id JOIN boxes b ON b.id = c.box_id WHERE b.code = $1`, [X])
    const sku = Object.fromEntries(names.map((k, i) => [k, rows.find((r) => r.num === `${X}-${String(i + 1).padStart(3, '0')}`).id]))
    await must('admin', 'POST', `/api/admin/boxes/${X}/sales`, {
        kind: 'PREORDER',
        openAt: new Date(Date.now() - 60_000).toISOString(),
        closeAt: new Date(Date.now() + 3_600_000).toISOString(),
        skuIds: Object.values(sku),
        publish: true,
    })
    const [{ id: saleId, box_id: boxId }] = await q(`SELECT s.id, s.box_id FROM sales s JOIN boxes b ON b.id = s.box_id WHERE b.code = $1 AND s.kind = 'PREORDER'`, [X])
    const order = (who, k) => must(who, 'POST', '/api/order', { boxId, items: [{ skuId: sku[k], qty: 1 }], submissionKey: key() })
    const ticketsOf = (who, k) =>
        q(
            `SELECT t.id, t.status, t.is_allocated AS alloc FROM order_card_tickets t JOIN orders o ON o.id = t.order_id
             WHERE o.sale_id = $1 AND o.user_id = $2 AND t.sku_id = $3 ORDER BY t.id`,
            [saleId, jars[who].id, sku[k]]
        )

    // P：G1 先訂、H 後訂，開 1 張；Y：G2 先訂、I 後訂，開 1 張；W：只有 G2，開 1 張
    await order('G1', 'P')
    await order('H', 'P')
    await order('G2', 'Y')
    await order('I', 'Y')
    await order('G2', 'W')

    // ---------- 1 公布前停用：號碼牌保留，公布時跳過 ----------
    const pre = await must('admin', 'GET', `/api/admin/users/${jars.G1.id}/open-items`)
    check(`${T}：公布前`, '停用前列出排隊中 1 張', pre.sales?.[0]?.waiting === 1 && pre.sales[0].unpaid === 0, JSON.stringify(pre.sales))
    await must('admin', 'PATCH', `/api/admin/users/${jars.G1.id}`, { status: 'DISABLED' })

    await must('admin', 'PATCH', `/api/admin/boxes/${X}`, { closeNow: true })
    await sleep(1200)
    await must('admin', 'PUT', `/api/admin/boxes/${X}/allocation`, { items: names.map((k) => ({ skuId: sku[k], pulledQty: 1 })) })
    await must('admin', 'PUT', `/api/admin/boxes/${X}/prices`, { items: names.map((k) => ({ skuId: sku[k], price: 100 })) })
    await must('admin', 'POST', `/api/admin/boxes/${X}/allocation`, {})
    const [g1P] = await ticketsOf('G1', 'P')
    const [hP] = await ticketsOf('H', 'P')
    check(`${T}：公布前`, '公布配卡跳過停用的 G1，P 給 H', !g1P.alloc && g1P.status === 'ACTIVE' && hP.alloc, `G1 ${g1P.status}/${g1P.alloc}、H ${hP.alloc}`)

    // ---------- 2 公布後停用：配到、沒結帳的卡退回並遞補；有退卡申請的直接核准 ----------
    const [g2W] = await ticketsOf('G2', 'W')
    await must('G2', 'POST', `/api/box/${X}/return-requests`, { ticketIds: [g2W.id] })
    const post = await must('admin', 'GET', `/api/admin/users/${jars.G2.id}/open-items`)
    check(`${T}：公布後`, '停用前列出配到未結帳 2 張', post.sales?.[0]?.unpaid === 2, JSON.stringify(post.sales))
    const dis = await must('admin', 'PATCH', `/api/admin/users/${jars.G2.id}`, { status: 'DISABLED' })
    check(`${T}：公布後`, '停用訊息寫退回 2 張（遞補 1、剩卡 1）', /退回 2 張.*遞補給其他號碼牌 1 張、成為庫存 1 張/.test(dis.message ?? ''), dis.message)
    const [g2Y] = await ticketsOf('G2', 'Y')
    const [iY] = await ticketsOf('I', 'Y')
    const [g2W2] = await ticketsOf('G2', 'W')
    check(`${T}：公布後`, 'G2 的 Y 退回、遞補給排隊的 I', g2Y.status === 'CANCELLED' && iY.alloc, `G2 ${g2Y.status}、I ${iY.alloc}`)
    check(`${T}：公布後`, 'G2 申請退卡的 W 直接核准', g2W2.status === 'CANCELLED', g2W2.status)
    const [{ n: approveLogs }] = await q(
        `SELECT count(*)::int AS n FROM audit_logs WHERE target_user_id = $1 AND action_type = 'TICKET_RETURN_APPROVE'`,
        [jars.G2.id]
    )
    check(`${T}：公布後`, 'W 記成核准退卡', approveLogs === 1, `${approveLogs} 筆`)

    // ---------- 3 停用者不能結帳、不能代為下單 ----------
    await must('admin', 'POST', `/api/admin/boxes/${X}/price-lock`, { lock: true })
    const co = await api('G2', 'POST', `/api/box/${X}/checkout`, { expectedTotal: 0 })
    check(`${T}：權限`, '停用者結帳回 403', co.status === 403, `${co.status} ${co.data?.error ?? ''}`)
    // 剩卡改由群內現貨賣：定版後開群內現貨
    await must('admin', 'POST', `/api/admin/boxes/${X}/shop`, { action: 'open', openAt: null })
    const shopApi = `/api/admin/boxes/${X}/shop-orders`
    const stock = async () => (await must('admin', 'GET', `${shopApi}?stock=1`)).stock ?? []
    const [first] = await stock()
    const po = await api('admin', 'POST', shopApi, { action: 'add', userId: jars.G2.id, items: [{ skuId: first?.skuId, qty: 1 }], prices: { [first?.skuId]: first?.price }, submissionKey: key() })
    check(`${T}：權限`, '替停用者代加現貨回 409', po.status === 409, `${po.status} ${po.data?.error ?? ''}`)
    // I 買 1 張群內現貨沒結帳就被停用：卡退回庫存（還能賣），不遞補
    await must('I', 'POST', '/api/order', { boxId, items: [{ skuId: first.skuId, qty: 1 }], prices: { [first.skuId]: first.price }, submissionKey: key() })
    const qtyOf = async (skuId) => (await stock()).find((s) => s.skuId === skuId)?.qty ?? 0
    const afterBuy = await qtyOf(first.skuId)
    const disI = await must('admin', 'PATCH', `/api/admin/users/${jars.I.id}`, { status: 'DISABLED' })
    const [iShop] = await q(
        `SELECT t.status FROM order_card_tickets t JOIN orders o ON o.id = t.order_id JOIN sales s ON s.id = o.sale_id WHERE s.kind = 'SHOP' AND o.user_id = $1`,
        [jars.I.id]
    )
    const afterDisable = await qtyOf(first.skuId)
    check(`${T}：群內現貨`, '停用時沒結帳的群內現貨退回、還能賣加回 1', iShop?.status === 'CANCELLED' && afterDisable === afterBuy + 1 && /退回/.test(disI.message ?? ''), `${iShop?.status} ${afterBuy}→${afterDisable}；${disI.message}`)

    // ---------- 4 封存前擋下停用者沒結帳的卡（直接改資料庫模擬舊資料：H 配到 P 沒結帳就被停用） ----------
    const setStatus = (who, status) => q(`UPDATE shop_members SET status = $2 WHERE user_id = $1`, [jars[who].id, status])
    await setStatus('H', 'DISABLED')
    const arch1 = await api('admin', 'POST', `/api/admin/boxes/${X}/archive`, { archive: true })
    check(`${T}：封存`, '停用者還有沒結帳的卡時不能結束（409）', arch1.status === 409 && arch1.data?.error?.includes(`測停H${stamp}`), arch1.data?.error)
    const od1 = await must('admin', 'GET', '/api/admin/overdue')
    const hRow = (od1.disabledUnpaid ?? []).find((r) => r.userId === jars.H.id)
    check(`${T}：財務頁`, '停用會員未結帳列出 H（盒子還沒結束）', hRow?.qty === 1 && hRow.archived === false, JSON.stringify(hRow))
    await setStatus('H', 'APPROVED')
    await must('admin', 'POST', `/api/admin/boxes/${X}/archive`, { archive: true })
    // 封存後才停用：卡無法重新分配，不退、列在財務頁
    const late = await must('admin', 'PATCH', `/api/admin/users/${jars.H.id}`, { status: 'DISABLED' })
    const [hP2] = await ticketsOf('H', 'P')
    const od2 = await must('admin', 'GET', '/api/admin/overdue')
    const hRow2 = (od2.disabledUnpaid ?? []).find((r) => r.userId === jars.H.id)
    check(`${T}：封存`, '封存後才停用：已結束盒子的卡不退', hP2.status === 'ACTIVE' && hP2.alloc && !/退回/.test(late.message ?? ''), late.message)
    check(`${T}：財務頁`, '封存後才停用的 H 列為已結束', hRow2?.archived === true, JSON.stringify(hRow2))
    check(`${T}：財務頁`, '催結帳名單不含停用者', !(od2.unpaid ?? []).some((r) => r.userId === jars.H.id))

    // ---------- 5 清除個資後，舊的登入立刻失效 ----------
    const before = await api('G1', 'GET', '/api/my/orders')
    await must('admin', 'POST', `/api/admin/users/${jars.G1.id}/anonymize`)
    const afterAnon = await api('G1', 'GET', '/api/my/orders')
    check(`${T}：清除個資`, '清除前讀得到、清除後舊登入回 401', before.status === 200 && afterAnon.status === 401, `${before.status} → ${afterAnon.status}`)

    console.log(`停用測試盒 ${X}（販售 ${saleId}）`)
    return X
}
