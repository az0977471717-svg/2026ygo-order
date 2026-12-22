// 整合測試：露天・庫存共用池（lib/inventory/inventory-math；純 API），用獨立的測試盒 ZRPLxxxx（沒有預購，手上現貨＋群內現貨）
// 1 導出不扣目前剩餘，群內同時買得到；群友買走後剩餘 < 導出張數 → 提醒（首頁合計也算）；「已調整」消掉
// 2 露天賣出 −1：剩餘與導出張數一起扣、不跳提醒；賣光清掉導出時間
// 3 撞單：群友先買走最後一張，再記露天賣出被擋；代為退卡後記得進去
// 4 導出過的可以再導（照新張數記）；更正露天賣出：有導出標記的加回導出張數
// 5 搬移腳本 migrate-ruten-pool：舊的在露天搬成導出張數，重跑不重複
import { execFileSync } from 'node:child_process'
import { BASE_URL } from '../cdp/safety.mjs'

export async function runRutenPool({ api, must, q, check, jars, key, stamp }) {
    const T = '共用池'
    const X = `ZRPL${stamp}`
    await must('admin', 'POST', '/api/admin/boxes', { code: X, name: `整合測試共用池 ${X}`, releaseDate: new Date().toISOString() })
    for (const [i, k] of ['P', 'Q'].entries()) {
        await must('admin', 'POST', `/api/admin/boxes/${X}/cards`, { cardNumber: `${X}-00${i + 1}`, name: `共用${k}`, rarities: ['R'] })
    }
    const rows = await q(`SELECT s.id, c.card_number AS num, b.id AS box FROM card_skus s JOIN cards c ON c.id = s.card_id JOIN boxes b ON b.id = c.box_id WHERE b.code = $1`, [X])
    const boxId = rows[0].box
    const P = rows.find((r) => r.num === `${X}-001`).id
    const Q = rows.find((r) => r.num === `${X}-002`).id
    const rutenApi = `/api/admin/boxes/${X}/ruten`
    const stock = async (id) => (await must('admin', 'GET', rutenApi)).items.find((i) => i.skuId === id).stock
    const op = (kind, skuId, qty) => api('admin', 'PATCH', rutenApi, { op: kind, skuId, ...(qty ? { qty } : {}) })
    const exportQty = async (skuId, qty) => {
        const r = await fetch(`${BASE_URL}${rutenApi}`, {
            method: 'POST',
            headers: { cookie: jars.admin.cookie, 'Content-Type': 'application/json' },
            body: JSON.stringify({ items: [{ skuId, qty }] }),
        })
        return { status: r.status, error: r.status === 200 ? '' : (await r.json().catch(() => ({}))).error }
    }
    const buy = (who, skuId) => api(who, 'POST', '/api/order', { boxId, items: [{ skuId, qty: 1 }], prices: { [skuId]: 50 }, submissionKey: key() })
    const summary = async () => (await must('admin', 'GET', `/api/admin/boxes/${X}/inventory-summary`)).summary

    await must('admin', 'PATCH', rutenApi, { op: 'restock', skuId: P, qty: 2 })
    await must('admin', 'PUT', rutenApi, { items: [{ skuId: P, rutenPrice: 100 }, { skuId: Q, rutenPrice: 100 }] })
    await must('admin', 'PUT', `/api/admin/boxes/${X}/shop`, { items: [{ skuId: P, shopPrice: 50, expected: null }, { skuId: Q, shopPrice: 50, expected: null }] })
    await must('admin', 'POST', `/api/admin/boxes/${X}/shop`, { action: 'open', openAt: null })

    // ---------- 1 導出不扣剩餘、群內同時買得到；群友買走後提醒；已調整 ----------
    const ex1 = await exportQty(P, 2)
    const s1 = await stock(P)
    check(`${T}：導出`, '導出 2 張：記導出張數與時間，目前剩餘不扣', ex1.status === 200 && s1.listed === 2 && s1.available === 2 && !!s1.exportedAt && !s1.needsAdjust, `${ex1.status} ${ex1.error}；${JSON.stringify(s1)}`)
    const b1 = await buy('B', P)
    const s2 = await stock(P)
    const sum2 = await summary()
    check(
        `${T}：提醒`,
        '導出後群內照樣買得到；買走後剩 1、露天掛 2 → 提醒去露天調整（首頁合計也算 1 項）',
        b1.data?.success && s2.available === 1 && s2.listed === 2 && s2.needsAdjust && sum2.adjustItems === 1 && sum2.available === 1,
        `${b1.data?.error ?? '買到'}；${JSON.stringify(s2)}；${JSON.stringify(sum2)}`
    )
    const adj = await op('adjusted', P)
    const s3 = await stock(P)
    check(`${T}：已調整`, '按已調整：導出張數設成目前剩餘 1、提醒消失、導出時間保留', adj.data?.success && s3.listed === 1 && !s3.needsAdjust && !!s3.exportedAt, JSON.stringify(s3))

    // ---------- 2 露天賣出 −1 ----------
    const sold1 = await op('sold', P, 1)
    const s4 = await stock(P)
    check(`${T}：露天賣出`, '露天賣出 −1：剩餘與導出張數一起扣、不跳提醒；導出張數歸 0 清掉導出時間', sold1.data?.success && sold1.data.stock.available === 0 && s4.sold === 1 && s4.listed === 0 && !s4.exportedAt && !s4.needsAdjust, JSON.stringify(s4))

    // ---------- 3 撞單：群友先買走最後一張，露天賣出被擋；代為退卡後記得進去 ----------
    await must('admin', 'PATCH', rutenApi, { op: 'restock', skuId: P, qty: 1 })
    await exportQty(P, 1)
    const b2 = await buy('C', P)
    const s5 = await stock(P)
    const clash = await op('sold', P, 1)
    const s6 = await stock(P)
    check(
        `${T}：撞單`,
        '剩 1 張群友先買走：提醒露天要調整；再記露天賣出被擋、提示代為退卡，已賣不變',
        b2.data?.success && s5.available === 0 && s5.needsAdjust && clash.status === 409 && /撞單/.test(clash.data?.error ?? '') && s6.sold === 1,
        `${clash.status} ${clash.data?.error ?? ''}`
    )
    const [cTicket] = await q(
        `SELECT t.id FROM order_card_tickets t JOIN orders o ON o.id = t.order_id JOIN sales s ON s.id = o.sale_id WHERE s.box_id = $1 AND s.kind = 'SHOP' AND o.user_id = $2 AND t.status = 'ACTIVE'`,
        [boxId, jars.C.id]
    )
    await must('admin', 'POST', `/api/admin/boxes/${X}/shop-orders`, { action: 'return', ticketIds: [cTicket.id], reason: '整合測試：露天撞單' })
    const sold2 = await op('sold', P, 1)
    const s7 = await stock(P)
    check(`${T}：撞單`, '代為退卡群內那張後，露天賣出記得進去：已賣 2、剩 0、導出張數 0', sold2.data?.success && s7.sold === 2 && s7.available === 0 && s7.listed === 0, JSON.stringify(s7))

    // ---------- 4 再導出、更正露天賣出 ----------
    await must('admin', 'PATCH', rutenApi, { op: 'restock', skuId: Q, qty: 3 })
    await exportQty(Q, 1)
    const re = await exportQty(Q, 3)
    const q1 = await stock(Q)
    check(`${T}：再導出`, '導出過的再導出不擋：照新的張數記導出張數', re.status === 200 && q1.listed === 3, `${re.status} ${re.error}；${JSON.stringify(q1)}`)
    await op('sold', Q, 1)
    await op('unsell', Q, 1)
    const q2 = await stock(Q)
    check(`${T}：更正`, '更正露天賣出：有導出標記的品項，剩餘與導出張數都加回', q2.sold === 0 && q2.listed === 3 && q2.available === 3, JSON.stringify(q2))
    const over = await exportQty(Q, 4)
    check(`${T}：導出上限`, '導出張數不能超過目前剩餘', over.status === 409 && /最多只能導出 3/.test(over.error ?? ''), `${over.status} ${over.error}`)

    // ---------- 5 搬移腳本：舊的在露天 → 導出張數 ----------
    await must('admin', 'PATCH', rutenApi, { op: 'unlist', skuId: Q })
    await q(`UPDATE card_skus SET ruten_qty = 2, ruten_listed_qty = 0, ruten_exported_at = NULL WHERE id = $1`, [Q])
    const run = (flag) => execFileSync('node', ['scripts/migrate-ruten-pool.mjs', '.env', flag], { encoding: 'utf8' })
    const dry = run('--dry-run')
    const [d1] = await q(`SELECT ruten_qty AS ruten, ruten_listed_qty AS listed FROM card_skus WHERE id = $1`, [Q])
    const yes = run('--yes')
    const [d2] = await q(`SELECT ruten_qty AS ruten, ruten_listed_qty AS listed, ruten_exported_at AS "exportedAt" FROM card_skus WHERE id = $1`, [Q])
    const again = run('--yes')
    const [d3] = await q(`SELECT ruten_qty AS ruten, ruten_listed_qty AS listed FROM card_skus WHERE id = $1`, [Q])
    const q3 = await stock(Q)
    check(
        `${T}：搬移`,
        '演練不動資料；正式寫入把在露天 2 搬成導出張數 2、清成 0、補上導出時間；剩餘不扣；重跑不重複',
        dry.includes(X) && d1.ruten === 2 && d1.listed === 0 && yes.includes(X) && d2.ruten === 0 && d2.listed === 2 && !!d2.exportedAt && !again.includes(X) && d3.listed === 2 && q3.available === 3,
        `${JSON.stringify({ d1, d2, d3 })}；剩 ${q3.available}`
    )

    console.log(`共用池測試盒 ${X}`)
    return [X]
}
