// 操作紀錄（audit_logs）的動作類型：中文名稱、分類、是否為群友自己的操作、摘要
// 後台「操作紀錄」頁與下載 CSV 共用；此檔不可 import prisma（瀏覽器端也會用到分類清單）
// 新增 actionType 時要在 ACTIONS 補上，測試會掃描程式碼確認每一種都有中文名稱

export type AuditCategory = 'BOX' | 'CARDS' | 'OPENING' | 'PRICE' | 'ORDERS' | 'FINANCE' | 'RUTEN' | 'MEMBERS' | 'SYSTEM'

export const CATEGORY_LABELS: Record<AuditCategory, string> = {
    BOX: '卡盒設定',
    CARDS: '卡表',
    OPENING: '開盒配卡',
    PRICE: '定價',
    ORDERS: '訂單與退卡',
    FINANCE: '帳務',
    RUTEN: '露天',
    MEMBERS: '會員',
    SYSTEM: '系統',
}

// player：群友自己做的操作（結帳、申請退卡…）；後台預設不顯示，勾「包含群友的操作」才列出
type ActionInfo = { label: string; category: AuditCategory; player?: boolean }

export const ACTIONS: Record<string, ActionInfo> = {
    BOX_CREATE: { label: '加入型錄', category: 'BOX' },
    SALE_CREATE: { label: '開始販售', category: 'BOX' },
    BOX_UPDATE: { label: '修改卡盒設定', category: 'BOX' },
    BOX_COVER_UPDATE: { label: '更新卡盒封面', category: 'BOX' },
    BOX_DELETE: { label: '刪除型錄', category: 'BOX' },
    BOX_PUBLISH: { label: '公開卡盒', category: 'BOX' },
    BOX_UNPUBLISH: { label: '取消公開', category: 'BOX' },
    BOX_ARCHIVE: { label: '結束販售', category: 'BOX' },
    BOX_UNARCHIVE: { label: '取消結束', category: 'BOX' },
    LEFTOVER_SALE_CLOSE: { label: '現貨加購停售', category: 'BOX' },
    LEFTOVER_SALE_OPEN: { label: '現貨加購重新開放', category: 'BOX' },

    CARD_IMPORT: { label: '匯入卡表', category: 'CARDS' },
    CARD_CREATE: { label: '新增卡片', category: 'CARDS' },
    CARD_UPDATE: { label: '修改卡片', category: 'CARDS' },
    CARD_IMAGE_UPDATE: { label: '更新卡圖', category: 'CARDS' },
    CARD_IMAGE_REFERENCE_FILL: { label: '補參考卡圖（Yugipedia）', category: 'CARDS' },
    CARD_DELETE: { label: '刪除卡片', category: 'CARDS' },
    CARD_BATCH_DELETE: { label: '批次刪除卡片', category: 'CARDS' },
    RARITY_RENAME: { label: '批次改稀有度名稱', category: 'CARDS' },
    RARITY_DELETE: { label: '批次刪除稀有度', category: 'CARDS' },
    CARD_NAME_FROM_YUGIPEDIA: { label: '套用 Yugipedia 卡名', category: 'CARDS' },

    PULLED_QTY_ADD: { label: '追加開盒', category: 'OPENING' },
    PULLED_QTY_DECREASE: { label: '調低開出張數', category: 'OPENING' },
    PULLED_QTY_INCREASE_FILL: { label: '調高開出張數（遞補）', category: 'OPENING' },
    PULLED_QTY_PREFILL_CONFIRM_ALL: { label: '確認全部預填張數', category: 'OPENING' },
    ALLOCATION_PUBLISH: { label: '公布配卡', category: 'OPENING' },
    PICK_LINKS_CREATE: { label: '建立分卡連結', category: 'OPENING' },
    PICK_LINKS_REVOKE: { label: '刪除分卡連結', category: 'OPENING' },

    SKU_PRICE_UPDATE: { label: '設定價格', category: 'PRICE' },
    SKU_REPRICE_LOCKED: { label: '定版後改價', category: 'PRICE' },
    PRICE_LOCK: { label: '價格定版', category: 'PRICE' },
    PRICE_UNLOCK: { label: '解除定版', category: 'PRICE' },

    ORDER_PLACE: { label: '下單', category: 'ORDERS', player: true },
    ORDER_RESUBMIT: { label: '重送下單（未重複建立）', category: 'ORDERS', player: true },
    LEFTOVER_PURCHASE: { label: '買現貨', category: 'ORDERS', player: true },
    TICKET_CANCEL: { label: '取消明細', category: 'ORDERS', player: true },
    TICKET_RETURN_REQUEST: { label: '申請退卡', category: 'ORDERS', player: true },
    TICKET_RETURN_WITHDRAW: { label: '撤回退卡申請', category: 'ORDERS', player: true },
    TICKET_RETURN_APPROVE: { label: '核准退卡', category: 'ORDERS' },
    TICKET_RETURN_REJECT: { label: '駁回退卡', category: 'ORDERS' },
    TICKET_RETURN_BY_ADMIN: { label: '代為退卡', category: 'ORDERS' },

    ORDER_CHECKOUT: { label: '結帳', category: 'FINANCE', player: true },
    ORDER_SUPPLEMENT_CHECKOUT: { label: '補結帳（現貨）', category: 'FINANCE', player: true },
    PAYMENT_CONFIRM: { label: '確認收款', category: 'FINANCE' },
    PAYMENT_CANCEL: { label: '取消收款', category: 'FINANCE' },
    ADJUSTMENT_CREATE: { label: '開立退款 / 補收', category: 'FINANCE' },
    ADJUSTMENT_CLOSE: { label: '結清退款 / 補收', category: 'FINANCE' },
    ADJUSTMENT_CONFIRM: { label: '確認已收到退款', category: 'FINANCE', player: true },

    RUTEN_EXPORT: { label: '露天導出', category: 'RUTEN' },
    RUTEN_EXPORT_CLEAR: { label: '清除露天導出標記', category: 'RUTEN' },
    RUTEN_QTY_ADJUSTED: { label: '露天數量已調整', category: 'RUTEN' },
    RUTEN_PRICE_UPDATE: { label: '設定露天價', category: 'RUTEN' },
    STOCK_QTY_UPDATE: { label: '修改露天上架張數', category: 'RUTEN' },
    RUTEN_IMAGE_UPDATE: { label: '更新露天照片', category: 'RUTEN' },
    INVENTORY_UPDATE: { label: '調整庫存', category: 'RUTEN' },
    INVENTORY_BATCH: { label: '批次調整庫存', category: 'RUTEN' },
    SHOP_OPEN: { label: '公布群內現貨', category: 'BOX' },
    SHOP_STOP: { label: '停止群內現貨', category: 'BOX' },
    SHOP_PRICE_UPDATE: { label: '設定現貨價', category: 'BOX' },
    SHOP_DELIVER: { label: '現貨交卡', category: 'ORDERS' },
    SHOP_DELIVER_CANCEL: { label: '取消交卡', category: 'ORDERS' },

    // 整盒預購（lib/box-preorder）；成本價、專屬價的紀錄只存「有沒有改」與金額，操作紀錄頁本來就只有管理員看得到
    BOX_PREORDER_CREATE: { label: '開整盒預購', category: 'BOX' },
    BOX_PREORDER_UPDATE: { label: '修改整盒預購', category: 'BOX' },
    BOX_PREORDER_OPEN: { label: '開放整盒喊單', category: 'BOX' },
    BOX_PREORDER_CLOSE: { label: '整盒截單叫貨', category: 'BOX' },
    BOX_PREORDER_ARRIVE: { label: '整盒公布到貨', category: 'BOX' },
    BOX_PREORDER_ARCHIVE: { label: '結束整盒預購', category: 'BOX' },
    BOX_QTY_SET: { label: '喊盒', category: 'ORDERS', player: true },
    BOX_PROXY_RETURN: { label: '代為退盒', category: 'ORDERS' },
    BOX_CHECKOUT: { label: '整盒結帳', category: 'FINANCE', player: true },
    BOX_DELIVER: { label: '整盒交貨', category: 'ORDERS' },
    BOX_DELIVER_CANCEL: { label: '取消整盒交貨', category: 'ORDERS' },
    BOX_PRICE_OVERRIDE: { label: '整盒單價覆寫', category: 'PRICE' },
    MEMBER_TERM_UPDATE: { label: '整盒專屬價設定', category: 'MEMBERS' },

    USER_UPDATE: { label: '修改會員', category: 'MEMBERS' },
    USER_DELETE: { label: '刪除會員', category: 'MEMBERS' },
    USER_ANONYMIZE: { label: '清除個資', category: 'MEMBERS' },
    USER_CLEANUP: { label: '批次清除會員', category: 'MEMBERS' },
    USER_FORCE_LOGOUT: { label: '強制重新登入', category: 'MEMBERS' },

    MAINTENANCE_ON: { label: '開啟維護模式', category: 'SYSTEM' },
    MAINTENANCE_OFF: { label: '關閉維護模式', category: 'SYSTEM' },
    AUDIT_CLEANUP: { label: '清除過期操作紀錄', category: 'SYSTEM' },
}

