// 整合測試：個資最小揭露與每日清除（純 API），用獨立的測試盒 ZPRVxxxx
// 1 會員清單不回傳 LINE 帳號 id
// 2 刪除卡盒（連同訂單）：操作紀錄只存群友 id，畫面照樣顯示名稱；名稱清掉後（模擬清除個資）紀錄裡看不到舊名
// 3 /robots.txt 擋後台與 API
// 4 每日清除（有 CRON_SECRET 環境變數才測）：清掉過期分卡連結與 30 天前的下單送出紀錄，沒帶密碼回 401
import { BASE_URL } from '../cdp/safety.mjs'

export async function runPrivacy({ api, must, q, check, login, jars, key, stamp }) {
    const X = `ZPRV${stamp}`
    const T = '個資與清除'
    const nick = `測隱P${stamp}`
    await login('P', nick, 'PLAYER')

    // ---------- 1 會員清單 ----------
    const users = (await must('admin', 'GET', '/api/admin/users')).users ?? []
    check(T, '會員清單不回傳 LINE 帳號 id', users.length > 0 && users.every((u) => !('lineUserId' in u)), `${users.length} 位`)

    // ---------- 準備：P 在 ZPRV 下單 ----------
    await must('admin', 'POST', '/api/admin/boxes', { code: X, name: `整合測試個資 ${X}`, releaseDate: new Date().toISOString() })
    await must('admin', 'POST', `/api/admin/boxes/${X}/cards`, { cardNumber: `${X}-001`, name: '隱A', rarities: ['R'] })
    const [{ id: skuId }] = await q(`SELECT s.id FROM card_skus s JOIN cards c ON c.id = s.card_id JOIN boxes b ON b.id = c.box_id WHERE b.code = $1`, [X])
    await must('admin', 'POST', `/api/admin/boxes/${X}/sales`, {
        kind: 'PREORDER',
        openAt: new Date(Date.now() - 60_000).toISOString(),
        closeAt: new Date(Date.now() + 3_600_000).toISOString(),
        skuIds: [skuId],
        publish: true,
    })
    const [{ id: saleId, box_id: boxId }] = await q(`SELECT s.id, s.box_id FROM sales s JOIN boxes b ON b.id = s.box_id WHERE b.code = $1`, [X])
    const submissionKey = key()
    await must('P', 'POST', '/api/order', { boxId, items: [{ skuId, qty: 1 }], submissionKey })

    // ---------- 4 每日清除 ----------
    const secret = process.env.CRON_SECRET
    if (secret) {
        const noAuth = await fetch(`${BASE_URL}/api/cron/audit-cleanup`)
        check(T, '每日清除：沒帶密碼回 401', noAuth.status === 401, `${noAuth.status}`)
        const token = `zprv-expired-${stamp}`
        await q(
            `INSERT INTO pick_links (token, sale_id, group_no, group_count, member_ids, first_no, expires_at, created_by)
             VALUES ($1, $2, 1, 1, $3, 1, now() - interval '1 minute', $4)`,
            [token, saleId, [jars.P.id], jars.admin.id]
        )
        await q(`UPDATE order_submissions SET created_at = now() - interval '31 days' WHERE key = $1`, [submissionKey])
        const res = await fetch(`${BASE_URL}/api/cron/audit-cleanup`, { headers: { authorization: `Bearer ${secret}` } })
        const data = await res.json().catch(() => null)
        const [{ links }] = await q(`SELECT count(*)::int AS links FROM pick_links WHERE token = $1`, [token])
        const [{ subs }] = await q(`SELECT count(*)::int AS subs FROM order_submissions WHERE key = $1`, [submissionKey])
        check(T, '每日清除：過期分卡連結與 30 天前的下單送出紀錄被刪掉', res.status === 200 && links === 0 && subs === 0, `${res.status}、連結剩 ${links}、送出紀錄剩 ${subs}；回應 ${JSON.stringify({ expiredPickLinks: data?.expiredPickLinks, oldSubmissions: data?.oldSubmissions })}`)
    } else {
        console.log('（沒有 CRON_SECRET 環境變數，略過每日清除測試）')
    }

    // ---------- 2 刪除卡盒（連同訂單） ----------
    await must('admin', 'DELETE', `/api/admin/boxes/${X}`, { confirmCode: X, withOrders: true })
    const [log] = await q(`SELECT before_val FROM audit_logs WHERE action_type = 'BOX_DELETE' AND box_id = $1 ORDER BY id DESC LIMIT 1`, [boxId])
    const orders = log?.before_val?.orders ?? {}
    check(
        T,
        '刪除卡盒的紀錄只存群友 id，不存名稱',
        Array.isArray(orders.playerIds) && orders.playerIds.includes(jars.P.id) && !('players' in orders) && !JSON.stringify(log?.before_val ?? {}).includes(nick),
        JSON.stringify(orders)
    )
    const summaryOf = async () => {
        const r = await must('admin', 'GET', `/api/admin/logs?box=${boxId}`)
        return (r.logs ?? []).find((l) => l.actionType === 'BOX_DELETE')?.summary ?? ''
    }
    const before = await summaryOf()
    check(T, '操作紀錄頁照樣顯示群友名稱（顯示時查）', before.includes(nick), before)
    // 模擬清除個資：名稱換掉（真正的清除個資要盒子封存，這裡只驗證紀錄跟著會員資料走）
    await q(`UPDATE shop_members SET group_nickname = NULL WHERE user_id = $1`, [jars.P.id])
    await q(`UPDATE users SET line_display_name = $2 WHERE id = $1`, [jars.P.id, `已刪除會員 #${stamp}`])
    const after = await summaryOf()
    check(T, '會員名稱清掉後，紀錄裡看不到舊名', !after.includes(nick) && after.includes('已刪除會員'), after)

    // ---------- 3 robots.txt ----------
    const robots = await (await fetch(`${BASE_URL}/robots.txt`)).text()
    check(T, 'robots.txt 擋後台與 API', /Disallow: \/admin/.test(robots) && /Disallow: \/api\//.test(robots), robots.replace(/\s+/g, ' ').trim())

    return { box: X }
}
