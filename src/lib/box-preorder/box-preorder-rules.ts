// 整盒預購（sales.kind = BOX_PREORDER）的規則：純函式，前台與後台共用（不可 import prisma），規則見 box-preorder-rules.test.ts
//
// - 只有卡盒型錄（mode = CATALOG）能開，不需要卡表；一盒最多一個，跟單卡預購、群內現貨並存、互不影響
// - 狀態：準備中（DRAFT）→ 喊單中（OPEN；開放時間還沒到 = 預約開放）→ 已叫貨（ALLOCATING，或叫貨時間已過）
//         → 已到貨（allocated_at 有值，同時定版最終價 box_final_price）→ 已結束（ARCHIVED）
// - 團購價：基準每盒價（box_price，1 盒起）＋湊盒階梯（滿 N 盒 → 每盒 $X），依「全團有效盒數」套用；公布後用定版價
// - 個人單價：管理員覆寫優先；否則會員專屬折扣跟團購價取較低；都沒有就是團購價（只在伺服器算，群友只拿到自己的數字）
// - 配盒、遞補依號碼牌（ticket_no、id 由小到大）；停用的會員跳過；已結帳、被代為退盒過的群友不參與遞補

export const BOX_PREORDER = 'BOX_PREORDER'
export const MAX_BOX_PRICE = 1_000_000
export const MAX_BOX_QTY = 999 // 每人、每次最多喊幾盒；實到盒數上限也用這個量級
export const MAX_ARRIVED = 9999
export const MAX_TIERS = 10
export const MAX_REASON = 50

export type Tier = { minBoxes: number; unitPrice: number }

// ---------- 狀態 ----------

export type BoxPhase = 'DRAFT' | 'SCHEDULED' | 'OPEN' | 'ORDERED' | 'PUBLISHED' | 'ARCHIVED'
export type BoxSaleFacts = { status: string; openAt: Date | null; closeAt: Date | null; allocatedAt: Date | null }

export function boxPhase(s: BoxSaleFacts, now = new Date()): BoxPhase {
    if (s.status === 'ARCHIVED') return 'ARCHIVED'
    if (s.status === 'DRAFT') return 'DRAFT'
    if (s.allocatedAt) return 'PUBLISHED'
    if (s.status !== 'OPEN') return 'ORDERED'
    if (s.openAt && s.openAt > now) return 'SCHEDULED'
    if (s.closeAt && s.closeAt <= now) return 'ORDERED'
    return 'OPEN'
}

export const BOX_PHASE_LABELS: Record<BoxPhase, string> = {
    DRAFT: '準備中',
    SCHEDULED: '預約開放',
    OPEN: '喊單中',
    ORDERED: '已叫貨・等到貨',
    PUBLISHED: '已到貨',
    ARCHIVED: '已結束',
}

// ---------- 團購價與階梯 ----------

const sortTiers = (tiers: Tier[]) => [...tiers].sort((a, b) => a.minBoxes - b.minBoxes)

// 完整階梯：1 盒起是基準價，接著是各階
export const tierLadder = (basePrice: number, tiers: Tier[]): Tier[] => [{ minBoxes: 1, unitPrice: basePrice }, ...sortTiers(tiers)]

// 全團 total 盒時的每盒團購價（0 盒也用基準價）
export function groupUnitPrice(total: number, basePrice: number, tiers: Tier[]): number {
    let price = basePrice
    for (const t of sortTiers(tiers)) if (total >= t.minBoxes) price = t.unitPrice
    return price
}

// 下一階：還差幾盒、降到多少；已經是最低一階回傳 null
export function nextTier(total: number, basePrice: number, tiers: Tier[]): (Tier & { need: number }) | null {
    const next = sortTiers(tiers).find((t) => t.minBoxes > total)
    return next ? { ...next, need: next.minBoxes - total } : null
}

// 「降 X%」換算成整數每盒價（四捨五入到元）
export const percentToPrice = (basePrice: number, percent: number) => Math.round((basePrice * (100 - percent)) / 100)

const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max

export function parsePrice(raw: unknown, label: string): { ok: true; value: number } | { ok: false; error: string } {
    return isInt(raw, 0, MAX_BOX_PRICE) ? { ok: true, value: raw } : { ok: false, error: `${label}需為 0 ~ ${MAX_BOX_PRICE.toLocaleString()} 的整數` }
}

