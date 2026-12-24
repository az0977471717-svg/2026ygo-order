'use client'

import { CodeTag } from '@/app/_components/code-tag'
import { useState, useEffect, useRef, useCallback, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { getBoxPhase, getBoxStatusBadge, isBoxOrderable, isNotYetOpen, isPreorderOpen, msUntilNextPhaseChange } from '@/lib/box/box-status'
import { loadMeResult, type Me } from '@/lib/core/me'
import type { BoxCatalog } from '@/lib/box/catalog'
import { rarityRank } from '@/lib/box/rarity'
import { cardName, cardNameMatches } from '@/lib/box/display-name'
import { filterCards } from '@/lib/box/card-filter'
import { formatPrice } from '@/lib/order/bill'
import MemberNotice from '../../member-notice'
import { ask, notify } from '../../_components/dialog'
import { ChevronLeftIcon, ExternalLinkIcon, ImageIcon, UserIcon } from '../../_components/icons'
import { newSubmissionKey, parsePendingSubmission, pendingStorageKey, type PendingSubmission } from '@/lib/order/submission'
import { buildDraft, draftStorageKey, restoreDraft } from '@/lib/order/order-draft'
import { MAX_QTY_PER_SKU } from '@/lib/order/order-items'
import { useRefreshOnReturn } from '@/app/_components/use-refresh-on-return'
import { useCollapseOnScroll } from '@/app/_components/use-collapse-on-scroll'

// 卡盒預購頁：選卡、填張數、送出預購；截單後到配卡公布前店長配卡中，只能檢視
// 預購結束後（或沒有預購的盒子）群內現貨開放中是買現貨（階段 LEFTOVER，見 lib/shop/shop-rules playerBoxTiming）：
// 只列出買得到的卡，張數上限為剩餘張數，先搶先得；送出時帶畫面上的價格，店長剛改價會被擋下、更新價格後再確認
// 已訂購的明細、取消 / 退卡、費用與結帳都在「我的訂單」（/orders/[code]）
//
// 卡表（catalog）由伺服器預先渲染並快取，打開就看得到；
// 即時資料（卡盒目前狀態、自己的明細、剩卡張數）載入後才能下單。
// 稀有度 tag（固定在頁首）：可複選，只顯示有該稀有度的卡、且卡片裡只列出該稀有度；切換 tag 時已選的張數會保留
// 依「現在時間」判斷的狀態與日期顯示也等即時資料載入後才算，避免伺服器與瀏覽器渲染結果不同
// 尚未開放：不顯示卡表與下單區，只顯示開放時間（群友看到按不了會以為壞了）；開放時間到時自動重新載入
// 送出不會重複下單：每次送出帶冪等鍵（lib/order/submission），沒收到回應時用同一個鍵自動重送一次；
// 還是沒回應就重新載入明細，看到新的號碼牌就當作已送出（清空已選），沒看到則保留已選、再按送出也不會重複
// 選到一半的卡存在 localStorage（lib/order/order-draft）：頁面被關掉或重新載入後，重新打開同一盒自動帶回來
// （送出沒收到回應的還原優先；同一階段、一天內才還原；送出成功或全部調成 0 就刪掉）
// 還沒確認成功的送出存在 sessionStorage：玩家沒收到回應就重新整理頁面時，載入後判斷已送出（提示去我的訂單），
// 或還原已選的卡與同一個鍵（再按送出也不會重複）

type Live = {
    box: {
        status: string
        openAt: string
        closeAt: string
        allocatedAt: string | null
        pricesLockedAt: string | null
        leftoverClosedAt: string | null
        shopOpenAt: string | null
    }
    tickets: { skuId: number; ticketNo: number }[]
    preorderQty: number // 現貨期間：預購配到（或還在排）的張數
    leftovers: Record<string, number> | null
    leftoverPrices: Record<string, number>
    // 價格定版後還沒定價的剩卡：顯示但不能買
    unpricedLeftovers: number[]
}

type OrderResponse = { success: boolean; message?: string; error?: string; code?: string }

// 送出下單；斷線或回應不是 JSON（例如逾時的錯誤頁）回傳 null，代表不知道伺服器有沒有收到
async function postOrder(body: string): Promise<OrderResponse | null> {
    try {
        const res = await fetch('/api/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
        return await res.json()
    } catch (e) {
        console.error(e)
        return null
    }
}

// sessionStorage 可能被停用（無痕模式等）：讀寫失敗就當作沒有，不影響下單
function readPending(code: string): PendingSubmission | null {
    try {
        return parsePendingSubmission(sessionStorage.getItem(pendingStorageKey(code)))
    } catch {
        return null
    }
}
function savePending(code: string, pending: Omit<PendingSubmission, 'savedAt'>) {
    try {
        sessionStorage.setItem(pendingStorageKey(code), JSON.stringify({ ...pending, savedAt: Date.now() }))
    } catch {}
}
function clearPending(code: string) {
    try {
        sessionStorage.removeItem(pendingStorageKey(code))
    } catch {}
}

// 選到一半的卡（localStorage 可能被停用：讀寫失敗就當作沒有）
function readDraft(code: string): string | null {
    try {
        return localStorage.getItem(draftStorageKey(code))
    } catch {
        return null
    }
}
function writeDraft(code: string, qtyMap: Record<number, number>, phase: string) {
    try {
        const draft = buildDraft(qtyMap, phase)
        if (draft) localStorage.setItem(draftStorageKey(code), JSON.stringify(draft))
        else localStorage.removeItem(draftStorageKey(code))
    } catch {}
}

// 載入時要還原的「選到一半的卡」：同一階段、還能下單才還原；張數依現在的上限調低（剩卡可能被買走、卡表可能改過）
function draftToRestore(code: string, catalog: BoxCatalog, l: Live): Record<number, number> | null {
    const b = { ...catalog, ...l.box }
    if (!isBoxOrderable(b)) return null
    const phase = getBoxPhase(b)
    const skuIds = new Set(catalog.cards.flatMap((c) => c.skus.map((sku) => sku.id)))
    const maxOf = (skuId: number) => {
        if (!skuIds.has(skuId)) return 0
        if (phase !== 'LEFTOVER') return 99
        return l.unpricedLeftovers.includes(skuId) ? 0 : (l.leftovers?.[skuId] ?? 0)
    }
    return restoreDraft(readDraft(code), phase, maxOf)
}

async function loadLive(code: string): Promise<{ live: Live | null; error: string }> {
    try {
        const res = await fetch(`/api/box/${encodeURIComponent(code)}`)
        const data = await res.json()
        if (data.success) {
            return {
                live: {
                    box: data.box,
                    tickets: data.tickets,
                    preorderQty: data.preorderQty ?? 0,
                    leftovers: data.leftovers,
                    leftoverPrices: data.leftoverPrices ?? {},
                    unpricedLeftovers: data.unpricedLeftovers ?? [],
                },
                error: '',
            }
        }
        return { live: null, error: data.error }
    } catch (e) {
        console.error(e)
        return { live: null, error: '載入失敗，請稍後再試' }
    }
}

// 短時間格式（MM/DD HH:mm），避免手機頁首截斷截單時間
const fmtShortTime = (iso: string) =>
    new Date(iso).toLocaleString('zh-TW', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

// tabs：同一盒也開了整盒預購時，頁首下方的「單卡預購／整盒預購」分頁（box-tabs）
export default function BoxOrder({ catalog, tabs }: { catalog: BoxCatalog; tabs?: ReactNode }) {
    const router = useRouter()
    const code = catalog.code
    const [live, setLive] = useState<Live | null>(null)
    const [liveError, setLiveError] = useState('')
    const [qtyMap, setQtyMap] = useState<Record<number, number>>({})
    const [submitting, setSubmitting] = useState(false)
    // 同一時間只送出一次（state 要等重新渲染才生效，用 ref 擋住極快的連點）
    const submittingRef = useRef(false)
    // 冪等鍵：同一份已選內容重送時沿用；送出成功或改了張數就換新的
    const submissionKey = useRef<string | null>(null)
    // 載入時的還原做完才開始存選到一半的卡（不然一開始的空白會把存好的刪掉）
    const draftReady = useRef(false)
    const [me, setMe] = useState<Me | null>(null)
    // 選中的稀有度 tag；空陣列 = 全部
    const [rarityFilter, setRarityFilter] = useState<string[]>([])
    const [cardQuery, setCardQuery] = useState('')
    const [onlyPicked, setOnlyPicked] = useState(false)
    // 點卡圖放大
    const [zoom, setZoom] = useState<{ src: string; alt: string } | null>(null)
    // 載不到的卡圖網址（網址打錯、外部圖庫掛掉）：當作沒圖，不留空白框
    const [brokenImages, setBrokenImages] = useState<Set<string>>(() => new Set())
    const markBroken = (url: string) => setBrokenImages((prev) => (prev.has(url) ? prev : new Set(prev).add(url)))

    // 放大時鎖背景捲動並支援按 Esc 關閉
    useEffect(() => {
        if (!zoom) return
        const prevOverflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setZoom(null)
        }
        window.addEventListener('keydown', onKey)
        return () => {
            document.body.style.overflow = prevOverflow
            window.removeEventListener('keydown', onKey)
        }
    }, [zoom])

    const headerCollapsed = useCollapseOnScroll()
    // 上次即時資料的階段（null = 還沒載入過）：判斷是不是從預購跨到剩卡加購
    const phaseRef = useRef<'OPEN' | 'LEFTOVER' | 'OTHER' | null>(null)
    const applyLive = useCallback(
        (result: Awaited<ReturnType<typeof loadLive>>) => {
            setLive(result.live)
            setLiveError(result.error)
            if (!result.live) return
            const nextBox = { ...catalog, ...result.live.box }
            const orderable = isBoxOrderable(nextBox)
            const leftoverPhase = getBoxPhase(nextBox) === 'LEFTOVER'
            // 上次看到的是預購、這次變成剩卡加購（例如手機休眠沒跑到截單計時器，切回來才更新）：
            // 預購時選的卡不能當成剩卡購物車，清掉重選
            const prevPhase = phaseRef.current
            phaseRef.current = leftoverPhase ? 'LEFTOVER' : orderable ? 'OPEN' : 'OTHER'
            if (!orderable || (leftoverPhase && prevPhase !== null && prevPhase !== 'LEFTOVER')) {
                submissionKey.current = null
                setQtyMap({})
                setOnlyPicked(false)
                return
            }
            if (leftoverPhase) {
                const unpricedSet = new Set(result.live.unpricedLeftovers)
                const leftoversMap = result.live.leftovers ?? {}
                setQtyMap((prev) => {
                    let changed = false
                    const next: Record<number, number> = {}
                    for (const [k, qty] of Object.entries(prev)) {
                        const id = Number(k)
                        const max = unpricedSet.has(id) ? 0 : (leftoversMap[id] ?? 0)
                        const clamped = Math.min(qty, max)
                        if (clamped !== qty) changed = true
                        if (clamped > 0) next[id] = clamped
                    }
                    if (changed) submissionKey.current = null
                    // 剩卡被搶光、已選全被清掉：一併關掉「只看已選」（不然下次選第一張時卡表只剩那張）
                    if (changed && Object.keys(next).length === 0) setOnlyPicked(false)
                    return changed ? next : prev
                })
            }
        },
        [catalog]
    )

    useEffect(() => {
        let ignore = false
        Promise.all([loadLive(code), loadMeResult()]).then(([result, meRes]) => {
            if (ignore) return
            const user = meRes.ok ? meRes.user : null
            setMe(user)
            applyLive(result)
            // 讀不到登入狀態（網路暫時失敗）：不動草稿與待送資料（不還原也不覆寫，draftReady 維持 false），請群友重新整理
            if (!meRes.ok) {
                void notify('讀不到登入狀態（網路可能不穩），選到一半的卡都還在，請重新整理頁面。', { title: '連線不穩' })
                return
            }
            // 上次送出沒收到回應就離開或重新整理：已經送出就提示，否則還原已選的卡與同一個鍵
            const pending = result.live ? readPending(code) : null
            if (!result.live || !pending) {
                const restored = result.live && user?.status === 'APPROVED' ? draftToRestore(code, catalog, result.live) : null
                if (restored) {
                    setQtyMap(restored)
                    const n = Object.values(restored).reduce((sum, q) => sum + q, 0)
                    void notify(`已帶回上次選到一半的卡（${n} 張），確認後再按送出。
不要的話把張數調回 0 即可。`, { title: '還原選到一半的卡' })
                }
                draftReady.current = true
                return
            }
            draftReady.current = true
            if (result.live.tickets.some((t) => t.ticketNo > pending.lastTicketNo)) {
                clearPending(code)
                void notify('上次送出時網路不穩沒收到回應，但其實已經送出了。\n請到上方「我的訂單」確認張數。', { title: '已送出' })
            } else {
                const nextBox = { ...catalog, ...result.live.box }
                if (!isBoxOrderable(nextBox) || user?.status !== 'APPROVED') {
                    clearPending(code)
                    void notify('上次送出時沒收到回應，且目前已停止下單，未送出的選卡已清除。', { title: '未送出' })
                    return
                }
                const phase = getBoxPhase(nextBox)
                const unpricedSet = new Set(result.live.unpricedLeftovers)
                const leftoversMap = result.live.leftovers ?? {}
                const restored: Record<number, number> = {}
                let clamped = false
                for (const [k, qty] of Object.entries(pending.qtyMap)) {
                    const id = Number(k)
                    const max = phase === 'LEFTOVER' ? (unpricedSet.has(id) ? 0 : (leftoversMap[id] ?? 0)) : 99
                    const q = Math.min(qty, max)
                    if (q !== qty) clamped = true
                    if (q > 0) restored[id] = q
                }
                if (Object.keys(restored).length === 0) {
                    clearPending(code)
                    void notify('上次送出時沒收到回應，且原本選的現貨目前已被搶完。', { title: '未送出' })
                    return
                }
                // 張數若被裁切就重算冪等鍵（送出內容與原本不同）
                submissionKey.current = clamped ? null : pending.key
                setQtyMap(restored)
                void notify(
                    clamped
                        ? '上次送出時沒收到回應，已幫你還原選的卡，並依最新剩餘張數自動調整。\n確認後再按送出即可。'
                        : '上次送出時沒收到回應，已幫你還原選的卡。\n確認後再按送出即可，不會重複下單。',
                    { title: '還原已選的卡' }
                )
            }
        })
        return () => {
            ignore = true
        }
        // catalog 是伺服器傳進來的卡表，同一盒不會變
    }, [code, catalog, applyLive])

    // 已選的卡一有變動就存起來（只存目前可下單的階段）
    const draftPhase = live ? getBoxPhase({ ...catalog, ...live.box }) : null
    useEffect(() => {
        if (!draftReady.current || !draftPhase) return
        writeDraft(code, qtyMap, draftPhase)
    }, [code, qtyMap, draftPhase])

    // max：剩卡加購時為剩餘張數，其餘為 99
    const changeQty = (skuId: number, delta: number, max = 99) => {
        submissionKey.current = null
        // 改了張數，之前「沒收到回應」的待送資料就作廢（否則 1 小時內重新整理會把舊的選卡帶回來）
        clearPending(code)
        setQtyMap((prev) => ({ ...prev, [skuId]: Math.max(0, Math.min(max, (prev[skuId] || 0) + delta)) }))
        // 減到一張都沒選：關掉「只看已選」（不然下次選第一張時整份卡表會只剩那張）
        const next = Math.max(0, Math.min(max, (qtyMap[skuId] || 0) + delta))
        if (totalQty - (qtyMap[skuId] || 0) + next === 0) setOnlyPicked(false)
    }

    const totalQty = Object.values(qtyMap).reduce((sum, q) => sum + q, 0)

    // 開放 / 截單時間到時重新載入即時資料：尚未開放的卡表自動出現、截單後自動換成配卡中（只能檢視）
    const liveBox = live?.box ?? null
    useEffect(() => {
        if (!liveBox) return
        const ms = msUntilNextPhaseChange([liveBox])
        if (ms === null) return
        const timer = setTimeout(() => loadLive(code).then(applyLive), ms + 500)
        return () => clearTimeout(timer)
    }, [liveBox, code, applyLive])

    // 切到背景一陣子再回來（例如在 LINE 看到公布配卡、剩卡公告）：重抓即時資料
    // 回來那一下網路不穩就保留原本畫面，不換成錯誤；已選的卡在 qtyMap 與草稿裡，不受影響
    useRefreshOnReturn(() => {
        loadLive(code).then((result) => {
            if (result.live) applyLive(result)
        })
    })

    // 狀態以即時資料為準（頁面快取中的狀態可能較舊）；即時資料載入前不判斷
    const box = live ? { ...catalog, ...live.box } : null
    const tickets = live?.tickets ?? []
    const isOpen = box ? isBoxOrderable(box) : false
    // isAddon：剩卡加購（畫面用土黃色；以前截單後的加購也算，已取消）；isLeftover：剩卡加購
    const isAddon = box ? isOpen && !isPreorderOpen(box) : false
    const isLeftover = box ? getBoxPhase(box) === 'LEFTOVER' : false
    const isPriceLocked = !!box?.pricesLockedAt
    const kind = isLeftover ? '現貨' : isAddon ? '加購' : '預購'
    // 沒有預購、只有群內現貨的盒子（周邊、直接開盒）
    const shopOnly = (box ?? catalog).status === 'SHOP'
    const leftoverOf = (skuId: number) => live?.leftovers?.[skuId] ?? 0
    const leftoverPriceOf = (skuId: number): number | null => {
        const p = live?.leftoverPrices?.[skuId]
        return typeof p === 'number' ? p : null
    }
    const isUnpriced = (skuId: number) => isLeftover && (live?.unpricedLeftovers ?? []).includes(skuId)
    // 剩卡加購小計（已定價的張數加總，與尚未定價張數）
    const leftoverSummary = isLeftover
        ? Object.entries(qtyMap).reduce(
              (acc, [k, qty]) => {
                  if (qty <= 0) return acc
                  const p = leftoverPriceOf(Number(k))
                  if (p === null) acc.unpricedQty += qty
                  else acc.total += p * qty
                  return acc
              },
              { total: 0, unpricedQty: 0 }
          )
        : null
    // 剩卡加購：最多買剩餘張數；尚未定價的剩卡不能買
    // 一次最多 99 張（MAX_QTY_PER_SKU，後端同一個上限）；剩卡加購再受剩卡張數限制
    const skuMax = (skuId: number) => (isLeftover ? (isUnpriced(skuId) ? 0 : Math.min(MAX_QTY_PER_SKU, leftoverOf(skuId))) : MAX_QTY_PER_SKU)
    // 剩卡加購只列出還有剩的品項
    const visibleCards = isLeftover
        ? catalog.cards
              .map((card) => ({ ...card, skus: card.skus.filter((sku) => leftoverOf(sku.id) > 0) }))
              .filter((card) => card.skus.length > 0)
        : catalog.cards

    // 稀有度 tag：依卡表中第一次出現的順序，張數 = 有這個稀有度的卡數（剩卡加購時只算有剩的）
    const rarityTags: { rarity: string; count: number }[] = []
    for (const card of visibleCards) {
        for (const sku of card.skus) {
            const tag = rarityTags.find((t) => t.rarity === sku.rarity)
            if (tag) tag.count++
            else rarityTags.push({ rarity: sku.rarity, count: 1 })
        }
    }
    // 依常見稀有度由低到高排序（lib/box/rarity.ts）；不在清單裡的稀有度維持出現順序、排在最後
    rarityTags.sort((a, b) => rarityRank(a.rarity) - rarityRank(b.rarity))
    // 切到剩卡加購等情況時，已選但不存在的 tag 自動忽略
    const activeFilter = rarityFilter.filter((r) => rarityTags.some((t) => t.rarity === r))
    const kw = cardQuery.trim().toLowerCase()
    const pickingOnly = onlyPicked && totalQty > 0
    // 只看已選：列出所有已選的卡，暫時不套用關鍵字與稀有度（設定保留，關掉後恢復），不然會以為選的卡不見了
    const filteredCards = filterCards(visibleCards, {
        kw: pickingOnly ? '' : kw,
        rarities: pickingOnly ? [] : activeFilter,
        pickedOnly: pickingOnly ? qtyMap : null,
        matchesName: (card, k) => cardNameMatches({ name: cardName(card), nameJp: card.name }, k),
    })
    const hasFilter = !!kw || activeFilter.length > 0
    const clearFilters = () => {
        setCardQuery('')
        setRarityFilter([])
    }
    const toggleRarity = (rarity: string) =>
        setRarityFilter((prev) => (prev.includes(rarity) ? prev.filter((r) => r !== rarity) : [...prev, rarity]))
    // 卡盒在可下單期間，且玩家是管理員核准過的會員，才能填張數與送出
    const canOrder = isOpen && me?.status === 'APPROVED'
    // 每個品項我已訂購的張數，顯示在卡表上
    const orderedBySku = tickets.reduce<Record<number, number>>((acc, t) => {
        acc[t.skuId] = (acc[t.skuId] ?? 0) + 1
        return acc
    }, {})
    const orderUrl = `/orders/${encodeURIComponent(code)}`
    const badge = box ? getBoxStatusBadge(box) : null
    // 即時資料載入前依快取當下判斷（與伺服器渲染一致），載入後依現在時間
    const notYet = box ? isNotYetOpen(box) : catalog.notYetWhenCached
    // 官方商品頁連結的文案：已經有卡圖（上傳的、補的參考圖或露天實卡照）時，提醒卡圖僅供參考
    const hasCardImage = catalog.cards.some((c) => c.imageUrl)

    const handleClearCart = async () => {
        if (totalQty === 0) return
        if (!(await ask(`確定清空已選的 ${totalQty} 張卡嗎？`, { title: '清空已選', confirmText: '清空', danger: true }))) return
        submissionKey.current = null
        clearPending(code)
        setQtyMap({})
        setOnlyPicked(false)
    }

    // 送出前統一列出本次已選清單確認（避免誤觸，也讓開了篩選的群友看得到全部已選品項）
    const confirmSubmit = () => {
        const skuInfo = new Map(catalog.cards.flatMap((c) => c.skus.map((s) => [s.id, { card: c, rarity: s.rarity }] as const)))
        const lines = Object.entries(qtyMap)
            .filter(([, qty]) => qty > 0)
            .map(([k, qty]) => {
                const id = Number(k)
                const info = skuInfo.get(id)
                const p = isLeftover ? leftoverPriceOf(id) : null
                const label = info ? `${cardName(info.card)}（${info.rarity}）` : `#${id}`
                return `• ${label} × ${qty}${p !== null ? `（${formatPrice(p * qty)}）` : isLeftover ? '（尚未定價）' : ''}`
            })
        const summaryText =
            isLeftover && leftoverSummary && (leftoverSummary.total > 0 || leftoverSummary.unpricedQty === 0)
                ? `\n${isPriceLocked ? '合計' : '預估'}：${formatPrice(leftoverSummary.total)}（共 ${totalQty} 張）`
                : `\n共 ${totalQty} 張`
        // 和底部小計一樣：有還沒定價的剩卡要寫出來，價格定了才知道金額
        const unpricedText =
            isLeftover && leftoverSummary && leftoverSummary.unpricedQty > 0 ? `，含 ${leftoverSummary.unpricedQty} 張尚未定價（定價後才知道金額）` : ''
        const noteText = isLeftover
            ? '\n\n⚠️ 現貨先搶先得，買到即配到；買了不能自己退卡（無反悔期），有問題請聯絡店長。送出後就可以到「我的訂單」結帳。確定要送出嗎？'
            : '\n\n送出後會取得號碼牌；截單前都可以到「我的訂單」修改或取消。確定要送出嗎？'
        return ask(`${lines.join('\n')}${summaryText}${unpricedText}${noteText}`, {
            title: `確認送出${kind}`,
            confirmText: '確認送出',
            cancelText: '再檢查一下',
        })
    }
    const handleSubmit = async () => {
        if (totalQty === 0 || submittingRef.current) return
        // 一按就先擋：確認框出現前的連點不會排出第二個確認框（第一筆送完清掉冪等鍵後，第二個確認會變成重複下單）
        submittingRef.current = true
        const ok = await Promise.resolve().then(confirmSubmit).catch(() => false)
        if (!ok) {
            submittingRef.current = false
            return
        }
        setSubmitting(true)
        submissionKey.current ??= newSubmissionKey()
        // 送出前我最大的號碼牌：沒收到回應時，用來判斷這次是不是其實已經送出
        const lastTicketNo = Math.max(0, ...tickets.map((t) => t.ticketNo))
        savePending(code, { key: submissionKey.current, qtyMap, lastTicketNo })
        const body = JSON.stringify({
            boxId: catalog.id,
            items: Object.entries(qtyMap)
                .filter(([, qty]) => qty > 0)
                .map(([skuId, qty]) => ({ skuId: Number(skuId), qty })),
            // 現貨：畫面上看到的價格，店長剛改價時伺服器會擋下（PRICE_CHANGED）
            ...(isLeftover && {
                prices: Object.fromEntries(
                    Object.entries(qtyMap)
                        .filter(([, qty]) => qty > 0)
                        .map(([skuId]) => [skuId, leftoverPriceOf(Number(skuId))])
                ),
            }),
            submissionKey: submissionKey.current,
        })
        try {
            // 沒收到回應：用同一個鍵自動重送一次（伺服器同一個鍵只會建立一次號碼牌）
            const data = (await postOrder(body)) ?? (await postOrder(body))
            if (!data) {
                const result = await loadLive(code)
                applyLive(result)
                const sent = result.live?.tickets.filter((t) => t.ticketNo > lastTicketNo) ?? []
                if (sent.length > 0) {
                    clearPending(code)
                    submissionKey.current = null
                    setQtyMap({})
                    setOnlyPicked(false)
                    void notify(`網路不穩沒收到回應，但${kind}已經送出了（號碼牌 #${sent[0].ticketNo}）。\n請到上方「我的訂單」確認張數。`, {
                        title: `${kind}完成`,
                    })
                } else {
                    void notify(`網路不穩，沒收到伺服器回應。\n選的卡都還在，請確認網路後再按一次送出（不會重複${kind}）。`, {
                        title: '操作失敗',
                    })
                }
                return
            }
            // 提示視窗不等關閉，背景同時重新載入即時資料
            // 收到回應就確定結果了（失敗時伺服器整筆取消、沒有建立任何東西），不用再還原
            clearPending(code)
            if (data.success) {
                submissionKey.current = null
                setQtyMap({})
                setOnlyPicked(false)
                const refreshPromise = loadLive(code).then(applyLive)
                if (isLeftover) {
                    void ask(`${data.message}\n要直接前往本盒訂單查看或結帳嗎？`, {
                        title: `${kind}完成`,
                        confirmText: '前往本盒訂單 →',
                        cancelText: '繼續逛',
                    }).then((go) => {
                        if (go) router.push(orderUrl)
                    })
                } else {
                    void ask(`${data.message}\n截單前都可以到本盒訂單查看與修改。`, {
                        title: `${kind}完成`,
                        confirmText: '查看本盒訂單 →',
                        cancelText: '繼續逛',
                    }).then((go) => {
                        if (go) router.push(orderUrl)
                    })
                }
                await refreshPromise
            } else {
                const refreshed = await loadLive(code)
                // 剩卡搶購失敗時，同步更新並裁切已歸零／不足的品項，避免畫面藏掉卻卡死無法重送
                applyLive(refreshed)
                // 「確認後可直接再送出」只在還能買、而且還有已選的卡時才寫（停售、被搶光時不會誤導群友再按一次）
                const stillOpen = refreshed.live ? isBoxOrderable({ ...catalog, ...refreshed.live.box }) : false
                const stillPicked =
                    stillOpen &&
                    Object.entries(qtyMap).some(
                        ([k, q]) => q > 0 && !(refreshed.live?.unpricedLeftovers ?? []).includes(Number(k)) && (refreshed.live?.leftovers?.[Number(k)] ?? 0) > 0
                    )
                // 重新載入也失敗（網路斷了）時不知道現在狀況，不亂報已停售或已售完
                const extra = !isLeftover || !refreshed.live || data.code === 'PRICE_CHANGED'
                    ? ''
                    : stillPicked
                      ? '\n已更新為最新現貨張數並自動調整已選數量，確認後可直接再送出。'
                      : stillOpen
                        ? '\n你選的現貨已經沒有了，畫面已更新為最新現貨。'
                        : '\n現貨已經停止販售，畫面已更新。'
                void notify(`${kind}失敗: ${data.error}${extra}`, { title: '操作失敗' })
            }
        } finally {
            submittingRef.current = false
            setSubmitting(false)
        }
    }

    return (
        <main className="min-h-screen bg-gray-100 pb-28 text-gray-800">
            {/* 跟大廳同樣的淺色頁首；加購、剩卡加購用標題旁的標籤提示（原本整條頁首變黃色） */}
            <header className="bg-white border-b border-gray-200 sticky top-0 z-10 typing-static">
                {/* 往下捲時收起大廳連結與卡盒名稱，只留「代號・截單」一行（搜尋與篩選照樣固定），往上捲再展開 */}
                <div className={`max-w-md mx-auto px-4 ${headerCollapsed ? 'pt-1.5 pb-1' : 'pt-3 pb-2'}`}>
                    <div className={`flex items-center justify-between gap-2 text-xs font-bold ${headerCollapsed ? 'hidden' : ''}`}>
                        <Link href="/" className="flex items-center gap-1 text-gray-600 hover:text-gray-800 py-1.5 pr-2">
                            <ChevronLeftIcon size={16} />
                            大廳
                        </Link>
                        {me && (
                            <Link href="/orders" className="flex items-center gap-1 text-emerald-700 py-1.5 pl-2">
                                <UserIcon size={16} />
                                我的訂單
                            </Link>
                        )}
                    </div>
                    <h1 className={`text-lg font-black leading-snug scroll-line ${headerCollapsed ? 'sr-only' : ''}`}>{catalog.name}</h1>
                    <p className="flex items-center gap-2 text-xs text-gray-600 mt-0.5 min-w-0">
                        {isAddon && (
                            <span
                                className={`shrink-0 font-bold px-2 py-0.5 rounded-full ${
                                    isLeftover ? 'bg-orange-100 text-orange-800' : 'bg-amber-100 text-amber-800'
                                }`}
                            >
                                {kind}
                            </span>
                        )}
                        {!catalog.itemMode && <CodeTag code={catalog.code} />}
                        {box && !isLeftover && !shopOnly && <span className="scroll-line">截單 {fmtShortTime(box.closeAt)}</span>}
                    </p>
                </div>
                {tabs}
                {/* 搜尋卡名／卡號 ＋ 只看已選切換 */}
                {!notYet && visibleCards.length > 0 && (
                    <div className="max-w-md mx-auto flex items-center gap-1.5 px-4 pb-2">
                        <div className="relative flex-1 min-w-0">
                            <input
                                type="search"
                                value={cardQuery}
                                onChange={(e) => setCardQuery(e.target.value)}
                                placeholder="🔍 搜卡號或卡名…"
                                aria-label="搜尋卡號或卡名"
                                className="no-search-cancel w-full text-sm border border-gray-300 rounded-lg pl-2.5 pr-8 py-1.5 bg-gray-50"
                            />
                            {/* 自己的清除鈕：iOS Safari 不一定有原生的 ✕ */}
                            {cardQuery && (
                                <button
                                    type="button"
                                    onClick={() => setCardQuery('')}
                                    aria-label="清除搜尋"
                                    className="absolute right-1 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center text-gray-400 font-bold"
                                >
                                    ✕
                                </button>
                            )}
                        </div>
                        {canOrder && totalQty > 0 && (
                            <button
                                type="button"
                                onClick={() => setOnlyPicked((v) => !v)}
                                aria-pressed={pickingOnly}
                                className={`shrink-0 text-xs font-bold px-2.5 py-2 rounded-lg border ${
                                    pickingOnly ? 'bg-emerald-700 text-white border-emerald-700' : 'bg-emerald-50 text-emerald-800 border-emerald-600'
                                }`}
                            >
                                只看已選 ({totalQty})
                            </button>
                        )}
                    </div>
                )}
                {/* 稀有度 tag：可複選，橫向滑動；選中的用主色（深色模式也清楚） */}
                {rarityTags.length > 1 && !notYet && (
                    <div className="max-w-md mx-auto flex gap-1.5 overflow-x-auto px-4 pb-3 text-xs" role="group" aria-label="依稀有度篩選">
                        <button
                            onClick={() => setRarityFilter([])}
                            aria-pressed={activeFilter.length === 0}
                            className={`shrink-0 font-bold px-3 py-1.5 rounded-full ${
                                activeFilter.length === 0 ? 'bg-emerald-700 text-white' : 'bg-gray-100 text-gray-700'
                            }`}
                        >
                            全部
                        </button>
                        {rarityTags.map((t) => {
                            const on = activeFilter.includes(t.rarity)
                            return (
                                <button
                                    key={t.rarity}
                                    onClick={() => toggleRarity(t.rarity)}
                                    aria-pressed={on}
                                    className={`shrink-0 font-bold px-3 py-1.5 rounded-full ${on ? 'bg-emerald-700 text-white' : 'bg-gray-100 text-gray-700'}`}
                                >
                                    {t.rarity}
                                    <span className="font-normal opacity-70"> {t.count}</span>
                                </button>
                            )
                        })}
                    </div>
                )}
            </header>

            <div className="max-w-md mx-auto p-4 space-y-6">
                {box && badge ? (
                    <div className="flex items-center gap-2 text-sm">
                        <span className={`${badge.className} text-xs font-semibold px-2.5 py-0.5 rounded`}>{badge.label}</span>
                        <span className="text-xs text-gray-500">
                            {isLeftover || shopOnly
                                ? box.shopOpenAt && `${new Date(box.shopOpenAt).toLocaleString()} 起`
                                : `${new Date(box.openAt).toLocaleString()} ~ ${new Date(box.closeAt).toLocaleString()}`}
                        </span>
                    </div>
                ) : (
                    <p className="text-xs text-gray-400">
                        {liveError || '載入卡盒狀態中...'}
                        {liveError && (
                            <button
                                type="button"
                                onClick={() => {
                                    setLiveError('')
                                    void loadLive(code).then(applyLive)
                                }}
                                className="ml-2 underline font-bold text-gray-600"
                            >
                                重新載入
                            </button>
                        )}
                    </p>
                )}
                {/* 官方商品頁：預購時新卡在官方資料庫還查不到，官方商品頁會陸續公開卡圖 */}
                {catalog.officialUrl && (
                    <a
                        href={catalog.officialUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-3 bg-white border border-gray-200 rounded-xl px-4 py-3 text-sm hover:bg-gray-50"
                    >
                        <ImageIcon size={22} className="shrink-0 text-emerald-700" />
                        <span className="flex-1 min-w-0">
                            <span className="block font-bold text-gray-800">{hasCardImage ? '官方商品頁' : '看官方卡圖'}</span>
                            <span className="block text-xs text-gray-500">
                                {hasCardImage ? '下方卡圖僅供參考，正式卡面以官方公布為準' : '官方商品頁，已公開的收錄卡會陸續放上去'}
                            </span>
                        </span>
                        <ExternalLinkIcon size={16} className="shrink-0 text-gray-400" />
                    </a>
                )}
                {notYet && (
                    <div className="bg-sky-50 border border-sky-200 text-sky-800 p-4 rounded-xl text-center space-y-1">
                        <p className="font-bold">⏰ 此卡盒尚未開放{shopOnly ? '' : '預購'}</p>
                        {box && <p className="text-sm">{new Date(box.openAt).toLocaleString()} 開放，屆時卡表會自動出現</p>}
                    </div>
                )}
                {box && !isOpen && !notYet && !isLeftover && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-800 text-sm p-3 rounded-lg">
                        {box.status === 'ARCHIVED'
                            ? '這盒的預購已結束，僅能檢視；已訂購的卡請到「我的訂單」結帳。'
                            : getBoxPhase(box) === 'CLOSED'
                              ? (
                                    <>
                                        <strong>預購已截單，店長正在開盒配卡。</strong>
                                        <br />
                                        這段期間不能下單、取消或申請退卡。公布配卡後，配到的卡可以申請退卡（到價格定版當天 23:59）；價格定版後，有剩的卡由店長公布<strong>現貨</strong>（先搶先得）。
                                    </>
                                )
                              : box.allocatedAt
                                ? '配卡已公布，配到的卡請到「我的訂單」查看、結帳；店長公布現貨時，買得到的卡會出現在這裡。'
                                : '此卡盒目前不在預購期間，僅能檢視。'}
                    </div>
                )}
                {isLeftover && !box?.leftoverClosedAt && (
                    <div className="bg-orange-50 border border-orange-300 text-orange-800 text-sm px-3 py-2 rounded-lg space-y-0.5">
                        <p>
                            以下是<strong>現貨</strong>，先搶先得，買到即配到，送出後就能到「我的訂單」結帳
                        </p>
                        <p className="text-xs text-orange-900 font-bold">⚠️ 現貨買了不能自己退卡（無反悔期），有問題請聯絡店長。</p>
                    </div>
                )}
                {isLeftover && box?.leftoverClosedAt && (
                    <div className="bg-gray-100 border border-gray-300 text-gray-700 text-sm px-3 py-2 rounded-lg">
                        <strong>現貨已停止販售</strong>。
                    </div>
                )}
                {live && me?.status !== 'APPROVED' && <MemberNotice me={me} />}

                {/* 我的訂單入口 */}
                {tickets.length > 0 && (
                    <Link
                        href={orderUrl}
                        className="flex items-center justify-between gap-2 bg-blue-50 border border-blue-200 text-blue-800 p-3 rounded-xl"
                    >
                        <span className="text-sm">
                            🛒 這盒你已{isLeftover ? '買現貨' : '訂購'} <strong>{tickets.length}</strong> 張
                            <span className="text-xs text-blue-600">
                                （號碼牌 {[...new Set(tickets.map((t) => t.ticketNo))].map((n) => `#${n}`).join('、')}）
                            </span>
                        </span>
                        <span className="shrink-0 text-xs font-bold">{box && isPreorderOpen(box) ? '查看 / 修改 →' : '查看 →'}</span>
                    </Link>
                )}

                {/* 現貨期間：預購配到的卡在我的訂單（上面的入口只算現貨） */}
                {isLeftover && (live?.preorderQty ?? 0) > 0 && (
                    <Link href={orderUrl} className="flex items-center justify-between gap-2 bg-white border border-gray-200 text-gray-700 p-3 rounded-xl text-sm">
                        <span>
                            📦 預購的卡 <strong>{live?.preorderQty}</strong> 張在「我的訂單」
                        </span>
                        <span className="shrink-0 text-xs font-bold">查看 →</span>
                    </Link>
                )}
                {/* 卡表與下單區（尚未開放不顯示） */}
                {!notYet && (
                <div className="space-y-4">
                    <h3 className="font-bold text-gray-700">
                        📦 {box && isOpen ? `開放${kind}卡表` : '卡表'}
                        {activeFilter.length > 0 && (
                            <span className="ml-2 text-xs font-normal text-gray-500">
                                {activeFilter.join('、')}・{filteredCards.length} 張卡
                            </span>
                        )}
                    </h3>
                    {filteredCards.length === 0 && hasFilter && !pickingOnly ? (
                        <div className="text-center py-6 space-y-2">
                            <p className="text-xs text-gray-400">沒有符合篩選條件的卡片。</p>
                            <button
                                type="button"
                                onClick={clearFilters}
                                className="text-xs bg-white border border-gray-300 px-3 py-1.5 rounded-lg font-bold text-gray-700"
                            >
                                清除篩選
                            </button>
                        </div>
                    ) : filteredCards.length === 0 ? (
                        <p className="text-xs text-gray-400 text-center py-6">
                            {pickingOnly
                                ? '沒有已選的卡片。'
                                : isLeftover
                                  ? box?.leftoverClosedAt
                                      ? '現貨已停止販售。'
                                      : '目前沒有現貨。'
                                  : '此卡盒尚未建立卡片。'}
                        </p>
                    ) : (
                        filteredCards.map((card) => (
                            <div key={card.id} className="bg-white p-4 rounded-xl shadow-sm border border-gray-200 flex gap-4">
                                {/* 有圖才顯示（點縮圖放大）；沒圖或載不到都不留空位，文字直接靠左 */}
                                {card.imageUrl && !brokenImages.has(card.imageUrl) && (
                                    <button
                                        type="button"
                                        onClick={() => setZoom({ src: card.imageUrl!, alt: cardName(card) })}
                                        className="shrink-0 self-start"
                                        aria-label={`放大 ${cardName(card)} 卡圖`}
                                    >
                                        {/* 卡圖在 R2 等外部網址，不走 next/image 圖片優化（要設網域、可能產生費用） */}
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img
                                            src={card.imageUrl}
                                            alt={cardName(card)}
                                            loading="lazy"
                                            onError={() => markBroken(card.imageUrl!)}
                                            // 卡表是預先渲染的：圖片可能在頁面載入完成前就失敗、錯過 onError，掛上時再檢查一次
                                            ref={(el) => {
                                                if (el?.complete && el.naturalWidth === 0) markBroken(card.imageUrl!)
                                            }}
                                            className="w-20 aspect-[59/86] object-cover rounded bg-gray-100"
                                        />
                                    </button>
                                )}
                                <div className="flex-1 min-w-0 space-y-2">
                                    <div>
                                        <div className="text-xs text-gray-400">{card.cardNumber}</div>
                                        <div className="font-bold">{cardName(card)}</div>
                                        {/* 有中文名時，日文原名小字顯示在下方 */}
                                        {card.nameZh && <div className="text-[11px] text-gray-400">{card.name}</div>}
                                    </div>
                                    {card.skus.map((sku) => (
                                        <div key={sku.id} className="flex justify-between items-center gap-2 text-sm">
                                            <span className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                                                <span className="text-xs bg-gray-100 border border-gray-200 px-2 py-0.5 rounded">{sku.rarity}</span>
                                                {isLeftover && (
                                                    <span className="text-[10px] text-orange-700 bg-orange-50 px-1.5 py-0.5 rounded font-bold">
                                                        剩 {leftoverOf(sku.id)} 張
                                                    </span>
                                                )}
                                                {isLeftover && leftoverPriceOf(sku.id) !== null && (
                                                    <span className="text-[11px] font-bold text-slate-700">
                                                        {formatPrice(leftoverPriceOf(sku.id) as number)}
                                                        {!isPriceLocked && <span className="font-normal text-[10px] text-gray-500"> 預估</span>}
                                                    </span>
                                                )}
                                                {isUnpriced(sku.id) && (
                                                    <span className="text-[10px] text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded">
                                                        尚未定價
                                                    </span>
                                                )}
                                                {orderedBySku[sku.id] > 0 && (
                                                    <span className="text-[10px] text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded">
                                                        已訂購 {orderedBySku[sku.id]} 張
                                                    </span>
                                                )}
                                            </span>
                                            {/* 不能下單時（截單後配卡中、封存等）不顯示張數按鈕，只能看；即時資料載入前先照常顯示 */}
                                            {(isOpen || !box) && (
                                            <div className="flex items-center gap-1.5 shrink-0">
                                                <button
                                                    onClick={() => changeQty(sku.id, -1, skuMax(sku.id))}
                                                    disabled={!canOrder || !qtyMap[sku.id]}
                                                    className="w-9 h-9 rounded-lg bg-gray-200 font-bold text-base disabled:opacity-40"
                                                    aria-label={`減少 ${cardName(card)} ${sku.rarity}`}
                                                >
                                                    −
                                                </button>
                                                <span className="w-6 text-center font-bold">{qtyMap[sku.id] || 0}</span>
                                                <button
                                                    onClick={() => changeQty(sku.id, 1, skuMax(sku.id))}
                                                    disabled={!canOrder || (qtyMap[sku.id] || 0) >= skuMax(sku.id)}
                                                    className={`w-9 h-9 rounded-lg ${isLeftover ? 'bg-orange-600' : 'bg-emerald-600'} text-white font-bold text-base disabled:opacity-40`}
                                                    aria-label={`增加 ${cardName(card)} ${sku.rarity}`}
                                                >
                                                    +
                                                </button>
                                            </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ))
                    )}
                </div>
                )}
            </div>

            {/* 底部送出列：清空降成左側小字遠離右手主按鈕，避免誤觸 */}
            {canOrder && (
                <div className="fixed bottom-0 inset-x-0 z-20 bg-white border-t border-gray-200 shadow-lg px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] typing-hidden">
                    <div className="max-w-md mx-auto flex items-center gap-3">
                        <div className="text-sm text-gray-600 flex-1 min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-gray-800">
                                    已選 {totalQty} 張
                                    {isLeftover && totalQty > 0 && leftoverSummary && (leftoverSummary.total > 0 || leftoverSummary.unpricedQty === 0)
                                        ? `・${isPriceLocked ? '' : '預估 '}${formatPrice(leftoverSummary.total)}`
                                        : ''}
                                </span>
                                {totalQty > 0 && (
                                    <button
                                        type="button"
                                        onClick={handleClearCart}
                                        disabled={submitting}
                                        className="text-xs text-gray-500 underline min-h-8 px-1.5 disabled:opacity-40"
                                    >
                                        清空
                                    </button>
                                )}
                            </div>
                            {isLeftover && totalQty > 0 && leftoverSummary ? (
                                <span className="block text-[11px] text-orange-800">
                                    還沒送出・送出即搶到
                                    {leftoverSummary.unpricedQty > 0 && (
                                        <span className="text-gray-500">（含 {leftoverSummary.unpricedQty} 張未定價）</span>
                                    )}
                                </span>
                            ) : (
                                totalQty > 0 && <span className="block text-[11px] text-gray-500">還沒送出・按右邊才算喊單</span>
                            )}
                        </div>
                        <button
                            onClick={handleSubmit}
                            disabled={submitting || totalQty === 0}
                            className={`shrink-0 ${isAddon ? 'bg-orange-600 hover:bg-orange-700' : 'bg-emerald-700 hover:bg-emerald-800'} text-white px-5 py-2.5 rounded-xl font-bold text-sm disabled:opacity-50`}
                        >
                            {submitting
                                ? '送出中...'
                                : totalQty > 0
                                  ? isLeftover
                                      ? `搶購現貨 (${totalQty})`
                                      : `送出${kind} (${totalQty})`
                                  : isLeftover
                                    ? '搶購現貨'
                                    : `送出${kind}`}
                        </button>
                    </div>
                </div>
            )}

            {/* 卡圖放大：點背景、右上角 ✕ 或按 Esc 關閉（並鎖背景捲動） */}
            {zoom && (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-label={zoom.alt}
                    onClick={() => setZoom(null)}
                    className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-6 cursor-zoom-out"
                >
                    <button
                        type="button"
                        onClick={() => setZoom(null)}
                        aria-label="關閉放大卡圖"
                        className="fixed top-[max(1rem,env(safe-area-inset-top))] right-4 w-10 h-10 rounded-full bg-black/60 text-white text-lg font-bold flex items-center justify-center border border-white/25"
                    >
                        ✕
                    </button>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={zoom.src} alt={zoom.alt} className="max-w-full max-h-[85vh] rounded-lg shadow-xl" />
                </div>
            )}
        </main>
    )
}
