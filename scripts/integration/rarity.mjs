// 整合測試：重新匯入不加回稀有度、勾選範圍的批次改名與刪除稀有度（純 API），用獨立的測試盒 ZRARxxxx
// 情境（2026-12-22 朋友 MVB1）：wiki 把部分卡寫成 N，店長刪掉後再匯入補中文名，N 又被加回來
// 1 重新匯入：已有的卡不新增稀有度、新卡照建；預覽顯示現有稀有度
// 2 批次刪除稀有度：只動勾選的卡；還有別的稀有度只刪這個、只剩這個整張刪、有人訂過略過；沒確認的不做
// 3 批次改名：只改勾選的卡，沒勾的同名稀有度不動
export async function runRarity({ api, must, q, check, key, stamp }) {
    const X = `ZRAR${stamp}`
    const T = '稀有度'
    const num = (n) => `${X}-${String(n).padStart(3, '0')}`
    await must('admin', 'POST', '/api/admin/boxes', { code: X, name: `整合測試稀有度 ${X}`, releaseDate: new Date().toISOString() })
    // 001 N+UR、002 只有 N、003 N+UR（N 會被訂）、004 N+UR（不勾）、005 N+UR（改名用）
    const initial = [
        [1, ['N', 'UR']],
        [2, ['N']],
        [3, ['N', 'UR']],
        [4, ['N', 'UR']],
        [5, ['N', 'UR']],
    ]
    for (const [n, rarities] of initial) await must('admin', 'POST', `/api/admin/boxes/${X}/cards`, { cardNumber: num(n), name: `稀有${n}`, rarities })
    const skusOf = async () =>
        q(
            `SELECT c.id AS card_id, c.card_number AS num, s.id, s.rarity FROM cards c LEFT JOIN card_skus s ON s.card_id = c.id
             JOIN boxes b ON b.id = c.box_id WHERE b.code = $1 ORDER BY c.card_number, s.id`,
            [X]
        )
    const raritiesOf = async (n) => (await skusOf()).filter((r) => r.num === num(n)).map((r) => r.rarity)
    const cardId = async (n) => (await skusOf()).find((r) => r.num === num(n))?.card_id
    const skuId = async (n, rarity) => (await skusOf()).find((r) => r.num === num(n) && r.rarity === rarity)?.id

    // 群友訂 003 的 N（之後刪除要略過）
    const allSkus = (await skusOf()).map((r) => r.id)
    await must('admin', 'POST', `/api/admin/boxes/${X}/sales`, {
        kind: 'PREORDER',
        openAt: new Date(Date.now() - 60_000).toISOString(),
        closeAt: new Date(Date.now() + 3_600_000).toISOString(),
        skuIds: allSkus,
        publish: true,
    })
    const [{ id: saleId, box_id: boxId }] = await q(`SELECT s.id, s.box_id FROM sales s JOIN boxes b ON b.id = s.box_id WHERE b.code = $1`, [X])
    await must('A', 'POST', '/api/order', { boxId, items: [{ skuId: await skuId(3, 'N'), qty: 1 }], submissionKey: key() })

    // ---------- 1 重新匯入：先把 001 的 N 刪掉，再匯入含 N 的卡表＋一張新卡 ----------
    const c1 = await cardId(1)
    await must('admin', 'PATCH', `/api/admin/cards/${c1}`, { cardNumber: num(1), name: '稀有1', nameZh: '', imageUrl: '', rarities: ['UR'] })
    const cardsData = [
        { cardNumber: num(1), name: '稀有1', nameZh: '稀有一', rarities: ['N', 'UR', 'SER'] },
        { cardNumber: num(6), name: '稀有6', rarities: ['N', 'SR'] },
    ]
    const preview = await must('admin', 'POST', '/api/admin/import/preview', { boxCode: X, text: JSON.stringify(cardsData) })
    const p1 = preview.rows?.find((r) => r.cardNumber === num(1))
    check(`${T}：匯入`, '預覽：已有的卡顯示現有稀有度（不列卡表多出的 N、SER）', JSON.stringify(p1?.rarities) === '["UR"]', JSON.stringify(p1?.rarities))
    const imp = await must('admin', 'POST', '/api/admin/import', { boxCode: X, cardsData, zhMode: 'exact' })
    const r1 = await raritiesOf(1)
    const r6 = await raritiesOf(6)
    const zh1 = (await q(`SELECT name_zh FROM cards WHERE id = $1`, [c1]))[0]?.name_zh
    check(`${T}：匯入`, '已有的卡不加回刪掉的 N、也不新增 SER，但中文名有更新', JSON.stringify(r1) === '["UR"]' && zh1 === '稀有一', `${JSON.stringify(r1)} ${zh1}`)
    check(`${T}：匯入`, '新卡照卡表建立稀有度', JSON.stringify(r6.sort()) === '["N","SR"]', JSON.stringify(r6))
    check(`${T}：匯入`, '完成訊息說明已有的卡稀有度沒變', /已存在的 1 張卡/.test(imp.message ?? ''), imp.message)

    // ---------- 2 批次刪除 N：勾 002、003、006（不勾 004、005） ----------
    const picked = [await cardId(2), await cardId(3), await cardId(6)]
    const dPrev = await must('admin', 'POST', `/api/admin/boxes/${X}/rarity-delete`, { rarity: 'N', cardIds: picked })
    const plan = dPrev.plan
    check(
        `${T}：刪除`,
        '預覽分開列：006 只刪 N、002 整張刪、003 有人訂略過',
        plan.removeSku.map((r) => r.cardNumber).join() === num(6) && plan.deleteCard.map((d) => d.cardNumber).join() === num(2) && plan.blocked.map((b) => b.cardNumber).join() === num(3),
        JSON.stringify(plan)
    )
    // 只確認 002 的整張刪除、不確認 006 → 006 的 N 要留著
    const dDone = await must('admin', 'POST', `/api/admin/boxes/${X}/rarity-delete`, {
        rarity: 'N',
        cardIds: picked,
        confirm: true,
        skuIds: [],
        deleteCardIds: plan.deleteCard.map((d) => d.cardId),
    })
    check(`${T}：刪除`, '只做確認過的：002 整張刪、006 的 N 沒確認所以保留', !(await cardId(2)) && (await raritiesOf(6)).includes('N'), dDone.message)
    await must('admin', 'POST', `/api/admin/boxes/${X}/rarity-delete`, { rarity: 'N', cardIds: [await cardId(6)], confirm: true, skuIds: [await skuId(6, 'N')], deleteCardIds: [] })
    check(`${T}：刪除`, '006 只刪 N、留 SR，販售品項一起刪', JSON.stringify(await raritiesOf(6)) === '["SR"]' && (await q(`SELECT 1 FROM sale_items i JOIN card_skus s ON s.id = i.sku_id WHERE i.sale_id = $1 AND s.rarity = 'N' AND s.card_id = $2`, [saleId, await cardId(6)])).length === 0)
    check(`${T}：刪除`, '有人訂的 003 N、沒勾的 004 N 都還在', (await raritiesOf(3)).includes('N') && (await raritiesOf(4)).includes('N'))
    const logs = await q(`SELECT action_type FROM audit_logs WHERE box_id = $1 AND action_type = 'RARITY_DELETE'`, [boxId])
    check(`${T}：刪除`, '寫入操作紀錄 RARITY_DELETE', logs.length === 2, `${logs.length} 筆`)

    // ---------- 3 批次改名：只勾 005，把 N 改成 SR ----------
    const c5 = await cardId(5)
    const rPrev = await must('admin', 'POST', `/api/admin/boxes/${X}/rarity-rename`, { from: 'N', to: 'SR', cardIds: [c5] })
    await must('admin', 'POST', `/api/admin/boxes/${X}/rarity-rename`, { from: 'N', to: 'SR', cardIds: [c5], confirm: true, mergeSkuIds: rPrev.plan.merge.map((m) => m.skuId) })
    check(`${T}：改名`, '只改勾選的 005，沒勾的 004 還是 N', (await raritiesOf(5)).includes('SR') && !(await raritiesOf(5)).includes('N') && (await raritiesOf(4)).includes('N'))
    const noIds = await api('admin', 'POST', `/api/admin/boxes/${X}/rarity-rename`, { from: 'N', to: 'SR' })
    check(`${T}：改名`, '沒勾卡（沒帶 cardIds）會被擋，不會整盒改', noIds.status === 400, noIds.data?.error)
    return { box: X }
}
