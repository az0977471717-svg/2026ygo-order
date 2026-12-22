import { useState } from 'react'
import { ask, notify } from '@/app/_components/dialog'
import type { SkuRow } from '@/app/admin/_components/sku-rows'
import { addOf, appendSummary, parseAppendDrafts, parseQty, type PulledDrafts, hasAppendDrafts } from './opening-rules'

// 追加開盒（同一個卡盒再開盒）：每一行只填這次新開出幾張（+N），伺服器加到原本的張數，原本的紀錄不動
// 可依稀有度批次追加；已公布配卡時新開出的卡先補給排隊的群友，剩下的才變剩卡（/api/admin/boxes/[code]/pulled-add）
// 防重複追加：送出時帶送出編號（requestId），伺服器看到同一編號已追加過就不再加；追加張數一改就換新編號
// 網路失敗時無法確定有沒有加上去：先重新載入張數，保留草稿與編號，再按一次送出也不會重複

export function useAppendMode({
    code,
    isPublished,
    rows,
    dirty,
    setSaving,
    onEnter,
    onSaved,
}: {
    code: string
    isPublished: boolean
    rows: SkuRow[] // 有人訂購 + 已載入的無人訂購品項（確認明細用）
    dirty: boolean // 一般模式還有沒儲存的開出張數
    setSaving: (saving: boolean) => void
    onEnter: () => void // 進入追加模式時（展開無人訂購區，讓那些品項也能追加）
    onSaved: () => Promise<void> // 追加成功後重新載入
}) {
    const [active, setActive] = useState(false)
    const [addDrafts, setAddDrafts] = useState<PulledDrafts>({})
    const [rarities, setRarities] = useState<string[]>([])
    const [batchQty, setBatchQty] = useState('')
    const [requestId, setRequestId] = useState('')
    const newRequestId = () => setRequestId(crypto.randomUUID())

    const { items, invalid, total } = parseAppendDrafts(addDrafts)
    const batch = parseQty(batchQty, 1)

    const enter = async () => {
        if (dirty) {
            await notify('還有沒儲存的開出張數，請先「儲存張數」再追加開盒。')
            return
        }
        setActive(true)
        newRequestId()
        onEnter()
    }

    const exit = async () => {
        if (items.length > 0 && !(await ask('放棄這次填的追加張數？'))) return
        setActive(false)
        setAddDrafts({})
    }

    const toggleRarity = (rarity: string) =>
        setRarities((prev) => (prev.includes(rarity) ? prev.filter((x) => x !== rarity) : [...prev, rarity]))

    // 批次追加：覆蓋這些品項目前填的追加張數
    const applyBatch = (targets: SkuRow[]) => {
        if (!batch.valid) return
        setAddDrafts((prev) => ({ ...prev, ...Object.fromEntries(targets.map((r) => [r.skuId, String(batch.value)])) }))
        newRequestId()
    }

    const submit = async () => {
        setSaving(true)
        try {
            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/pulled-add`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ items, requestId }),
            })
            const data = await res.json()
            if (!data.success) {
                await notify('追加失敗: ' + data.error)
                return
            }
            await notify(data.message)
            setAddDrafts({})
            setActive(false)
            await onSaved()
        } catch (e) {
            // 可能伺服器已經追加、只是回應沒收到：先重新載入張數再讓管理員判斷；草稿與編號保留，重送不會重複追加
            console.error(e)
            await onSaved().catch(() => {})
            await notify(
                '連線中斷，無法確認剛才的追加有沒有成功。\n\n' +
                    '已重新載入開出張數，請先檢查張數。\n' +
                    '追加張數沒改的話可以直接再按一次送出：若剛才已經成功，系統會自動略過，不會重複追加。'
            )
        } finally {
            setSaving(false)
        }
    }

    const save = async () => {
        if (invalid || items.length === 0) return
        // 已公布配卡：新開出的卡先依號碼牌補給還在排隊的群友，剩下的才變剩卡
        const summary = appendSummary(rows, items, isPublished)
        const text =
            `確定追加 ${items.length} 項、共 ${total} 張到開出張數？\n\n` +
            summary.lines.join('\n') +
            (summary.more > 0 ? `\n…還有 ${summary.more} 項` : '') +
            (isPublished
                ? `\n\n已經公布配卡了：新開出的卡會先依號碼牌補給還在排隊、沒配到的群友，預計最多補 ${summary.promoteMax} 張，其餘變庫存` +
                  '（已結帳、退過這張卡的不補，和退卡遞補相同，實際可能更少）。'
                : '')
        if (await ask(text)) await submit()
    }

    return {
        active,
        addDrafts,
        hasDrafts: hasAppendDrafts(addDrafts),
        addOf: (skuId: number) => addOf(addDrafts, skuId),
        setAdd: (skuId: number, value: string) => {
            setAddDrafts((prev) => ({ ...prev, [skuId]: value }))
            newRequestId()
        },
        itemCount: items.length,
        total,
        invalid,
        rarities,
        toggleRarity,
        batchQty,
        setBatchQty,
        batch,
        applyBatch,
        enter,
        exit,
        save,
    }
}

export type AppendMode = ReturnType<typeof useAppendMode>
