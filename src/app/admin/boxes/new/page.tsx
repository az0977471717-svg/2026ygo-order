'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import AdminHeader from '@/app/admin/_components/admin-header'
import AdminOnly from '@/app/admin/_components/admin-only'
import { notify } from '@/app/_components/dialog'
import type { WikiPack } from '@/lib/box/wiki-search'
import { parseOfficialUrl } from '@/lib/box/official-url'
import OfficialUrlField from '@/app/admin/_components/official-url-field'

// 新增卡盒：建立後是「準備中」（玩家看不到），直接進入卡盒設定頁匯入卡片，準備好再按「公開給玩家」
// 可以先從 wiki 找卡盒（選填）：打卡號開頭（例 RV02）或卡盒名稱搜尋 → 點選卡盒
// - 自動帶入卡盒代號（wiki 寫的略號）、發售日、卡盒名稱（wiki 頁名）、官方商品頁（確認存在才帶入），都可以再改
//   官方商品頁：空白或還是上一次帶入的網址時換成新的；找不到時清掉上一次帶入的
//   名稱：空白或還是上一次帶入的 wiki 頁名時換成新的；自己打過的名稱保留，提示並可按「改用 wiki 名稱」
// - 建立後進卡盒設定頁時帶著 wiki 網址（?wiki=），匯入卡表自動讀取並顯示預覽，檢查後按匯入

const CODE_RE = /^[A-Za-z0-9_-]{1,32}$/

// 只有管理員能新增卡盒：助手打開時顯示說明
export default function NewBoxPage() {
    return (
        <AdminOnly title="＋ 新增卡盒">
            <NewBoxForm />
        </AdminOnly>
    )
}

