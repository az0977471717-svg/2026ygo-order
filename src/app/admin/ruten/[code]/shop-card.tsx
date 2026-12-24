'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ask, notify } from '@/app/_components/dialog'
import { SHOP_STATE_LABELS, type ShopState } from '@/lib/shop/shop-rules'

// 庫存頁上方的「群內現貨」卡片：狀態、公布（立即或預約）、停止；規則見 lib/shop/shop-rules
// 現貨價在下面庫存區的「設定現貨價」設定；只有管理員能公布、停止（助手只看得到狀態）

type ShopInfo = {
    shop: { id: number; openAt: string | null; stoppedAt: string | null } | null
    state: ShopState
    hasPreorder: boolean
    openBlock: string | null
}

const fmt = (iso: string) => new Date(iso).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

// datetime-local 的預設值：明天 20:00（本地時間）
function tomorrowEvening() {
    const d = new Date()
    d.setDate(d.getDate() + 1)
    d.setHours(20, 0, 0, 0)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const CHIP: Record<ShopState, string> = {
    DRAFT: 'bg-gray-100 text-gray-700',
    SCHEDULED: 'bg-amber-100 text-amber-800',
    OPEN: 'bg-violet-100 text-violet-800',
    STOPPED: 'bg-gray-100 text-gray-700',
}

export function ShopCard({
    code,
    admin,
    availableQty,
    unit = '張',
    onChanged,
}: {
    code: string
    admin: boolean
    availableQty?: number
    unit?: string
    onChanged?: () => void
}) {
    const api = `/api/admin/boxes/${encodeURIComponent(code)}/shop`
    const [info, setInfo] = useState<ShopInfo | null>(null)
    const [scheduling, setScheduling] = useState(false)
    const [at, setAt] = useState(tomorrowEvening)
    const [busy, setBusy] = useState(false)

    useEffect(() => {
        let alive = true
        fetch(api)
            .then((r) => r.json())
            .then((data) => {
                if (alive && data.success) setInfo(data)
            })
            .catch(() => {})
        return () => {
            alive = false
        }
    }, [api])

    const post = async (body: object) => {
        setBusy(true)
        try {
            const data = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json())
            if (!data.success) {
                await notify(data.error ?? '操作失敗')
                return
            }
            setInfo(data)
            setScheduling(false)
            await notify(data.message)
            onChanged?.()
        } catch {
            await notify('網路中斷，請重新整理確認狀態')
        } finally {
            setBusy(false)
        }
    }

    const openNow = async () => {
        if (
            !(await ask('現在公布群內現貨？群友會在大廳和卡盒頁看到現貨區，買了不能自己退（有問題找店長代為退卡）。', {
                title: '公布群內現貨',
                confirmText: '立即公布',
                cancelText: '先不公布',
            }))
        )
            return
        await post({ action: 'open', openAt: null })
    }
    const schedule = async () => {
        const when = new Date(at)
        if (Number.isNaN(when.getTime()) || when <= new Date()) {
            await notify('預約時間要在現在之後')
            return
        }
        await post({ action: 'open', openAt: when.toISOString() })
    }
    const stop = async () => {
        const scheduled = info?.state === 'SCHEDULED'
        const msg = scheduled
            ? '取消預約公布？之後隨時可以重新預約或立即公布。'
            : '暫停群內現貨接單？群友將暫時無法下新單；已下單還沒結帳的照樣可以結帳，之後隨時可重新開放。'
        if (
            !(await ask(msg, {
                title: scheduled ? '取消預約公布' : '暫停群內現貨接單',
                confirmText: scheduled ? '取消預約' : '暫停接單',
                cancelText: scheduled ? '保留預約' : '先維持開放',
            }))
        )
            return
        await post({ action: 'stop' })
    }

    useEffect(() => {
        if (!info) return
        if (window.location.hash === '#shop') {
            document.getElementById('shop')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
    }, [info])

    if (!info) return null
    const { state, shop, openBlock } = info
    const canOpen = admin && !openBlock && (state === 'DRAFT' || state === 'STOPPED')
    const stateLabel = state === 'DRAFT' ? '未開放' : state === 'OPEN' ? '接單中' : SHOP_STATE_LABELS[state]

    return (
        <section id="shop" className="scroll-mt-32 bg-white rounded-xl shadow-sm border border-violet-200 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-bold text-sm text-slate-800">🛍️ 群內現貨（長期販賣）</h2>
                <span className={`text-[11px] font-bold rounded-full px-2 py-0.5 ${CHIP[state]}`}>{stateLabel}</span>
                <span className="text-xs text-gray-500">
                    {state === 'SCHEDULED' && shop?.openAt && `${fmt(shop.openAt)} 開放`}
                    {state === 'OPEN' && shop?.openAt && `${fmt(shop.openAt)} 起`}
                    {state === 'STOPPED' && shop?.stoppedAt && `${fmt(shop.stoppedAt)} 暫停`}
                </span>
                {admin && (state === 'OPEN' || state === 'SCHEDULED') && (
                    <button
                        type="button"
                        onClick={() => void stop()}
                        disabled={busy}
                        className="ml-auto border border-slate-300 bg-white hover:bg-slate-50 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-700"
                    >
                        {state === 'SCHEDULED' ? '取消預約' : '暫停接單'}
                    </button>
                )}
            </div>
            <p className="text-xs text-gray-600 leading-relaxed">
                不設期限、隨時可暫停或重開，與露天共用同一份庫存；群友會在大廳「現貨」看到這盒。
                現貨價在下方庫存區「設定現貨價」：沒填時沿用預購群友價，沒預購價的品項填了現貨價才會賣。
            </p>
            {availableQty === 0 && (state === 'DRAFT' || state === 'STOPPED') && !openBlock && (
                <p className="text-xs bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3 py-2">
                    💡 目前可賣庫存 <strong>0 {unit}</strong>：可以先開放，或在下方補貨並填好現貨價再公布，群友才看得到可買的品項。
                </p>
            )}
            {state !== 'DRAFT' && (
                <Link href={`/admin/shop-orders/${encodeURIComponent(code)}`} className="block text-sm font-bold text-violet-700 underline underline-offset-2">
                    📋 群內現貨訂單（代加、交卡、收款、代為退卡）→
                </Link>
            )}
            {openBlock && state !== 'OPEN' && <p className="text-xs bg-amber-50 text-amber-900 rounded-lg px-3 py-2">{openBlock}</p>}
            {canOpen &&
                (scheduling ? (
                    <div className="flex flex-wrap items-center gap-2">
                        <input
                            type="datetime-local"
                            value={at}
                            onChange={(e) => setAt(e.target.value)}
                            aria-label="預約開放時間"
                            className="border rounded-lg px-2 py-1.5 text-base sm:text-sm"
                        />
                        <button type="button" onClick={() => void schedule()} disabled={busy} className="rounded-lg px-3 py-2 text-sm font-bold bg-slate-800 hover:bg-slate-900 text-white">
                            預約開放
                        </button>
                        <button type="button" onClick={() => setScheduling(false)} className="border border-slate-300 bg-white hover:bg-slate-50 rounded-lg px-3 py-2 text-sm text-slate-700">
                            取消
                        </button>
                    </div>
                ) : (
                    <div className="flex gap-2">
                        <button type="button" onClick={() => void openNow()} disabled={busy} className="rounded-lg px-3.5 py-2 text-sm font-bold bg-violet-600 hover:bg-violet-700 text-white">
                            {state === 'STOPPED' ? '🛍️ 重新開放給群友' : '🛍️ 立即開放給群友'}
                        </button>
                        <button type="button" onClick={() => setScheduling(true)} disabled={busy} className="border border-slate-300 bg-white hover:bg-slate-50 rounded-lg px-3 py-2 text-sm font-bold text-slate-700">
                            預約開放…
                        </button>
                    </div>
                ))}
        </section>
    )
}
