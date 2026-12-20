'use client'

import { useState, useEffect } from 'react'
import { ask, notify } from '@/app/_components/dialog'
import { applyYugipediaNames, type RenamedCard } from './yugipedia-names'

// 卡片管理的「🔍 用 Yugipedia 檢查卡表」（/api/admin/boxes/[code]/check-cards，只讀）
// 結果分四類：卡號與卡名不符（可以一鍵套用 Yugipedia 卡名，有人訂的不行）、少收錄、多出來的卡號、無法比對
// 少收錄的卡請用「匯入卡表」補上；預購中的新盒 Yugipedia 可能還沒收錄完整，結果只當提醒
// 不符的卡也交給卡片列表標出原因（onMismatch）；套用卡名後自動重新檢查

type CheckCard = { cardId: number; cardNumber: string; name: string; ordered: boolean }
type Check = {
    yugipediaCount: number
    setCodes: string[]
    missing: { cardNumber: string; yugipediaName: string | null }[]
    extra: CheckCard[]
    mismatch: (CheckCard & { yugipediaName: string })[]
    unchecked: CheckCard[]
}
export type MismatchMark = { cardNumber: string; reason: string }

const SHOW_MAX = 50
const mismatchReason = (m: { cardNumber: string; name: string; yugipediaName: string }) =>
    `卡表是「${m.name}」，Yugipedia 的 ${m.cardNumber} 是「${m.yugipediaName}」`

function Section({ tone, title, note, children }: { tone: 'amber' | 'sky' | 'gray'; title: string; note?: string; children: React.ReactNode }) {
    const color = { amber: 'border-amber-300 bg-amber-50 text-amber-900', sky: 'border-sky-200 bg-sky-50 text-sky-900', gray: 'border-gray-200 bg-white text-gray-700' }[tone]
    return (
        <details open className={`border rounded p-1.5 ${color}`}>
            <summary className="cursor-pointer font-bold">{title}</summary>
            {note && <p className="mt-0.5 text-[10px] opacity-80">{note}</p>}
            <ul className="mt-1 max-h-40 overflow-y-auto text-[11px] space-y-0.5">{children}</ul>
        </details>
    )
}

