'use client'

import { BoxTask, busyHeaders, isBusyInfo } from '@/app/admin/_components/box-task'
import { busyWho } from '@/lib/box/box-busy-rules'
import { useEffect, useRef, useState } from 'react'
import type { PreviewRow } from '@/lib/box/card-import'
import { useLeaveGuard } from '@/app/admin/_components/use-leave-guard'
import { copyText } from '@/lib/core/clipboard'
import { ask, notify } from '@/app/_components/dialog'
import { cardPrefixMismatch } from '@/lib/box/box-identity'
import type { WikiPack } from '@/lib/box/wiki-search'

// 卡盒設定頁的「匯入卡表」（外框與標題由卡盒設定頁提供，這裡只有內容）
// 1. 三種來源，各自有步驟說明與範例：
//    - wiki 網址：先用搜尋找卡盒頁面（卡號開頭例 IMPH，或卡盒英文 / 日文名稱），從結果點選，不用自己去 wiki 複製網址；
//      搜尋框預先帶入卡盒代號（有英文字母時，通常就是卡號開頭）或卡盒名稱；只有一筆時自動選好；
//      找不到時可以直接貼網址（手機的 LINE 內建瀏覽器常常複製不了網址，所以搜尋是主要的路）
//    - 複製 wiki 文字：網址讀取失敗時，按按鈕在新分頁打開 wiki，複製「収録カードリスト」貼上
//    - AI 整理 JSON：先找到卡表網頁（貼網址）或改用截圖 → 複製提示語（網址直接寫在提示語裡）
//      → 貼給 Gemini / ChatGPT → 把回覆的 JSON 貼回來；沒給來源前不能複製提示語，避免忘了附
//    （貼上的內容由伺服器自動判斷是 wiki 文字或 JSON，選錯分頁也能解析）
// 2. 伺服器解析卡號、日文卡名、稀有度，並向百鴿查中文卡名（轉繁體）
// 3. 預覽：可修改中文名；不認得的稀有度以黃色提醒、沒有中文名以灰字提醒；
//    看起來是卡片但沒認出來的行另外列出（避免漏卡沒發現）
//    卡盒裡已有中文名的卡，預設保留原本的中文名（讀取前可勾選「改用這次讀到的」）；
//    和這次讀到的不同時列出來，可以全部或逐張切換
// 4. 確認後按「匯入」：確認視窗開頭寫出要匯入到哪一盒（代號・名稱），卡號開頭跟卡盒代號都不同時用紅色警告（可能開錯卡盒）；
//    再列出會被覆蓋 / 清除的中文名；同卡號只更新卡名、中文名、卡圖，不新增稀有度（預覽顯示現有的稀有度）；不會刪除既有的卡或稀有度
//    預覽裡的中文名就是匯入後的值（清空 = 清除中文名）
// 5. 從新增卡盒頁選了 wiki 卡盒進來（autoWikiUrl）：網址自動填好並讀取一次預覽，讀完通知卡盒設定頁（onAutoRead）不再重讀

type Mode = 'url' | 'wiki' | 'json'

const WIKI_EXAMPLE = 'https://yugioh-wiki.net/?IMMORTAL%20PHOENIX'
const CHANGE_LIST_MAX = 8
const SKIPPED_SHOW_MAX = 50

const WIKI_TEXT_EXAMPLE = [
    'IMPH-JP001 《太陽神の詩詠者－ヘルポエマー》 Rare',
    'IMPH-JP002 《太陽神の処刑人－マキュラ》 Super,Secret,Prismatic Secret',
    'IMPH-JP003 《太陽神の殺戮機－ギル・ガース》',
].join('\n')

const JSON_EXAMPLE = `[
  { "cardNumber": "IMPH-JP001", "name": "太陽神の詩詠者－ヘルポエマー", "nameZh": "", "rarities": ["R"] },
  { "cardNumber": "IMPH-JP002", "name": "太陽神の処刑人－マキュラ", "nameZh": "", "rarities": ["SR", "SER", "PSER"] }
]`

const WIKI_HOME = 'https://yugioh-wiki.net/'
const isHttpUrl = (s: string) => /^https?:\/\/\S+$/i.test(s.trim())

