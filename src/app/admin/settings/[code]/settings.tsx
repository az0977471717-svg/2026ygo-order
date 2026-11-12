'use client'

import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { getBoxStatusBadge } from '@/lib/box/box-status'
import AdminHeader, { adminHome } from '@/app/admin/_components/admin-header'
import CardManager from './card-manager'
import CardImporter from './card-importer'
import LeftoverSaleToggle from '@/app/admin/_components/leftover-sale-toggle'

// 區塊錨點（後台首頁流程進度會連過來）：#publish、#import、#leftover、#archive
// 卡盒設定：公開給玩家、卡盒資料（名稱 / 發售日 / 預購時間）、匯入卡表、卡片管理、封存 / 重新開團、刪除卡盒
// 新增的卡盒是「準備中」，玩家看不到，準備好後按「公開給玩家」

// Date → <input type="datetime-local"> 需要的本地時間字串（YYYY-MM-DDTHH:mm）
function toLocalInput(value: string | Date) {
    const d = new Date(value)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function loadBox(code: string): Promise<{ box: any; error: string }> {
    try {
        const res = await fetch(`/api/admin/boxes/${encodeURIComponent(code)}`)
        const data = await res.json()
        return data.success ? { box: data.box, error: '' } : { box: null, error: data.error }
    } catch (e) {
        console.error(e)
        return { box: null, error: '載入失敗，請稍後再試' }
    }
}

export default function Settings() {
    const { code } = useParams<{ code: string }>()
    const router = useRouter()
    const [box, setBox] = useState<any>(null)
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(true)
    const [nameInput, setNameInput] = useState('')
    const [releaseInput, setReleaseInput] = useState('')
    const [openAtInput, setOpenAtInput] = useState('')
    const [closeAtInput, setCloseAtInput] = useState('')
    // 「設為現在」：不用手動對分鐘；儲存時送 closeNow，截止時間由伺服器用收到時自己的時間
    const [closeNow, setCloseNow] = useState(false)
    const [busy, setBusy] = useState(false)
    // 匯入後讓卡片管理重新載入
    const [cardsVersion, setCardsVersion] = useState(0)
    const [deleteConfirm, setDeleteConfirm] = useState('')

    const apply = (result: Awaited<ReturnType<typeof loadBox>>) => {
        const b = result.box
        setBox(b)
        setError(result.error)
        setNameInput(b?.name ?? '')
        setReleaseInput(b ? toLocalInput(b.releaseDate).slice(0, 10) : '')
        setOpenAtInput(b ? toLocalInput(b.openAt) : '')
        setCloseAtInput(b ? toLocalInput(b.closeAt) : '')
        setCloseNow(false)
        setLoading(false)
    }
    const reload = async () => apply(await loadBox(code))

    useEffect(() => {
        let ignore = false
        loadBox(code).then((r) => {
            if (!ignore) apply(r)
        })
        return () => {
            ignore = true
        }
    }, [code])

    // 從後台首頁的流程進度點進來（網址帶 #import、#publish、#archive…）：資料載入後才有該區塊，載入完再捲過去
    useEffect(() => {
        if (loading) return
        const id = decodeURIComponent(window.location.hash.slice(1))
        if (id) document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, [loading])

    // 執行一個後台操作；成功時顯示訊息（有的話）並重新載入
    const run = async (request: () => Promise<Response>, failLabel: string) => {
        setBusy(true)
        try {
            const res = await request()
            const data = await res.json()
            if (!data.success) {
                alert(`${failLabel}: ${data.error}`)
                return null
            }
            if (data.message) alert(data.message)
            return data
        } catch (e) {
            console.error(e)
            alert(`${failLabel}，請確認伺服器狀態`)
            return null
        } finally {
            setBusy(false)
        }
    }

    const handleSaveInfo = async () => {
        if (!nameInput.trim() || !releaseInput || !openAtInput || (!closeAtInput && !closeNow)) {
            alert('請填寫名稱、發售日、開放與截止時間！')
            return
        }
        // datetime-local 是瀏覽器本地時間，轉成含時區的 ISO 字串再送出
        const openAt = new Date(openAtInput)
        const closeAt = closeNow ? new Date() : new Date(closeAtInput)
        if (openAt >= closeAt) {
            alert(closeNow ? '還沒到開放時間，不能設為現在截止！' : '截止時間必須晚於開放時間！')
            return
        }
        if (closeNow && !confirm(`確定現在就截止預購？\n儲存後立即截單，之後送出的是加購（號碼牌排在預購之後）。`)) return
        // 時間只送有改的（輸入框只到分鐘，原樣送回會被當成修改，有人下單後會被擋下）
        const openChanged = openAtInput !== toLocalInput(box.openAt)
        const closeChanged = closeNow || closeAtInput !== toLocalInput(box.closeAt)
        const ok = await run(
            () =>
                fetch(`/api/admin/boxes/${encodeURIComponent(code)}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        name: nameInput.trim(),
                        releaseDate: new Date(`${releaseInput}T00:00`).toISOString(),
                        ...(openChanged ? { openAt: openAt.toISOString() } : {}),
                        // 設為現在：送 closeNow，由伺服器用收到時自己的時間（不受這台電腦的時鐘快慢影響）
                        ...(closeNow ? { closeNow: true } : closeChanged ? { closeAt: closeAt.toISOString() } : {}),
                    }),
                }),
            '更新失敗'
        )
        if (ok) {
            alert('卡盒資料已更新！')
            await reload()
        }
    }

    const handlePublish = async (publish: boolean) => {
        const opens = new Date(box.openAt).toLocaleString()
        // 準備中時曾直接導出露天：公開後群友預購、配卡都用目前的開出張數，露天賣掉的卡要先扣掉
        const exported = publish ? box.rutenExport : null
        if (
            exported &&
            !confirm(
                `⚠️ 這盒在 ${new Date(exported.at).toLocaleString()} 曾直接導出露天上架（${exported.rows} 項、${exported.qty} 張）。\n\n` +
                    `公開後群友就能預購，開盒配卡會用目前的「開出張數」分配，露天已經賣掉的卡可能被配給群友。\n\n` +
                    `請先到「開盒配卡」確認開出張數，把露天賣掉的張數扣掉。\n\n已經確認過張數了嗎？`
            )
        ) {
            return
        }
        const msg = publish
            ? new Date() < new Date(box.openAt)
                ? `確定公開 ${code} 給玩家？\n還沒到開放時間：玩家在 ${opens} 開放後才會在大廳看到此卡盒並下單，開放前看不到。`
                : `確定公開 ${code} 給玩家？\n玩家會在大廳看到此卡盒，現在就可以下單。`
            : `確定取消公開 ${code}？\n玩家會看不到此卡盒（目前還沒有人下單）。`
        if (!confirm(msg)) return
        const ok = await run(
            () =>
                fetch(`/api/admin/boxes/${encodeURIComponent(code)}/publish`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ publish, confirmRutenExported: !!exported }),
                }),
            publish ? '公開失敗' : '取消公開失敗'
        )
        if (ok) await reload()
    }

    const handleArchive = async (archive: boolean) => {
        const msg = archive
            ? `確定封存 ${code}？\n封存後玩家只能結帳，不能再下單、取消或退卡，大廳也不再顯示此卡盒。之後可以重新開團。`
            : `確定重新開團 ${code}？\n會恢復成封存前的狀態，玩家可以依開放 / 截止時間再次下單。`
        if (!confirm(msg)) return
        const ok = await run(
            () =>
                fetch(`/api/admin/boxes/${encodeURIComponent(code)}/archive`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ archive }),
                }),
            archive ? '封存失敗' : '重新開團失敗'
        )
        if (ok) await reload()
    }

    const handleDelete = async () => {
        const ok = await run(
            () =>
                fetch(`/api/admin/boxes/${encodeURIComponent(code)}`, {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ confirmCode: deleteConfirm }),
                }),
            '刪除失敗'
        )
        if (ok) router.push('/admin')
    }

    if (loading) return <div className="p-8 text-center text-gray-500">載入卡盒設定中...</div>

    if (error || !box) {
        return (
            <main className="min-h-screen bg-gray-100 text-gray-800">
                <AdminHeader title="🗂️ 卡盒設定" backHref={adminHome(code)} />
                <p className="p-8 text-center text-gray-500">{error || '找不到此卡盒'}</p>
            </main>
        )
    }

    const badge = getBoxStatusBadge(box, undefined, { forAdmin: true })
    const isArchived = box.status === 'ARCHIVED'
    const isDraft = box.status === 'DRAFT'
    const field = 'w-full text-sm border rounded-lg px-2 py-1.5 bg-gray-50'
    const closePassed = new Date() > new Date(box.closeAt)
    // 有人下單後：開放時間不能改；截單後（或已公布配卡）截止時間也不能改
    const hasOrders = box.orderCount > 0
    const openLocked = hasOrders
    const closeLocked = hasOrders && (closePassed || !!box.allocatedAt)

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <AdminHeader title="🗂️ 卡盒設定" subtitle={`${box.code} ${box.name}`} backHref={adminHome(code)} />

            <div className="max-w-2xl mx-auto p-4 space-y-4">
                {isArchived && (
                    <div className="bg-gray-200 border border-gray-300 text-gray-700 text-sm p-3 rounded-lg">
                        此卡盒已封存（已結團）：玩家只能結帳，大廳不顯示。可在下方「重新開團」。
                    </div>
                )}

                {/* 公開給玩家 */}
                {isDraft ? (
                    <section id="publish" className="scroll-mt-32 bg-sky-50 p-5 rounded-xl shadow-sm space-y-3 border border-sky-300">
                        <h2 className="font-bold text-sm text-sky-800">🚀 準備中：玩家還看不到此卡盒</h2>
                        <ul className="text-xs text-sky-900 space-y-0.5">
                            <li>{box.cardCount > 0 ? '✅' : '⬜'} 卡片：{box.cardCount} 張{box.cardCount === 0 && '（請先匯入或新增卡片）'}</li>
                            <li>
                                🕒 開放時間：{new Date(box.openAt).toLocaleString()}
                                {new Date() >= new Date(box.openAt) ? '（公開後馬上可以下單）' : '（公開後，到開放時間玩家才會在大廳看到）'}
                            </li>
                            <li>🕒 截止時間：{new Date(box.closeAt).toLocaleString()}</li>
                        </ul>
                        <button
                            onClick={() => handlePublish(true)}
                            disabled={busy || box.cardCount === 0}
                            className="w-full bg-sky-600 text-white py-2 rounded-lg font-bold text-sm disabled:opacity-40"
                        >
                            🚀 公開給玩家
                        </button>
                    </section>
                ) : (
                    box.status === 'OPEN' &&
                    box.orderCount === 0 && (
                        <div className="flex items-center justify-between gap-2 text-xs text-gray-500 px-1">
                            <span>已公開，還沒有人下單。</span>
                            <button onClick={() => handlePublish(false)} disabled={busy} className="underline">
                                取消公開（回到準備中）
                            </button>
                        </div>
                    )
                )}

                {/* 卡盒資料 */}
                <section className="bg-white p-5 rounded-xl shadow-sm space-y-3 border border-slate-200">
                    <div className="flex items-center justify-between">
                        <h2 className="font-bold text-sm text-slate-700">📝 卡盒資料</h2>
                        <span className={`${badge.className} text-xs font-semibold px-2.5 py-0.5 rounded`}>{badge.label}</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-gray-600">
                        <label className="space-y-1">
                            <span>卡盒名稱</span>
                            <input value={nameInput} onChange={(e) => setNameInput(e.target.value)} className={field} />
                        </label>
                        <label className="space-y-1">
                            <span>發售日</span>
                            <input type="date" value={releaseInput} onChange={(e) => setReleaseInput(e.target.value)} className={field} />
                        </label>
                        <label className="space-y-1">
                            <span>預購開放時間{openLocked && '（已有人下單，不能修改）'}</span>
                            <input
                                type="datetime-local"
                                value={openAtInput}
                                onChange={(e) => setOpenAtInput(e.target.value)}
                                disabled={openLocked}
                                className={`${field} disabled:opacity-50`}
                            />
                        </label>
                        <label className="space-y-1">
                            <span>預購截止時間{closeLocked && '（已截單，不能修改）'}</span>
                            <div className="flex gap-2">
                                {closeNow ? (
                                    <span className="flex-1 min-w-0 text-sm border rounded-lg px-2 py-1.5 bg-amber-50 border-amber-300 text-amber-800 font-bold">
                                        儲存時設為現在
                                    </span>
                                ) : (
                                    <input
                                        type="datetime-local"
                                        value={closeAtInput}
                                        onChange={(e) => setCloseAtInput(e.target.value)}
                                        disabled={closeLocked}
                                        className={`${field} flex-1 min-w-0 disabled:opacity-50`}
                                    />
                                )}
                                {!closeLocked && (
                                    <button
                                        type="button"
                                        onClick={() => setCloseNow((v) => !v)}
                                        aria-pressed={closeNow}
                                        className="shrink-0 text-xs border border-slate-300 rounded-lg px-2 font-bold text-slate-700 bg-white"
                                    >
                                        {closeNow ? '取消' : '設為現在'}
                                    </button>
                                )}
                            </div>
                        </label>
                    </div>
                    <p className="text-[10px] text-gray-400">
                        截止後到公布配卡前為加購期間；卡盒代號建立後不能修改。
                        {hasOrders && !closeLocked && '有人下單後，截止時間只能延後或設為現在（立即截單），不能改到過去。'}
                        {closeLocked && '截單後要重新開放，請用下方封存後「重新開團」。'}
                    </p>
                    <button
                        onClick={handleSaveInfo}
                        disabled={busy}
                        className="w-full bg-slate-800 text-white py-2 rounded-lg font-bold text-xs hover:bg-slate-900 shadow-sm disabled:opacity-50"
                    >
                        💾 儲存卡盒資料
                    </button>
                </section>

                {/* 匯入卡表（wiki 網址 / 貼上文字 / JSON，預覽後匯入） */}
                <div id="import" className="scroll-mt-32">
                    <CardImporter
                        code={code}
                        onImported={() => {
                            setCardsVersion((v) => v + 1)
                            reload()
                        }}
                    />
                </div>

                {/* 卡片管理（展開才載入） */}
                <CardManager key={cardsVersion} code={code} onChanged={reload} />

                {/* 公布配卡後：群內剩卡加購開關（剩卡轉露天時關閉） */}
                {box.status === 'ALLOCATING' && box.allocatedAt && (
                    <section id="leftover" className="scroll-mt-32 bg-white p-5 rounded-xl shadow-sm space-y-2 border border-slate-200">
                        <h2 className="font-bold text-sm text-slate-700">🛍️ 群內剩卡加購</h2>
                        <p className="text-xs text-gray-500">
                            剩卡要轉上露天時可以先關閉，避免群內和露天重複賣出同一張卡；之後可以重新開放。管理員代加不受影響。
                        </p>
                        <LeftoverSaleToggle code={code} closedAt={box.leftoverClosedAt} onChange={reload} />
                    </section>
                )}

                {/* 封存 / 重新開團 */}
                <section id="archive" className="scroll-mt-32 bg-white p-5 rounded-xl shadow-sm space-y-3 border border-slate-200">
                    <h2 className="font-bold text-sm text-slate-700">📁 {isArchived ? '重新開團' : '封存（結團）'}</h2>
                    {isArchived ? (
                        <>
                            <p className="text-xs text-gray-500">
                                恢復成封存前的狀態（{box.statusBeforeArchive === 'ALLOCATING' ? '剩卡加購' : '依開放 / 截止時間的預購或加購'}）。
                                {box.statusBeforeArchive !== 'ALLOCATING' && closePassed && (
                                    <span className="text-amber-700"> 截止時間已過，重新開團後是加購期間；要重新預購請先改截止時間。</span>
                                )}
                            </p>
                            <button
                                onClick={() => handleArchive(false)}
                                disabled={busy}
                                className="w-full bg-emerald-600 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-50"
                            >
                                🔄 重新開團
                            </button>
                        </>
                    ) : (
                        <>
                            <p className="text-xs text-gray-500">
                                封存後玩家只能結帳，不能再下單、取消或退卡，大廳也不再顯示；資料全部保留，之後可以重新開團。
                            </p>
                            {box.pendingReturns > 0 && (
                                <p className="text-xs text-amber-700">還有 {box.pendingReturns} 筆退卡申請待審核，審核完才能封存。</p>
                            )}
                            <button
                                onClick={() => handleArchive(true)}
                                disabled={busy || box.pendingReturns > 0}
                                className="w-full bg-gray-700 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-40"
                            >
                                📁 封存此卡盒
                            </button>
                        </>
                    )}
                </section>

                {/* 刪除卡盒 */}
                <section className="bg-white p-5 rounded-xl shadow-sm space-y-3 border border-red-200">
                    <h2 className="font-bold text-sm text-red-700">🗑️ 刪除卡盒</h2>
                    {box.orderCount > 0 ? (
                        <p className="text-xs text-gray-500">
                            已有 {box.orderCount} 位玩家下過單，不能刪除（保留號碼牌與帳務紀錄）。不再使用請改用上方的封存。
                        </p>
                    ) : (
                        <>
                            <p className="text-xs text-gray-500">
                                給建錯的卡盒使用：連同 {box.cardCount} 張卡一起永久刪除，無法復原。請輸入卡盒代號 <strong>{box.code}</strong> 確認。
                            </p>
                            <div className="flex gap-2">
                                <input
                                    value={deleteConfirm}
                                    onChange={(e) => setDeleteConfirm(e.target.value)}
                                    placeholder={box.code}
                                    aria-label="輸入卡盒代號確認刪除"
                                    className="flex-1 min-w-0 text-sm border border-red-200 rounded-lg px-2 py-1.5"
                                />
                                <button
                                    onClick={handleDelete}
                                    disabled={busy || deleteConfirm !== box.code}
                                    className="shrink-0 bg-red-600 text-white px-4 rounded-lg font-bold text-xs disabled:opacity-40"
                                >
                                    永久刪除
                                </button>
                            </div>
                        </>
                    )}
                </section>
            </div>
        </main>
    )
}