function NewBoxForm() {
    const router = useRouter()
    const [code, setCode] = useState('')
    const [name, setName] = useState('')
    const [releaseDate, setReleaseDate] = useState('')
    const [openAt, setOpenAt] = useState('')
    const [closeAt, setCloseAt] = useState('')
    const [officialUrl, setOfficialUrl] = useState('')
    const [saving, setSaving] = useState(false)
    // 從 wiki 找卡盒
    const [query, setQuery] = useState('')
    const [packs, setPacks] = useState<WikiPack[] | null>(null)
    const [searching, setSearching] = useState(false)
    const [picked, setPicked] = useState<WikiPack | null>(null)
    const [reading, setReading] = useState(false)
    const [filled, setFilled] = useState<string | null>(null)
    // 上一次自動帶入的名稱：名稱還是它（沒自己改過）時，換卡盒就跟著換
    const [autoName, setAutoName] = useState('')
    const [autoOfficial, setAutoOfficial] = useState('')

    const searchWiki = async () => {
        if (!query.trim()) return
        setSearching(true)
        try {
            const res = await fetch('/api/admin/import/wiki-search', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query }),
            })
            const data = await res.json()
            if (!data.success) {
                await notify(data.error, { title: '搜尋失敗' })
                return
            }
            const found: WikiPack[] = data.packs
            setPacks(found)
            if (found.length === 1) await pickPack(found[0])
        } catch (e) {
            console.error(e)
            await notify('搜尋請求失敗，請確認網路狀態', { title: '搜尋失敗' })
        } finally {
            setSearching(false)
        }
    }

    // 選了卡盒：讀 wiki 頁面的略號與發售日帶入表單；讀不到的欄位維持原本的值
    const pickPack = async (pack: WikiPack) => {
        setPicked(pack)
        setFilled(null)
        if (!name.trim() || name === autoName) {
            setName(pack.title)
            setAutoName(pack.title)
        }
        setReading(true)
        try {
            const res = await fetch('/api/admin/import/wiki-pack', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url: pack.url }),
            })
            const data = await res.json()
            if (!data.success) {
                setFilled(`讀不到卡盒資料（${data.error}），代號和發售日請自己填`)
                return
            }
            const got: string[] = []
            if (data.code && CODE_RE.test(data.code)) {
                setCode(data.code)
                got.push(`代號 ${data.code}`)
            }
            if (data.releaseDate) {
                setReleaseDate(data.releaseDate)
                got.push(`發售日 ${data.releaseDate}`)
            }
            if (!officialUrl.trim() || officialUrl === autoOfficial) {
                setOfficialUrl(data.officialUrl ?? '')
                setAutoOfficial(data.officialUrl ?? '')
            }
            if (data.officialUrl) got.push('官方商品頁')
            setFilled(got.length > 0 ? `已帶入${got.join('、')}，請確認` : 'wiki 頁面沒寫略號和發售日，請自己填')
        } catch (e) {
            console.error(e)
            setFilled('讀取請求失敗，代號和發售日請自己填')
        } finally {
            setReading(false)
        }
    }

    const clearPick = () => {
        setPicked(null)
        setFilled(null)
    }

    const error = !code
        ? ''
        : !CODE_RE.test(code)
          ? '卡盒代號限英數字、- 與 _，最多 32 字'
          : openAt && closeAt && new Date(openAt) >= new Date(closeAt)
            ? '截止時間必須晚於開放時間'
            : ''
    const official = parseOfficialUrl(officialUrl)
    const ready = code && name.trim() && releaseDate && openAt && closeAt && !error && official.ok

    const handleCreate = async () => {
        if (!ready) return
        setSaving(true)
        try {
            // datetime-local 是瀏覽器本地時間，轉成含時區的 ISO 字串再送出
            const res = await fetch('/api/admin/boxes', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    code: code.trim(),
                    name: name.trim(),
                    releaseDate: new Date(`${releaseDate}T00:00`).toISOString(),
                    openAt: new Date(openAt).toISOString(),
                    closeAt: new Date(closeAt).toISOString(),
                    officialUrl: official.ok ? (official.url ?? '') : '',
                }),
            })
            const data = await res.json()
            if (!data.success) {
                await notify(data.error, { title: '新增失敗' })
                return
            }
            // 有選 wiki 卡盒：帶著網址進設定頁，匯入卡表自動讀取預覽
            const wiki = picked ? `?wiki=${encodeURIComponent(picked.url)}` : ''
            router.push(`/admin/settings/${encodeURIComponent(data.box.code)}${wiki}`)
        } catch (e) {
            console.error(e)
            await notify('新增請求失敗，請確認伺服器狀態', { title: '新增失敗' })
        } finally {
            setSaving(false)
        }
    }

    const field = 'w-full text-sm border rounded-lg px-2 py-1.5 bg-gray-50'

    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <AdminHeader title="＋ 新增卡盒" subtitle="建立後到卡盒設定匯入或新增卡片" backHref="/admin" />

            <div className="max-w-2xl mx-auto p-4 space-y-3">
                <section className="bg-white p-5 rounded-xl shadow-sm border border-slate-200 space-y-2">
                    <h2 className="font-bold text-sm text-slate-700">📖 從 wiki 找卡盒（選填）</h2>
                    <p className="text-[11px] text-gray-500">
                        打卡號開頭（例：RV02、IMPH）或卡盒英文 / 日文名稱搜尋遊戯王カードWiki，點選後自動帶入代號、發售日、名稱，建立後直接讀取卡表預覽。
                    </p>
                    <div className="flex gap-2">
                        <input
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.nativeEvent.isComposing) searchWiki()
                            }}
                            placeholder="例：RV02"
                            className={field}
                        />
                        <button
                            onClick={searchWiki}
                            disabled={!query.trim() || searching}
                            className="shrink-0 bg-slate-700 text-white px-3 rounded-lg text-xs font-bold disabled:opacity-40"
                        >
                            {searching ? '搜尋中...' : '搜尋'}
                        </button>
                    </div>
                    {packs && packs.length === 0 && (
                        <p className="text-xs text-amber-700">找不到卡盒頁面，可以換卡盒英文 / 日文名稱再搜，或直接填下面的資料、建立後再匯入卡表。</p>
                    )}
                    {packs && packs.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                            {packs.map((p) => (
                                <button
                                    key={p.url}
                                    onClick={() => pickPack(p)}
                                    disabled={reading}
                                    className={`text-xs px-2 py-1 rounded-lg border text-left ${
                                        picked?.url === p.url ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-gray-50 border-gray-200 hover:bg-gray-100'
                                    }`}
                                >
                                    {p.title}
                                </button>
                            ))}
                        </div>
                    )}
                    {picked && (
                        <div className="text-xs bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 space-y-0.5">
                            <p className="text-emerald-800">
                                已選：
                                <a href={picked.url} target="_blank" rel="noopener noreferrer" className="underline">
                                    {picked.title}
                                </a>
                                <button onClick={clearPick} className="ml-2 text-gray-500 underline">
                                    取消
                                </button>
                            </p>
                            <p className="text-gray-600">{reading ? '讀取卡盒資料中...' : filled}</p>
                            {name.trim() && name !== picked.title && (
                                <p className="text-gray-600">
                                    名稱保留你填的「{name}」
                                    <button
                                        onClick={() => {
                                            setName(picked.title)
                                            setAutoName(picked.title)
                                        }}
                                        className="ml-2 text-emerald-700 underline"
                                    >
                                        改用 wiki 名稱
                                    </button>
                                </p>
                            )}
                        </div>
                    )}
                </section>

                <section className="bg-white p-5 rounded-xl shadow-sm border border-slate-200 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-gray-600">
                        <label className="space-y-1">
                            <span>卡盒代號 *（例：IMPH、1307）</span>
                            <input value={code} onChange={(e) => setCode(e.target.value.trim())} className={field} />
                            <span className="block text-[11px] text-gray-500">
                                建議用卡號「-」前面那段（卡號 IMPH-JP001 → IMPH），匯入卡表時直接用代號就找得到 wiki 頁面。建立後不能修改。
                            </span>
                        </label>
                        <label className="space-y-1">
                            <span>卡盒名稱 *</span>
                            <input value={name} onChange={(e) => setName(e.target.value)} className={field} />
                        </label>
                        <label className="space-y-1">
                            <span>發售日 *（大廳依發售日排序）</span>
                            <input type="date" value={releaseDate} onChange={(e) => setReleaseDate(e.target.value)} className={field} />
                        </label>
                        <div />
                        <label className="space-y-1">
                            <span>預購開放時間 *</span>
                            <input type="datetime-local" value={openAt} onChange={(e) => setOpenAt(e.target.value)} className={field} />
                        </label>
                        <label className="space-y-1">
                            <span>預購截止時間 *</span>
                            <input type="datetime-local" value={closeAt} onChange={(e) => setCloseAt(e.target.value)} className={field} />
                        </label>
                        <OfficialUrlField value={officialUrl} onChange={setOfficialUrl} className={field} />
                    </div>
                    {error && <p className="text-xs text-amber-700">{error}</p>}
                    <p className="text-[10px] text-gray-400">
                        建立後是「準備中」，玩家看不到；匯入卡表後到卡盒設定按「公開給玩家」才會出現在大廳，開放時間到了才能下單。
                    </p>
                    <button
                        onClick={handleCreate}
                        disabled={!ready || saving || reading}
                        className="w-full bg-slate-800 text-white py-2 rounded-lg font-bold text-sm disabled:opacity-40"
                    >
                        {saving ? '建立中...' : picked ? '建立卡盒並讀取卡表' : '建立卡盒並前往設定'}
                    </button>
                </section>
            </div>
        </main>
    )
}
