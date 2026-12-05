'use client'

import { notify } from '@/app/_components/dialog'

// 套用 Yugipedia 卡名（補參考卡圖、檢查卡表共用）：呼叫 /api/admin/boxes/[code]/reference-names
// 日文卡名改成 Yugipedia 上這個卡號的、中文卡名重新查（查不到清空）；有人訂的卡伺服器會略過
// 有略過、查不到中文名時跳視窗說明；回傳改好的卡（更新卡片列表用），失敗回 null

export type RenamedCard = { cardId: number; cardNumber: string; name: string; nameZh: string | null }
export type NameChange = { cardId: number; cardNumber: string; name: string; yugipediaName: string }

const LIST_MAX = 10

export async function applyYugipediaNames(code: string, list: NameChange[], next = ''): Promise<RenamedCard[] | null> {
    try {
        const data = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/reference-names`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ changes: list.map((m) => ({ cardId: m.cardId, from: m.name, to: m.yugipediaName })) }),
        }).then((res) => res.json())
        if (!data.success) {
            await notify(data.error, { title: '套用卡名失敗' })
            return null
        }
        const notes = [
            data.zhFailed && '中文卡名查詢失敗，這幾張的中文名已清空，之後可以手動補。',
            !data.zhFailed && data.noZh.length > 0 && `${data.noZh.length} 張查不到中文卡名，已清空：${data.noZh.slice(0, LIST_MAX).join('、')}`,
            data.skipped.length > 0 &&
                `${data.skipped.length} 張沒改：\n${(data.skipped as { cardNumber: string; reason: string }[])
                    .map((m) => `${m.cardNumber}：${m.reason}`)
                    .join('\n')}`,
        ].filter(Boolean)
        if (notes.length > 0) await notify(`已套用 ${data.updated.length} 張的卡名${next}。\n\n${notes.join('\n\n')}`, { title: '套用 Yugipedia 卡名' })
        return data.updated as RenamedCard[]
    } catch {
        await notify('套用卡名的請求失敗，請確認網路狀態', { title: '套用卡名失敗' })
        return null
    }
}