// 階梯驗證：盒數 2 ~ 9999 不重複；每階都要比基準價、前一階便宜（盒數越多越便宜）
export function parseTiers(raw: unknown, basePrice: number): { ok: true; tiers: Tier[] } | { ok: false; error: string } {
    if (raw === undefined || raw === null) return { ok: true, tiers: [] }
    if (!Array.isArray(raw) || raw.length > MAX_TIERS) return { ok: false, error: `湊盒階梯最多 ${MAX_TIERS} 階` }
    const tiers: Tier[] = []
    for (const r of raw as unknown[]) {
        const t = (r ?? {}) as Record<string, unknown>
        if (!isInt(t.minBoxes, 2, MAX_ARRIVED)) return { ok: false, error: '階梯的盒數需為 2 ~ 9999 的整數' }
        if (!isInt(t.unitPrice, 0, MAX_BOX_PRICE)) return { ok: false, error: '階梯的每盒價需為整數' }
        tiers.push({ minBoxes: t.minBoxes, unitPrice: t.unitPrice })
    }
    const sorted = sortTiers(tiers)
    let prev = basePrice
    for (let i = 0; i < sorted.length; i++) {
        if (i > 0 && sorted[i].minBoxes === sorted[i - 1].minBoxes) return { ok: false, error: `滿 ${sorted[i].minBoxes} 盒重複了` }
        if (sorted[i].unitPrice >= prev) return { ok: false, error: `滿 ${sorted[i].minBoxes} 盒的每盒價要比前一階便宜` }
        prev = sorted[i].unitPrice
    }
    return { ok: true, tiers: sorted }
}

// 開放後只能調降：任何盒數下的團購價都不能比原本高；違反時回傳原因
export function raisedPriceError(before: { basePrice: number; tiers: Tier[] }, after: { basePrice: number; tiers: Tier[] }): string | null {
    const points = new Set([1, ...before.tiers.map((t) => t.minBoxes), ...after.tiers.map((t) => t.minBoxes)])
    for (const q of [...points].sort((a, b) => a - b)) {
        const was = groupUnitPrice(q, before.basePrice, before.tiers)
        const now = groupUnitPrice(q, after.basePrice, after.tiers)
        if (now > was) return `已經開放喊單，價格只能調降（${q} 盒時原本每盒 $${was.toLocaleString()}，不能改成 $${now.toLocaleString()}）`
    }
    return null
}

// ---------- 個人單價（只在伺服器算） ----------

export type DiscountType = 'COST' | 'MINUS' | 'PERCENT'
export const DISCOUNT_TYPES: DiscountType[] = ['COST', 'MINUS', 'PERCENT']
export type PrivateTerm = { discountType: string; discountVal: number | null }

export function parseTerm(raw: unknown): { ok: true; term: PrivateTerm | null } | { ok: false; error: string } {
    if (raw === null || raw === undefined) return { ok: true, term: null }
    const t = raw as Record<string, unknown>
    const type = t.discountType
    if (type === 'COST') return { ok: true, term: { discountType: 'COST', discountVal: null } }
    if (type === 'MINUS') return isInt(t.discountVal, 1, MAX_BOX_PRICE) ? { ok: true, term: { discountType: 'MINUS', discountVal: t.discountVal } } : { ok: false, error: '每盒折的金額需為正整數' }
    if (type === 'PERCENT') return isInt(t.discountVal, 1, 99) ? { ok: true, term: { discountType: 'PERCENT', discountVal: t.discountVal } } : { ok: false, error: '折扣 % 需為 1 ~ 99 的整數' }
    return { ok: false, error: '折扣方式錯誤' }
}

// 會員專屬價；套不上（沒設定、成本價元老但這次沒填成本價）回傳 null
export function memberPrice(groupPrice: number, term: PrivateTerm | null, costPrice: number | null): number | null {
    if (!term) return null
    if (term.discountType === 'COST') return costPrice
    if (term.discountType === 'MINUS') return Math.max(0, groupPrice - (term.discountVal ?? 0))
    if (term.discountType === 'PERCENT') return percentToPrice(groupPrice, term.discountVal ?? 0)
    return null
}

// 有效單價：覆寫優先（可以比團購價高）；否則會員專屬價跟團購價取較低；special = 跟團購價不同（助手看不到這張單的金額）
export function effectiveUnitPrice(p: { groupPrice: number; term: PrivateTerm | null; costPrice: number | null; override: number | null }): { price: number; special: boolean } {
    if (p.override !== null) return { price: p.override, special: p.override !== p.groupPrice }
    const m = memberPrice(p.groupPrice, p.term, p.costPrice)
    if (m !== null && m < p.groupPrice) return { price: Math.max(0, m), special: true }
    return { price: p.groupPrice, special: false }
}

// 有專屬設定的訂單（不論算出來是否比較便宜），助手都看不到金額
export const hasPrivatePricing = (term: PrivateTerm | null, override: number | null) => term !== null || override !== null

// 助手看不到金額的訂單：現在有專屬設定，或結帳鎖定的單價跟團購價不同（之後取消了元老設定，舊單的價格仍不能讓助手看到）
export const isAdminOnlyOrder = (hasPrivate: boolean, snapshot: number | null, groupPrice: number) => hasPrivate || (snapshot !== null && snapshot !== groupPrice)

// ---------- 號碼牌：喊單、配盒、遞補 ----------

export type TicketLite = { id: number; ticketNo: number }
const byTicket = <T extends TicketLite>(a: T, b: T) => a.ticketNo - b.ticketNo || a.id - b.id

