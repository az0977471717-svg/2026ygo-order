import { useState } from 'react'
import type { SkuRow } from '@/app/admin/_components/sku-rows'
import { addOf, parseAppendDrafts, parseQty, type PulledDrafts } from './opening-rules'

// 追加開盒（同一個卡盒再開盒）：每一行只填這次新開出幾張（+N），伺服器加到原本的張數，原本的紀錄不動
// 可依稀有度批次追加；已公布配卡時新開出的卡先補給排隊的群友，剩下的才變剩卡（/api/admin/boxes/[code]/pulled-add）

export function useAppendMode({
    code,
    isPublished,
    dirty,
    setSaving,
    onEnter,
    onSaved,
}: {
    code: string
    isPublished: boolean
    dirty: boolean // 一般模式還有沒儲存的開出張數
    setSaving: (saving: boolean) => void
    onEnter: () => void // 進入追加模式時（展開無人訂購區，讓那些品項也能追加）
    onSaved: () => Promise<void> // 追加成功後重新載入
}) {
    const [active, setActive] = useState(false)
    const [addDrafts, setAddDrafts] = useState<PulledDrafts>({})
    const [rarities, setRarities] = useState<string[]>([])
    const [batchQty, setBatchQty] = useState('')

    const { items, invalid, total } = parseAppendDrafts(addDrafts)
    const batch = parseQty(batchQty, 1)

    const enter = () => {
        if (dirty) {
            alert('還有沒儲存的開出張數，請先「儲存張數」再追加開盒。')
            return
        }
        setActive(true)
        onEnter()
    }

    const exit = () => {
        if (items.length > 0 && !confirm('放棄這次填的追加張數？')) return
        setActive(false)
        setAddDrafts({})
    }

    const toggleRarity = (rarity: string) =>
        setRarities((prev) => (prev.includes(rarity) ? prev.filter((x) => x !== rarity) : [...prev, rarity]))

    // 批次追加：覆蓋這些品項目前填的追加張數
    const applyBatch = (targets: SkuRow[]) => {
        if (!batch.valid) return
        setAddDrafts((prev) => ({ ...prev, ...Object.fromEntries(targets.map((r) => [r.skuId, String(batch.value)])) }))
    }

    const submit = async () => {
        setSaving(true)
        try {
            const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/pulled-add`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ items }),
            })
            const data = await res.json()
            if (!data.success) {
                alert('追加失敗: ' + data.error)
                return
            }
            alert(data.message)
            setAddDrafts({})
            setActive(false)
            await onSaved()
        } catch (e) {
            console.error(e)
            alert('追加請求失敗，請確認網路狀態')
        } finally {
            setSaving(false)
        }
    }

    const save = () => {
        if (invalid || items.length === 0) return
        // 已公布配卡：新開出的卡先依號碼牌補給還在排隊的群友，剩下的才變剩卡
        const text =
            `確定追加 ${items.length} 項、共 ${total} 張到開出張數？` +
            (isPublished
                ? '\n\n已經公布配卡了：新開出的卡會先依號碼牌補給還在排隊、沒配到的群友' +
                  '（已結帳、退過這張卡的不補，和退卡遞補相同），補完剩下的才變剩卡。'
                : '')
        if (confirm(text)) submit()
    }

    return {
        active,
        addDrafts,
        hasDrafts: Object.keys(addDrafts).length > 0,
        addOf: (skuId: number) => addOf(addDrafts, skuId),
        setAdd: (skuId: number, value: string) => setAddDrafts((prev) => ({ ...prev, [skuId]: value })),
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