// 系統自動執行的操作（定期清除）沒有登入者，操作人記這個值
export const SYSTEM_ACTOR = 'SYSTEM'

export const actionLabel = (type: string) => ACTIONS[type]?.label ?? type
export const actionCategory = (type: string): AuditCategory => ACTIONS[type]?.category ?? 'SYSTEM'
export const isPlayerAction = (type: string) => ACTIONS[type]?.player === true

// 某分類（與是否包含群友操作）對應的動作類型，給資料庫查詢用
export function actionTypesFor(category: AuditCategory | null, includePlayer: boolean): string[] {
    return Object.entries(ACTIONS)
        .filter(([, info]) => (category === null || info.category === category) && (includePlayer || !info.player))
        .map(([type]) => type)
}

// 某分類裡「群友的操作」類型；其中後台代做的（afterVal.byAdmin，例如代加剩卡、後台取消）仍算後台操作，預設要列出
export function playerActionTypesFor(category: AuditCategory | null): string[] {
    return Object.entries(ACTIONS)
        .filter(([, info]) => (category === null || info.category === category) && info.player)
        .map(([type]) => type)
}

// ---------- 摘要 ----------

export type AuditLogLike = {
    actionType: string
    skuId: number | null
    beforeVal: unknown
    afterVal: unknown
    ticketIds: number[]
}