// 群友把喊盒數改成 target：多的發新號碼牌、少的從最後喊的開始退
export function planQtyChange(active: TicketLite[], target: number): { add: number; cancelIds: number[] } {
    const sorted = [...active].sort(byTicket)
    if (target >= sorted.length) return { add: target - sorted.length, cancelIds: [] }
    return { add: 0, cancelIds: sorted.slice(target).map((t) => t.id) }
}

// 每人上限檢查；回傳錯誤訊息或 null
export function qtyError(target: unknown, maxPerUser: number | null): string | null {
    if (!isInt(target, 0, MAX_BOX_QTY)) return `盒數需為 0 ~ ${MAX_BOX_QTY} 的整數`
    if (maxPerUser !== null && target > maxPerUser) return `每人最多喊 ${maxPerUser} 盒`
    return null
}

export type AllocTicket = TicketLite & { userId: string; disabled: boolean }

// 公布到貨：依號碼牌順序配 arrived 盒，停用的會員跳過；回傳配到的號碼牌 id
export function allocateBoxes(tickets: AllocTicket[], arrived: number): number[] {
    return [...tickets]
        .sort(byTicket)
        .filter((t) => !t.disabled)
        .slice(0, Math.max(0, arrived))
        .map((t) => t.id)
}

// 退盒後遞補：還在排隊（沒配到）的號碼牌依序補 count 盒；停用、已結帳、被代為退盒過的群友跳過
export function pickBackfill(waiting: AllocTicket[], count: number, excludedUserIds: Set<string>): number[] {
    return [...waiting]
        .sort(byTicket)
        .filter((t) => !t.disabled && !excludedUserIds.has(t.userId))
        .slice(0, Math.max(0, count))
        .map((t) => t.id)
}

// 代為退盒：從這張單最後的號碼牌退起，先退沒配到的、再退配到的；回傳要取消的 id 與其中配到的數量
export function planProxyReturn(tickets: (TicketLite & { isAllocated: boolean })[], count: number): { cancelIds: number[]; allocatedCount: number } {
    const waiting = tickets.filter((t) => !t.isAllocated).sort(byTicket).reverse()
    const allocated = tickets.filter((t) => t.isAllocated).sort(byTicket).reverse()
    const pick = [...waiting, ...allocated].slice(0, Math.max(0, count))
    return { cancelIds: pick.map((t) => t.id), allocatedCount: pick.filter((t) => t.isAllocated).length }
}

// 公布前預覽：沒配到的號碼牌
export function unallocatedAfter<T extends AllocTicket>(tickets: T[], arrived: number): T[] {
    const got = new Set(allocateBoxes(tickets, arrived))
    return [...tickets].sort(byTicket).filter((t) => !got.has(t.id))
}

// ---------- 開團、修改的參數 ----------

export type BoxSaleInput = {
    basePrice: number
    tiers: Tier[]
    openAt: Date
    closeAt: Date
    maxPerUser: number | null
    costPrice: number | null | undefined // undefined = 沒帶（不改）
}

// body: { basePrice, tiers?, openAt, closeAt, maxPerUser?, costPrice? }；時間為含時區的 ISO 字串
// checkClose：叫貨時間要在未來（開團、喊單中改時間時檢查）
export function parseBoxSaleInput(body: unknown, now: Date, checkClose = true): { ok: true; input: BoxSaleInput } | { ok: false; error: string } {
    const b = (body ?? {}) as Record<string, unknown>
    const base = parsePrice(b.basePrice, '基準每盒價')
    if (!base.ok) return base
    if (base.value <= 0) return { ok: false, error: '基準每盒價要大於 0' }
    const tiers = parseTiers(b.tiers, base.value)
    if (!tiers.ok) return tiers
    const openAt = new Date(String(b.openAt ?? ''))
    const closeAt = new Date(String(b.closeAt ?? ''))
    if (Number.isNaN(openAt.getTime()) || Number.isNaN(closeAt.getTime())) return { ok: false, error: '請填寫開放與叫貨時間' }
    if (openAt >= closeAt) return { ok: false, error: '叫貨時間必須晚於開放時間' }
    if (checkClose && closeAt <= now) return { ok: false, error: '叫貨時間已經過了，請重新選擇' }
    let maxPerUser: number | null = null
    if (b.maxPerUser !== undefined && b.maxPerUser !== null && b.maxPerUser !== '') {
        if (!isInt(b.maxPerUser, 1, MAX_BOX_QTY)) return { ok: false, error: `每人上限需為 1 ~ ${MAX_BOX_QTY} 的整數` }
        maxPerUser = b.maxPerUser
    }
    let costPrice: number | null | undefined = undefined
    if (b.costPrice === null || b.costPrice === '') costPrice = null
    else if (b.costPrice !== undefined) {
        const c = parsePrice(b.costPrice, '成本價')
        if (!c.ok) return c
        costPrice = c.value
    }
    return { ok: true, input: { basePrice: base.value, tiers: tiers.tiers, openAt, closeAt, maxPerUser, costPrice } }
}