// 給 AI 的提示語：指定好欄位與稀有度縮寫，回覆可以直接貼回來；卡表來源（網址或截圖）直接寫進提示語，不會忘了附
const buildPrompt = (source: { url: string } | 'screenshot') => `請把下面這個遊戲王卡盒的收錄卡片清單整理成 JSON 陣列，只輸出 JSON，不要任何說明文字。
每張卡一個物件，欄位：
- cardNumber：卡號，例如 IMPH-JP001
- name：日文卡名
- nameZh：繁體中文卡名，不確定就填空字串 ""
- rarities：稀有度陣列，用這些縮寫：N、NR、R、SR、UR、UTR、SER、PSER、QCSER、HR、CR、GR、ESR、UPR、OF（Overframe），例如 ["SR","SER"]

規則：
- 同一張卡有多種稀有度時，放在同一個物件的 rarities 裡，不要拆成多筆
- 沒有標稀有度的卡是 ["N"]
- Token 不要列進去
- 卡片一張都不要漏，最後確認總數和來源一致

輸出格式範例：
${JSON_EXAMPLE}

卡表來源：${source === 'screenshot' ? '我附上的截圖（有多張的話，每一張的卡都要整理）' : source.url.trim()}`

// 在新分頁打開外部網頁（wiki）：文字本身就是連結
function OpenLink({ href, children }: { href: string; children: React.ReactNode }) {
    return (
        <a href={href} target="_blank" rel="noopener noreferrer" className="text-indigo-700 font-bold underline underline-offset-2">
            {children} ↗
        </a>
    )
}

// 卡盒裡已有中文名、且和這次讀到的不同
const isZhConflict = (r: PreviewRow) => !!r.existing?.zh && !!r.incomingZh && r.existing.zh !== r.incomingZh
// 匯入後中文名會變動（覆蓋或清除）的已有卡
const isZhChanged = (r: PreviewRow) => !!r.existing?.zh && r.existing.zh !== r.nameZh

