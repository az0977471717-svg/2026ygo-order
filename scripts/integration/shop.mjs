// 整合測試：群內現貨（kind = SHOP）後台，用獨立的測試盒 ZSHPxxxx（沒有預購的周邊式卡盒）
// 2a：公布、預約、停止的狀態；現貨價防覆蓋；群內已賣從還能賣扣掉；有預購沒公布配卡時不能開
// （群友下單、結帳等在 2b 補）
export async function runShop({ api, must, q, check, jars, stamp }) {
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
    check(`${T}：庫存`, '群內已賣 2 張：還能賣 3 → 1', st.shop === 2 && st.available === 1, JSON.stringify(st))
    const ded = await api('admin', 'PATCH', rutenApi, { op: 'deduct', skuId: a, qty: 2 })
    const allot = await api('admin', 'PATCH', rutenApi, { op: 'allot', skuId: a, qty: 2 })
    check(`${T}：庫存`, '群友買走的卡不能再扣減、也不能撥給露天', ded.status === 409 && allot.status === 409, `${ded.data?.error}／${allot.data?.error}`)
    const card = await q(`SELECT c.id FROM cards c JOIN card_skus s ON s.card_id = c.id WHERE s.id = $1`, [a])
    const delCard = await api('admin', 'DELETE', `/api/admin/cards/${card[0].id}`)
    check(`${T}：庫存`, '群內現貨賣過的卡不能刪', !delCard.data?.success, `${delCard.status} ${delCard.data?.error ?? ''}`)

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