export default function CardListCheck({
    code,
    disabled,
    onRenamed,
    onMismatch,
    onBusyChange,
}: {
    code: string
    disabled: boolean
    onRenamed: (cards: RenamedCard[]) => void
    onMismatch: (list: MismatchMark[]) => void
    onBusyChange?: (busy: boolean) => void // 檢查 / 套用卡名中：這頁其他操作先鎖住
}) {
    const [busy, setBusy] = useState(false)
    // 檢查中被移除（例如切換頁面區塊）時也要解除，不然整頁一直鎖著
    useEffect(() => {
        onBusyChange?.(busy)
        return () => {
            if (busy) onBusyChange?.(false)
        }
    }, [busy, onBusyChange])
    const [check, setCheck] = useState<Check | null>(null)

    const run = async () => {
        setBusy(true)
        try {
            const data = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}/check-cards`, { method: 'POST' }).then((res) => res.json())
            if (!data.success) return void (await notify(data.error, { title: '檢查卡表' }))
            const c = data as Check
            setCheck(c)
            onMismatch(c.mismatch.map((m) => ({ cardNumber: m.cardNumber, reason: mismatchReason(m) })))
        } catch {
            await notify('檢查請求失敗，請確認網路狀態', { title: '檢查卡表' })
        } finally {
            setBusy(false)
        }
    }

    const applyNames = async () => {
        if (!check) return
        const list = check.mismatch.filter((m) => !m.ordered)
        if (list.length === 0) return
        const ok = await ask(
            `把這 ${list.length} 張的日文卡名改成 Yugipedia 的？\n` +
                list
                    .slice(0, 10)
                    .map((m) => `${m.cardNumber}：${m.name} → ${m.yugipediaName}`)
                    .join('\n') +
                (list.length > 10 ? `\n…等 ${list.length} 張` : '') +
                '\n\n・中文卡名會用新卡名重新查，查不到就清空（顯示日文名），之後可以手動補\n' +
                '・稀有度不會改，請對照官方卡表確認\n' +
                '・卡圖不會動；如果卡圖是照舊卡名放的，請刪掉後再按「補參考卡圖」',
            { title: '套用 Yugipedia 卡名', confirmText: '套用' }
        )
        if (!ok) return
        setBusy(true)
        const renamed = await applyYugipediaNames(code, list)
        setBusy(false)
        if (!renamed) return
        onRenamed(renamed)
        await run()
    }

    const ok = check && check.missing.length + check.extra.length + check.mismatch.length === 0
    const applicable = check?.mismatch.filter((m) => !m.ordered).length ?? 0

    return (
        <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
                <button
                    onClick={run}
                    disabled={disabled || busy}
                    className="text-xs px-2.5 py-1 rounded-lg border border-sky-600 text-sky-700 bg-white hover:bg-sky-50 disabled:opacity-40"
                >
                    {busy ? '檢查中…' : '🔍 用 Yugipedia 檢查卡表'}
                </button>
                {check && (
                    <button onClick={() => setCheck(null)} className="text-xs text-gray-500 underline">
                        關閉結果
                    </button>
                )}
            </div>
            {check && (
                <div className="border border-gray-200 bg-gray-50 rounded-lg p-2 text-xs space-y-1.5">
                    <p>
                        Yugipedia 收錄 <b>{check.yugipediaCount}</b> 張（{check.setCodes.join('、')}）
                        {ok ? '，✅ 卡表的卡號和卡名都一致。' : '，和卡表比對結果如下。'}
                        <span className="block text-[10px] text-gray-500">預購中的新盒 Yugipedia 可能還沒收錄完整，結果只當提醒。</span>
                    </p>
                    {check.mismatch.length > 0 && (
                        <Section
                            tone="amber"
                            title={`⚠️ 卡號與卡名不符 ${check.mismatch.length} 張`}
                            note="通常是卡表的卡號排錯：卡圖照卡號找，會補成別張卡的圖。"
                        >
                            {check.mismatch.slice(0, SHOW_MAX).map((m) => (
                                <li key={m.cardNumber}>
                                    {m.cardNumber}：{m.name} → {m.yugipediaName}
                                    {m.ordered && <span className="ml-1 text-red-600">（已有人訂，不能自動改，請手動處理）</span>}
                                </li>
                            ))}
                            {applicable > 0 && (
                                <li className="pt-1">
                                    <button
                                        onClick={applyNames}
                                        disabled={busy || disabled}
                                        className="bg-amber-600 text-white px-2.5 py-1 rounded font-bold disabled:opacity-40"
                                    >
                                        套用 Yugipedia 卡名（{applicable} 張）
                                    </button>
                                </li>
                            )}
                        </Section>
                    )}
                    {check.missing.length > 0 && (
                        <Section
                            tone="sky"
                            title={`📥 少收錄 ${check.missing.length} 張（Yugipedia 有、卡表沒有）`}
                            note="請用「匯入卡表」補上（同卡號不會重複建立）；不打算收的卡可以忽略。"
                        >
                            {check.missing.slice(0, SHOW_MAX).map((m) => (
                                <li key={m.cardNumber}>
                                    {m.cardNumber}
                                    {m.yugipediaName && `：${m.yugipediaName}`}
                                </li>
                            ))}
                            {check.missing.length > SHOW_MAX && <li>…等 {check.missing.length} 張</li>}
                        </Section>
                    )}
                    {check.extra.length > 0 && (
                        <Section
                            tone="gray"
                            title={`❓ 多出來的卡號 ${check.extra.length} 張（卡表有、Yugipedia 沒有）`}
                            note="可能是卡號打錯或匯錯盒，也可能 Yugipedia 還沒收錄。"
                        >
                            {check.extra.slice(0, SHOW_MAX).map((m) => (
                                <li key={m.cardNumber}>
                                    {m.cardNumber}：{m.name}
                                </li>
                            ))}
                        </Section>
                    )}
                    {check.unchecked.length > 0 && (
                        <p className="text-[10px] text-gray-500">
                            另有 {check.unchecked.length} 張不是日版卡號，無法比對：
                            {check.unchecked
                                .slice(0, 10)
                                .map((c) => c.cardNumber)
                                .join('、')}
                        </p>
                    )}
                </div>
            )}
        </div>
    )
}