export default function CardImporter({
    code,
    boxName,
    autoWikiUrl = null,
    onAutoRead,
    onImported,
    onBusyChange,
}: {
    code: string
    boxName: string
    autoWikiUrl?: string | null
    onAutoRead?: () => void
    onImported: () => void
    onBusyChange?: (busy: boolean) => void // 讀取 / 匯入中：這頁其他操作先鎖住（settings）
}) {
    const [mode, setMode] = useState<Mode>('url')
    const [url, setUrl] = useState('')
    const [text, setText] = useState('')
    const [rows, setRows] = useState<PreviewRow[] | null>(null)
    const [skipped, setSkipped] = useState<string[]>([])
    // 讀取前的選擇：已有中文名的卡要不要直接改用這次讀到的（預設保留原本的）
    const [overwriteZh, setOverwriteZh] = useState(false)
    const [zhFailed, setZhFailed] = useState(false)
    const [busy, setBusy] = useState(false)
    useEffect(() => onBusyChange?.(busy), [busy, onBusyChange])
    // 卸載時一定解鎖（匯入成功後這區會收起、元件卸載，finally 的 setBusy(false) 傳不出去）
    const reportRef = useRef(onBusyChange)
    useEffect(() => {
        reportRef.current = onBusyChange
    })
    useEffect(() => () => reportRef.current?.(false), [])
    // 讀取 / 匯入中離開：伺服器那一步照樣會做完，只是看不到結果（use-leave-guard）
    useLeaveGuard(busy, () => ({
        title: '卡表還在讀取 / 匯入',
        message: '離開的話，伺服器這一步還是會做完（匯入照樣會寫進去），但你看不到結果和要留意的清單。\n回來後到「卡片管理」確認卡片有沒有進來。',
        confirmText: '仍然離開',
    }))
    const [copied, setCopied] = useState(false)
    // AI 整理 JSON：卡表來源用截圖（不勾 = 用上面的網址）
    const [useScreenshot, setUseScreenshot] = useState(false)
    const sourceReady = useScreenshot || isHttpUrl(url)
    // 找 wiki 卡盒頁面：代號有英文字母時通常就是卡號開頭（例：IMPH），否則先帶卡盒名稱
    const [query, setQuery] = useState(/[a-z]/i.test(code) ? code : boxName)
    const [packs, setPacks] = useState<WikiPack[] | null>(null)
    const [searching, setSearching] = useState(false)
    const pickedPack = packs?.find((p) => p.url === url.trim())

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
            if (found.length === 1) setUrl(found[0].url)
        } catch (e) {
            console.error(e)
            await notify('搜尋請求失敗，請確認網路狀態', { title: '搜尋失敗' })
        } finally {
            setSearching(false)
        }
    }

    const copyPrompt = async () => {
        const prompt = buildPrompt(useScreenshot ? 'screenshot' : { url })
        if (await copyText(prompt)) {
            setCopied(true)
            setTimeout(() => setCopied(false), 2000)
        } else {
            await notify(`無法自動複製，請手動選取下面的文字複製：\n\n${prompt}`, { title: '複製失敗' })
        }
    }

    // sourceUrl：自動讀取時直接給網址（state 還沒更新）
    const preview = async (sourceUrl?: string) => {
        setBusy(true)
        try {
            const res = await fetch('/api/admin/import/preview', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(sourceUrl ? { boxCode: code, url: sourceUrl } : mode === 'url' ? { boxCode: code, url } : { boxCode: code, text }),
            })
            const data = await res.json()
            if (!data.success) {
                await notify(data.error, { title: '讀取失敗' })
                return
            }
            const previewRows: PreviewRow[] = data.rows
            setRows(overwriteZh ? previewRows.map((r) => (isZhConflict(r) ? { ...r, nameZh: r.incomingZh } : r)) : previewRows)
            setSkipped(data.skipped ?? [])
            setZhFailed(!!data.zhLookupFailed)
        } catch (e) {
            console.error(e)
            await notify('讀取請求失敗，請確認網路狀態', { title: '讀取失敗' })
        } finally {
            setBusy(false)
        }
    }

    // 新增卡盒時選的 wiki 卡盒：填好網址並自動讀取一次（開發模式 effect 會跑兩次，用 ref 擋掉重複讀取）
    const autoStarted = useRef(false)
    useEffect(() => {
        if (!autoWikiUrl || autoStarted.current) return
        autoStarted.current = true
        setMode('url')
        setUrl(autoWikiUrl)
        onAutoRead?.()
        preview(autoWikiUrl)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [autoWikiUrl])

    const handleImport = async () => {
        if (!rows) return
        const unknown = [...new Set(rows.flatMap((r) => r.unknownRarities))]
        const changed = rows.filter(isZhChanged)
        const overwritten = changed.filter((r) => r.nameZh)
        const cleared = changed.filter((r) => !r.nameZh)
        const list = (items: string[]) => items.slice(0, CHANGE_LIST_MAX).join('\n') + (items.length > CHANGE_LIST_MAX ? '\n…' : '')
        const mismatch = cardPrefixMismatch(code, rows.map((r) => r.cardNumber))
        const msg =
            `匯入到：${code}　${boxName}` +
            (mismatch
                ? `

🚨 這次的卡號開頭是 ${mismatch.join('、')}，跟這個卡盒的代號 ${code} 不一樣，請確認沒有開錯卡盒。`
                : '') +
            `

確定匯入 ${rows.length} 張卡？` +
            (skipped.length > 0 ? `\n\n⚠️ 有 ${skipped.length} 行沒認出來，不會匯入。` : '') +
            (overwritten.length > 0
                ? `\n\n⚠️ 會覆蓋 ${overwritten.length} 張卡原本的中文名：\n` +
                  list(overwritten.map((r) => `${r.cardNumber} ${r.existing!.zh} → ${r.nameZh}`))
                : '') +
            (cleared.length > 0
                ? `\n\n⚠️ 會清除 ${cleared.length} 張卡的中文名（改顯示日文名）：\n` +
                  list(cleared.map((r) => `${r.cardNumber} ${r.existing!.zh}`))
                : '') +
            (unknown.length > 0 ? `\n\n⚠️ 有不認得的稀有度會照原文建立：${unknown.join('、')}` : '')
        if (!(await ask(msg, { title: `匯入卡表到 ${code}`, confirmText: mismatch ? '仍要匯入' : '匯入', danger: !!mismatch }))) return
        setBusy(true)
        // 向伺服器登記「這台正在匯入」：別台這段時間看得到、也不能同時改這盒的型錄（box-task、lib/box/box-busy）
        let task: BoxTask | null = null
        try {
            const t = await BoxTask.start(code, 'IMPORT')
            if (isBusyInfo(t)) {
                await notify(`這盒正在由 ${busyWho(t)} 處理，等那邊做完再匯入。`, { title: '暫時不能匯入' })
                return
            }
            task = t
            const res = await fetch('/api/admin/import', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...busyHeaders(code) },
                body: JSON.stringify({
                    boxCode: code,
                    // 預覽裡的中文名就是最後要的值（已帶出原本的中文名），空白 = 清除
                    zhMode: 'exact',
                    cardsData: rows.map((r) => ({
                        cardNumber: r.cardNumber,
                        name: r.name,
                        nameZh: r.nameZh ?? '',
                        imageUrl: r.imageUrl ?? '',
                        rarities: r.rarities,
                    })),
                }),
            })
            const data = await res.json()
            if (!data.success) {
                await notify(data.error, { title: '匯入失敗' })
                return
            }
            await notify(data.message)
            setRows(null)
            setSkipped([])
            setUrl('')
            setText('')
            onImported()
        } catch (e) {
            console.error(e)
            await notify('匯入請求失敗，請確認網路狀態', { title: '匯入失敗' })
        } finally {
            task?.end()
            setBusy(false)
        }
    }

    const setZh = (cardNumber: string, value: string | null) =>
        setRows((prev) => prev?.map((r) => (r.cardNumber === cardNumber ? { ...r, nameZh: value || null } : r)) ?? null)
    // 有衝突的卡全部保留原本的 / 全部改用這次讀到的
    const setAllConflicts = (useIncoming: boolean) =>
        setRows(
            (prev) =>
                prev?.map((r) => (isZhConflict(r) ? { ...r, nameZh: useIncoming ? r.incomingZh : r.existing!.zh } : r)) ?? null
        )
    const conflictCount = rows?.filter(isZhConflict).length ?? 0

    const missingZh = rows?.filter((r) => !r.nameZh).length ?? 0
    const unknownRarities = [...new Set(rows?.flatMap((r) => r.unknownRarities) ?? [])]
    const lineCount = text.trim() ? text.trim().split(/\r?\n/).length : 0
    const tab = (m: Mode, label: string) => (
        <button
            onClick={() => setMode(m)}
            aria-pressed={mode === m}
            className={`flex-1 text-xs py-1.5 rounded-lg font-bold border ${
                mode === m ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-200'
            }`}
        >
            {label}
        </button>
    )
    const step = (n: number, body: React.ReactNode) => (
        <li className="flex gap-2">
            <span className="shrink-0 w-4 h-4 rounded-full bg-slate-700 text-white text-[10px] leading-4 text-center font-bold">{n}</span>
            <span className="min-w-0">{body}</span>
        </li>
    )

    if (!rows) {
        return (
            <div className="space-y-3">
                <div className="flex gap-2">
                    {tab('url', '🔗 wiki 網址')}
                    {tab('wiki', '📄 複製 wiki 文字')}
                    {tab('json', '🤖 AI 整理 JSON')}
                </div>

                {mode === 'url' && (
                    <>
                        <div className="space-y-1.5">
                            <p className="text-xs font-bold text-gray-700">找 wiki 卡盒頁面</p>
                            <div className="flex gap-2">
                                <input
                                    value={query}
                                    onChange={(e) => setQuery(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) searchWiki()
                                    }}
                                    placeholder="IMPH"
                                    aria-label="卡號開頭或卡盒名稱"
                                    className="flex-1 min-w-0 text-sm border rounded-lg px-3 py-2 bg-gray-50"
                                />
                                <button
                                    onClick={searchWiki}
                                    disabled={searching || !query.trim()}
                                    className="shrink-0 bg-indigo-600 text-white px-3 rounded-lg font-bold text-xs disabled:opacity-50"
                                >
                                    {searching ? '搜尋中...' : '🔎 搜尋'}
                                </button>
                            </div>
                            <p className="text-[11px] text-gray-500">
                                輸入卡號「-」前面那段（例：卡號 IMPH-JP001 就輸入 IMPH）最準，也可以輸入卡盒的英文或日文名稱。
                            </p>
                            {packs &&
                                (packs.length === 0 ? (
                                    <p className="text-[11px] text-amber-700">
                                        找不到。可以換個關鍵字，或在下面直接貼 wiki 網址；剛發售的卡盒 wiki 可能還沒有頁面。
                                    </p>
                                ) : (
                                    <div className="space-y-1">
                                        <p className="text-[11px] text-gray-500">{packs.length > 1 ? '點選這個卡盒的頁面：' : '找到：'}</p>
                                        {packs.map((p) => {
                                            const picked = p.url === url.trim()
                                            return (
                                                <button
                                                    key={p.url}
                                                    onClick={() => setUrl(p.url)}
                                                    aria-pressed={picked}
                                                    className={`w-full text-left text-xs px-3 py-2 rounded-lg border ${
                                                        picked ? 'bg-indigo-50 border-indigo-400 text-indigo-900 font-bold' : 'bg-white border-slate-200 text-slate-700'
                                                    }`}
                                                >
                                                    {picked ? '● ' : '○ '}
                                                    {p.title}
                                                </button>
                                            )
                                        })}
                                    </div>
                                ))}
                            {pickedPack && (
                                <p className="text-[11px] text-gray-600">
                                    已選：<strong>{pickedPack.title}</strong>　<OpenLink href={pickedPack.url}>在 wiki 開啟確認</OpenLink>
                                </p>
                            )}
                        </div>
                        <details className="text-[11px] text-gray-500" open={!!url.trim() && !pickedPack}>
                            <summary className="cursor-pointer">或直接貼 wiki 網址</summary>
                            <input
                                value={url}
                                onChange={(e) => setUrl(e.target.value)}
                                placeholder={WIKI_EXAMPLE}
                                aria-label="遊戯王カードWiki 卡盒網址"
                                className="mt-1 w-full text-sm border rounded-lg px-3 py-2 bg-gray-50"
                            />
                        </details>
                        <p className="text-[11px] text-gray-500">
                            會讀取卡盒頁面的「収録カードリスト」。＋1 再錄卡一起匯入、Token 不匯入；Overframe 當成獨立稀有度 OF。讀取失敗時改用「複製 wiki 文字」。
                        </p>
                    </>
                )}

                {mode === 'wiki' && (
                    <ol className="text-[11px] text-gray-600 space-y-1.5">
                        {step(
                            1,
                            isHttpUrl(url) ? (
                                <>
                                    <OpenLink href={url.trim()}>打開剛剛貼的 wiki 卡盒頁面</OpenLink>
                                    （不是這頁的話，<OpenLink href={WIKI_HOME}>到 wiki 首頁找</OpenLink>）
                                </>
                            ) : (
                                <OpenLink href={WIKI_HOME}>打開 wiki，找到這個卡盒的頁面</OpenLink>
                            )
                        )}
                        {step(2, <>找到「収録カードリスト」，從第一張卡選到最後一張，複製</>)}
                        {step(3, <>回到這裡貼到下面。每行長得像下面灰字的範例就對了，前後多複製到標題也沒關係</>)}
                    </ol>
                )}

                {mode === 'json' && (
                    <>
                        <ol className="text-[11px] text-gray-600 space-y-2">
                            {step(
                                1,
                                <span className="space-y-1 block">
                                    <span className="block">
                                        先找到有卡表的網頁（建議 <OpenLink href={WIKI_HOME}>wiki 的卡盒頁面</OpenLink>），把網址貼在這裡；網頁打不開的話改用截圖
                                    </span>
                                    {!useScreenshot && (
                                        <input
                                            value={url}
                                            onChange={(e) => setUrl(e.target.value)}
                                            placeholder={WIKI_EXAMPLE}
                                            aria-label="卡表網址"
                                            className="w-full text-xs border rounded-lg px-2 py-1.5 bg-gray-50"
                                        />
                                    )}
                                    <label className="flex items-center gap-1.5">
                                        <input type="checkbox" checked={useScreenshot} onChange={(e) => setUseScreenshot(e.target.checked)} />
                                        改用截圖（等一下要把截圖一起貼給 AI）
                                    </label>
                                </span>
                            )}
                            {step(
                                2,
                                <span className="space-y-1 block">
                                    <button
                                        onClick={copyPrompt}
                                        disabled={!sourceReady}
                                        className="text-xs bg-indigo-600 text-white px-2 py-0.5 rounded font-bold disabled:opacity-40"
                                    >
                                        {copied ? '✓ 已複製' : '📋 複製提示語'}
                                    </button>
                                    <span className="block text-gray-500">
                                        {sourceReady
                                            ? useScreenshot
                                                ? '提示語會寫明「看附上的截圖」'
                                                : '網址已經寫在提示語裡，不用另外貼'
                                            : '先完成第 1 步（貼網址或勾選截圖）才能複製'}
                                    </span>
                                </span>
                            )}
                            {step(
                                3,
                                <>
                                    貼到 Gemini 或 ChatGPT 送出
                                    {useScreenshot && <strong className="text-amber-700">，記得把截圖一起附上</strong>}
                                </>
                            )}
                            {step(4, <>把 AI 回覆的 JSON 整段複製，貼到下面（前後有說明文字、```json 標記都沒關係）</>)}
                        </ol>
                        <details className="text-[11px] text-gray-500">
                            <summary className="cursor-pointer">JSON 格式說明</summary>
                            <ul className="mt-1 ml-4 list-disc space-y-0.5">
                                <li>
                                    <code>cardNumber</code>：卡號（必填）
                                </li>
                                <li>
                                    <code>name</code>：日文卡名（必填）
                                </li>
                                <li>
                                    <code>nameZh</code>：中文卡名（可留空，系統會自動查）
                                </li>
                                <li>
                                    <code>rarities</code>：稀有度陣列，例如 <code>[&quot;SR&quot;,&quot;SER&quot;]</code>；英文全名、日文寫法也認得
                                </li>
                            </ul>
                        </details>
                    </>
                )}

                {mode !== 'url' && (
                    <div className="space-y-1">
                        <textarea
                            rows={10}
                            value={text}
                            onChange={(e) => setText(e.target.value)}
                            placeholder={mode === 'json' ? JSON_EXAMPLE : WIKI_TEXT_EXAMPLE}
                            aria-label={mode === 'json' ? 'AI 整理的卡表 JSON' : 'wiki 卡表文字'}
                            className="w-full text-xs font-mono p-3 border rounded-lg bg-gray-50"
                        />
                        <p className="text-[10px] text-gray-400 text-right">{lineCount > 0 ? `已貼上 ${lineCount} 行` : '上面灰字是範例'}</p>
                    </div>
                )}

                <label className="flex items-start gap-2 text-[11px] text-gray-600">
                    <input type="checkbox" checked={overwriteZh} onChange={(e) => setOverwriteZh(e.target.checked)} className="mt-0.5" />
                    <span>已有中文名的卡，改用這次讀到的中文名（不勾 = 保留原本的，例如手動修正過的譯名）。預覽時仍可逐張調整。</span>
                </label>
                <button
                    onClick={() => preview()}
                    disabled={busy || (mode === 'url' ? !url.trim() : !text.trim())}
                    className="w-full bg-slate-800 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-50"
                >
                    {busy ? '讀取中（含查詢中文卡名）...' : mode === 'url' ? '🔍 讀取並預覽' : '🔍 解析並預覽'}
                </button>
            </div>
        )
    }

    return (
        <div className="space-y-3">
            {/* 預覽 */}
            <div className="text-xs text-gray-600 space-y-1">
                <p>
                    共 <strong className="text-gray-800">{rows.length}</strong> 張卡
                    {missingZh > 0 && <span className="text-gray-500">・{missingZh} 張沒有中文名（會顯示日文名，可在下方或之後補上）</span>}
                </p>
                {skipped.length > 0 && (
                    <details className="bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 text-amber-800">
                        <summary className="cursor-pointer font-bold">⚠️ 有 {skipped.length} 行看起來是卡片但沒認出來，不會匯入（點開查看）</summary>
                        <ul className="mt-1 space-y-0.5 font-mono text-[10px] break-all">
                            {skipped.slice(0, SKIPPED_SHOW_MAX).map((s, i) => (
                                <li key={i}>{s}</li>
                            ))}
                            {skipped.length > SKIPPED_SHOW_MAX && <li>…</li>}
                        </ul>
                        <p className="mt-1 text-[11px]">確認是否漏卡；需要的話修正後重新讀取，或匯入後在「卡片管理」手動新增。</p>
                    </details>
                )}
                {zhFailed && <p className="text-amber-700">⚠️ 中文卡名查詢失敗（百鴿暫時無法連線），可以稍後重新讀取，或直接匯入之後再補。</p>}
                {conflictCount > 0 && (
                    <div className="flex flex-wrap items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 text-amber-800">
                        <span className="flex-1 min-w-0">{conflictCount} 張卡已有中文名，和這次讀到的不同（下方黃底）</span>
                        <button onClick={() => setAllConflicts(false)} className="underline shrink-0">
                            全部保留原本
                        </button>
                        <button onClick={() => setAllConflicts(true)} className="underline shrink-0">
                            全部改用讀到的
                        </button>
                    </div>
                )}
                {unknownRarities.length > 0 && (
                    <p className="text-amber-700">⚠️ 不認得的稀有度（黃色）：{unknownRarities.join('、')}，會照原文建立，請確認是否正確。</p>
                )}
            </div>
            <div className="max-h-96 overflow-y-auto border rounded-lg divide-y text-xs">
                {rows.map((r) => (
                    <div key={r.cardNumber} className={`px-2.5 py-2 space-y-1.5 ${isZhConflict(r) ? 'bg-amber-50' : ''}`}>
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="text-gray-500 font-bold shrink-0">{r.cardNumber}</span>
                            <span className="flex flex-wrap gap-1 justify-end">
                                {r.rarities.map((x) => (
                                    <span
                                        key={x}
                                        className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${
                                            r.unknownRarities.includes(x) ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'
                                        }`}
                                    >
                                        {x}
                                    </span>
                                ))}
                            </span>
                        </div>
                        <div className="text-slate-800 font-medium break-words">{r.name}</div>
                        <input
                            value={r.nameZh ?? ''}
                            onChange={(e) => setZh(r.cardNumber, e.target.value)}
                            placeholder="中文卡名（沒有時顯示日文名）"
                            aria-label={`${r.cardNumber} 中文卡名`}
                            className={`w-full border rounded px-2 py-1 ${r.nameZh ? 'bg-white' : 'bg-gray-50'}`}
                        />
                        {isZhConflict(r) && (
                            <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-amber-800">
                                <span>原本：{r.existing!.zh}</span>
                                <span>讀到：{r.incomingZh}</span>
                                {r.nameZh !== r.existing!.zh && (
                                    <button onClick={() => setZh(r.cardNumber, r.existing!.zh)} className="underline">
                                        改回原本
                                    </button>
                                )}
                                {r.nameZh !== r.incomingZh && (
                                    <button onClick={() => setZh(r.cardNumber, r.incomingZh)} className="underline">
                                        改用讀到的
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                ))}
            </div>
            <div className="flex gap-2">
                <button
                    onClick={() => {
                        setRows(null)
                        setSkipped([])
                    }}
                    disabled={busy}
                    className="flex-1 bg-slate-200 text-slate-800 py-2 rounded-lg font-bold text-xs disabled:opacity-50"
                >
                    重新讀取
                </button>
                <button
                    onClick={handleImport}
                    disabled={busy}
                    className="flex-1 bg-slate-800 text-white py-2 rounded-lg font-bold text-xs disabled:opacity-50"
                >
                    {busy ? '匯入中...' : `🚀 匯入 ${rows.length} 張卡`}
                </button>
            </div>
            <p className="text-[10px] text-gray-400">
                卡盒裡已有的卡只更新卡名、中文名與卡圖，不會新增稀有度（要加稀有度請到單張卡編輯）；不會刪除既有的卡或稀有度。
                中文名會照上方填的寫入，清空 = 改顯示日文名。
            </p>
        </div>
    )
}