// 查詢端提供：品項（卡號 + 稀有度）與會員名稱；查不到時回傳 null
export type SummaryContext = {
    sku: (skuId: number) => string | null
    user: (userId: string) => string | null
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const money = (v: unknown) => (num(v) === null ? '未定價' : `$${num(v)}`)
const count = (v: unknown) => (v && typeof v === 'object' ? Object.keys(v as object).length : 0)
const sumValues = (v: unknown) => Object.values(obj(v)).reduce<number>((s, x) => s + (num(x) ?? 0), 0)

const ROLE_NAMES: Record<string, string> = { PLAYER: '一般會員', ASSISTANT: '助手', ADMIN: '管理員' }
// 庫存操作（api/admin/boxes/[code]/ruten PATCH、lib/inventory/inventory-math）
// allot、return 是共用池（2026-12）以前的舊紀錄
const INVENTORY_OP_LABELS: Record<string, string> = { allot: '撥給露天', return: '從露天撥回', sold: '露天賣出', unsell: '更正露天已賣', restock: '補手上現貨', deduct: '扣減手上現貨' }
const INVENTORY_NOQTY_LABELS: Record<string, string> = { adjusted: '已到露天調整數量', unlist: '清除導出標記' }
const BATCH_OP_LABELS: Record<string, string> = { return: '撥回', unlist: '清除導出標記', restock: '補貨' }
const PHASE_NAMES: Record<string, string> = { OPEN: '預購', ADDON: '加購', LEFTOVER: '現貨加購' }

// 下單的品項 [{ skuId, qty }]：「2 個品項 3 張」
function orderItemsText(items: unknown): string {
    const list = Array.isArray(items) ? items.map(obj) : []
    const cards = list.reduce((s, i) => s + (num(i.qty) ?? 0), 0)
    return `${list.length} 個品項 ${cards} 張`
}
const STATUS_NAMES: Record<string, string> = { PENDING: '待審核', APPROVED: '已核准', DISABLED: '已停用' }

// 一句話說明這筆紀錄做了什麼（不含操作人、卡盒、對象，那些另有欄位）；沒有特別寫的回傳空字串
export function summarize(log: AuditLogLike, ctx: SummaryContext): string {
    const before = obj(log.beforeVal)
    const after = obj(log.afterVal)
    const sku = log.skuId !== null ? ctx.sku(log.skuId) ?? `品項 #${log.skuId}` : null
    const withSku = (text: string) => (sku ? `${sku}：${text}` : text)

    switch (log.actionType) {
        case 'BOX_CREATE':
            return `${str(after.code) ?? ''} ${str(after.name) ?? ''}`.trim()
        case 'SALE_CREATE':
            return after.kind === 'STOCK'
                ? `上架露天：${num(after.skuCount) ?? 0} 個品項、共 ${num(after.totalQty) ?? 0} 張`
                : `單卡預購：${num(after.skuCount) ?? 0} 個品項${num(after.skippedSkuCount) ? `（不賣 ${num(after.skippedSkuCount)} 個）` : ''}`
        case 'BOX_DELETE': {
            const o = obj(before.orders)
            // 新紀錄存 playerIds（顯示時查名字、查不到顯示已刪除會員）；舊紀錄的 players（名稱）已由 scripts/migrate-box-delete-players.mjs 換掉，這裡仍相容
            const players = Array.isArray(o.playerIds)
                ? o.playerIds.map((id) => ctx.user(String(id)) ?? '已刪除會員')
                : Array.isArray(o.players)
                  ? o.players.map(String)
                  : []
            // 強制刪除（測試資料）：前面標「強制刪除：原因」
            const forced = before.force === true ? `強制刪除：${str(before.reason) ?? ''}・` : ''
            const base = `${forced}${str(before.code) ?? ''} ${str(before.name) ?? ''}`.trim()
            return players.length > 0
                ? `${base}（連同 ${players.length} 位群友的訂單、${num(o.tickets) ?? 0} 張號碼牌：${players.slice(0, 10).join('、')}${players.length > 10 ? '…' : ''}）`
                : base
        }
        case 'BOX_UPDATE':
            return `修改：${Object.keys(after).join('、') || '—'}`
        case 'CARD_IMPORT':
            return `匯入 ${num(after.cardCount) ?? 0} 張卡，新增 ${num(after.createdSkus) ?? 0} 個品項`
        case 'CARD_BATCH_DELETE':
            return `刪除 ${Array.isArray(before.cards) ? before.cards.length : 0} 張卡`
        case 'CARD_NAME_FROM_YUGIPEDIA': {
            const list = Array.isArray(after.cards) ? after.cards : []
            const first = obj(list[0])
            return `${list.length} 張卡改成 Yugipedia 的卡名${list.length === 1 ? `：${str(first.cardNumber) ?? ''} ${str(first.name) ?? ''}` : ''}`
        }
        case 'RARITY_RENAME': {
            const n = (v: unknown) => (Array.isArray(v) ? v.length : 0)
            const extra = [n(after.merged) > 0 && `刪除重複 ${n(after.merged)} 張`, n(after.skipped) > 0 && `略過 ${n(after.skipped)} 張`].filter(Boolean)
            return `${str(before.rarity) ?? ''} → ${str(after.rarity) ?? ''}：改名 ${n(after.renamed)} 張${extra.length ? `（${extra.join('、')}）` : ''}`
        }
        case 'RARITY_DELETE': {
            const n = (v: unknown) => (Array.isArray(v) ? v.length : 0)
            const extra = [n(after.deletedCards) > 0 && `整張刪除 ${n(after.deletedCards)} 張`, n(after.skipped) > 0 && `略過 ${n(after.skipped)} 張`].filter(Boolean)
            return `${str(before.rarity) ?? ''}：刪除 ${n(after.removed)} 張卡的這個稀有度${extra.length ? `（${extra.join('、')}）` : ''}`
        }
        case 'CARD_CREATE':
        case 'CARD_DELETE': {
            const card = log.actionType === 'CARD_CREATE' ? after : before
            return `${str(card.cardNumber) ?? ''} ${str(card.nameZh) ?? str(card.name) ?? ''}`.trim()
        }
        case 'PULLED_QTY_DECREASE':
            return withSku(`開出 ${num(before.pulledQty) ?? '—'} → ${num(after.pulledQty) ?? '—'} 張${str(after.reason) ? `（${str(after.reason)}）` : ''}`)
        case 'PULLED_QTY_ADD':
            return `追加 ${count(after.add)} 個品項、共 ${sumValues(after.add)} 張`
        case 'PULLED_QTY_INCREASE_FILL':
            return `調高 ${count(after.increased)} 個品項，遞補 ${log.ticketIds.length} 張`
        case 'PULLED_QTY_PREFILL_CONFIRM_ALL':
            return `確認 ${num(after.confirmed) ?? 0} 項`
        case 'ALLOCATION_PUBLISH':
            return `需求 ${num(after.demand) ?? '—'} 張，配到 ${num(after.allocated) ?? log.ticketIds.length} 張`
        case 'PICK_LINKS_CREATE':
            return `${num(after.groups) ?? 0} 組、${num(after.members) ?? 0} 人`
        case 'PICK_LINKS_REVOKE':
            return `刪除 ${num(after.removed) ?? 0} 個連結`
        case 'SKU_PRICE_UPDATE': {
            const n = count(after)
            if (n !== 1) return `${n} 個品項`
            const [id, price] = Object.entries(after)[0]
            return `${ctx.sku(Number(id)) ?? `品項 #${id}`}：${money(obj(before)[id])} → ${money(price)}`
        }
        case 'SKU_REPRICE_LOCKED': {
            const kind = after.kind === 'CORRECTION' ? '修正價格' : after.kind === 'MARKET' ? '行情調整' : ''
            const why = [kind, str(after.reason)].filter(Boolean).join('：')
            return withSku(`${money(before.price)} → ${money(after.price)}${why ? `（${why}）` : ''}`)
        }
        case 'ORDER_PLACE':
        case 'LEFTOVER_PURCHASE': {
            const kind = log.actionType === 'LEFTOVER_PURCHASE' ? '' : `${PHASE_NAMES[str(after.phase) ?? ''] ?? '下單'} `
            const ticket = num(after.ticketNo) === null ? '' : `#${num(after.ticketNo)}・`
            return `${kind}${ticket}${orderItemsText(after.items)}${after.byAdmin ? '（後台代加）' : ''}`
        }
        case 'ORDER_RESUBMIT':
            return `網路重送，沿用號碼牌 #${num(after.ticketNo) ?? '—'}，沒有重複建立${after.byAdmin ? '（後台代加）' : ''}`
        case 'TICKET_CANCEL':
            return withSku(after.byAdmin ? '後台取消' : '本人取消')
        case 'TICKET_RETURN_REQUEST':
        case 'TICKET_RETURN_WITHDRAW':
        case 'TICKET_RETURN_REJECT':
            return sku ?? ''
        case 'TICKET_RETURN_APPROVE':
        case 'TICKET_RETURN_BY_ADMIN': {
            const promoted = str(after.promotedUserId)
            const fill = promoted
                ? `遞補給 ${ctx.user(promoted) ?? '已刪除會員'}`
                : after.backfill === false
                  ? '轉成庫存'
                  : before.isAllocated
                    ? '沒有人可遞補'
                    : ''
            return withSku([fill, str(after.reason)].filter(Boolean).join('・'))
        }
        case 'ORDER_CHECKOUT':
        case 'ORDER_SUPPLEMENT_CHECKOUT':
            return `${log.ticketIds.length} 張・${money(after.total)}${after.byAdmin === true ? '（代結帳）' : ''}`
        case 'PAYMENT_CONFIRM':
            return `${money(after.total)}${after.withCheckout === true ? '（代結帳並收款）' : ''}`
        case 'PAYMENT_CANCEL':
            return money(after.total)
        case 'ADJUSTMENT_CREATE': {
            const amount = num(after.amount) ?? 0
            return `${amount < 0 ? '退款' : '補收'} $${Math.abs(amount)}${str(after.reason) ? `（${str(after.reason)}）` : ''}`
        }
        case 'ADJUSTMENT_CLOSE':
            return str(after.closeNote) ?? ''
        case 'RUTEN_EXPORT':
            return `${num(after.rows) ?? 0} 項、${num(after.qty) ?? 0} 張`
        case 'STOCK_QTY_UPDATE':
            return `改了 ${Array.isArray(after.items) ? after.items.length : 0} 個品項的張數`
        case 'SHOP_OPEN':
            return after.scheduled === true && str(after.openAt) ? `預約 ${new Date(String(after.openAt)).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })}` : '立即公布'
        case 'SHOP_STOP':
            return before.state === 'SCHEDULED' ? '取消預約' : ''
        case 'SHOP_DELIVER':
        case 'SHOP_DELIVER_CANCEL':
            return `現貨第 ${num(after.round) ?? 1} 張訂單`
        case 'SHOP_PRICE_UPDATE':
        case 'RUTEN_PRICE_UPDATE':
            return `${Array.isArray(after.items) ? after.items.length : 0} 個品項`
        case 'CARD_IMAGE_UPDATE':
            return `${str(after.cardNumber) ?? ''} ${after.imageUrl ? '上傳卡圖' : '移除卡圖'}`.trim()
        case 'BOX_COVER_UPDATE':
            return after.coverImageUrl ? (str(after.source) ? `套用封面（${str(after.source)}）` : '上傳封面') : '移除封面'
        case 'CARD_IMAGE_REFERENCE_FILL': {
            // 一次補圖合併成一筆（api/admin/cards/[id]/image）：cardNumbers 補了哪幾張、firstAt / lastAt 起訖時間
            const n = Array.isArray(after.cardNumbers) ? after.cardNumbers.length : 0
            const t = (v: unknown) => (str(v) ? new Date(String(v)).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false }) : null)
            const [from, to] = [t(after.firstAt), t(after.lastAt)]
            return `補了 ${n} 張${from && to ? `（${from === to ? from : `${from}–${to}`}）` : ''}`
        }
        case 'RUTEN_IMAGE_UPDATE':
            return withSku(after.rutenImageUrl ? '上傳照片' : '移除照片')
        case 'INVENTORY_UPDATE': {
            const noQty = INVENTORY_NOQTY_LABELS[String(after.op)]
            if (noQty) return withSku(`${noQty}（露天掛 ${num(before.listed) ?? 0} → ${num(after.listed) ?? 0} 張）`)
            return withSku(`${INVENTORY_OP_LABELS[String(after.op)] ?? '調整'} ${num(after.qty) ?? 0} 張`)
        }
        case 'INVENTORY_BATCH':
            return `批次${BATCH_OP_LABELS[String(after.op)] ?? '調整'} ${num(after.rows) ?? 0} 項共 ${num(after.qty) ?? 0} 張`
        case 'USER_UPDATE': {
            const changes: string[] = []
            if (before.role !== after.role) changes.push(`角色 ${ROLE_NAMES[String(before.role)] ?? before.role} → ${ROLE_NAMES[String(after.role)] ?? after.role}`)
            if (before.status !== after.status) changes.push(`${STATUS_NAMES[String(before.status)] ?? before.status} → ${STATUS_NAMES[String(after.status)] ?? after.status}`)
            if (before.groupNickname !== after.groupNickname) changes.push(`暱稱 ${str(before.groupNickname) ?? '（無）'} → ${str(after.groupNickname) ?? '（無）'}`)
            return changes.join('、')
        }
        case 'USER_CLEANUP':
            return `刪除 ${num(after.deleted) ?? 0} 個帳號`
        case 'MAINTENANCE_ON':
            return str(after.message) ?? ''
        case 'AUDIT_CLEANUP':
            return `刪除 ${num(after.deleted) ?? 0} 筆（${str(after.before) ?? ''} 以前）`
        default:
            return ''
    }
}
