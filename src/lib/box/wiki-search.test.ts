import { describe, expect, it } from 'vitest'
import { parseWikiPackInfo, parseWikiSearchResults, pickWikiPacks, wikiSearchWords } from './wiki-search'

describe('wikiSearchWords', () => {
    it('卡號開頭先搜第一張卡，再搜開頭本身（轉大寫）', () => {
        expect(wikiSearchWords(' imph ')).toEqual(['IMPH-JP001', 'IMPH'])
        expect(wikiSearchWords('QCAC')).toEqual(['QCAC-JP001', 'QCAC'])
    })
    it('純數字、名稱照原文搜（多個空白合成一個）', () => {
        expect(wikiSearchWords('1307')).toEqual(['1307'])
        expect(wikiSearchWords('IMMORTAL   PHOENIX')).toEqual(['IMMORTAL PHOENIX'])
        expect(wikiSearchWords('ヴァリアント・スマッシャーズ')).toEqual(['ヴァリアント・スマッシャーズ'])
    })
    it('空白不搜', () => {
        expect(wikiSearchWords('  ')).toEqual([])
    })
})

// wiki 搜尋結果網頁的樣子（節錄）
const SEARCH_HTML = `
<html><head><title>遊戯王カードWiki - 「IMPH-JP001」の検索結果</title></head><body>
<a href="/index.php">遊戯王カードWiki</a>
<a href="/index.php?cmd=search">検索結果をすべて表示</a>
<a href="/index.php?%A5%C8%A5%C3%A5%D7%A5%DA%A1%BC%A5%B8">Top</a>
<ul>
<li><a href="/index.php?cmd=read&amp;page=IMMORTAL%20PHOENIX&amp;word=IMPH-JP001">IMMORTAL PHOENIX</a></li>
<li><a href="/index.php?cmd=read&amp;page=%A1%D4%C2%C0%A1%D5&amp;word=IMPH-JP001">《太陽神の詩詠者－ヘルポエマー》</a></li>
<li><a class="x" href="/index.php?cmd=read&amp;page=%A5%C7%A5%C3%A5%AD&amp;word=IMPH-JP001"><strong>デッキビルドパック</strong> &amp; X</a></li>
<li><a href="/index.php?cmd=read&amp;page=IMMORTAL%20PHOENIX&amp;word=other">IMMORTAL PHOENIX</a></li>
<li><a href="/index.php?cmd=read&amp;page=PukiWiki%2F1.4%2FManual&amp;word=IMPH-JP001">PukiWiki/1.4/Manual</a></li>
<li><a href="/index.php?cmd=read&amp;page=%3Aconfig&amp;word=IMPH-JP001">:config</a></li>
</ul>
<a href="/index.php?Aitsu">Aitsu</a>
</body></html>`

describe('parseWikiSearchResults', () => {
    it('只取 cmd=read 的頁面，去掉《卡名》單卡頁、wiki 系統頁與重複，網址保留 wiki 原本的編碼', () => {
        expect(parseWikiSearchResults(SEARCH_HTML)).toEqual([
            { title: 'IMMORTAL PHOENIX', url: 'https://yugioh-wiki.net/?IMMORTAL%20PHOENIX' },
            { title: 'デッキビルドパック & X', url: 'https://yugioh-wiki.net/?%A5%C7%A5%C3%A5%AD' },
        ])
    })
    it('沒有結果時回傳空陣列', () => {
        expect(parseWikiSearchResults('<html><body>該当するページはありません</body></html>')).toEqual([])
    })
})

describe('pickWikiPacks', () => {
    const p = (title: string) => ({ title, url: `https://yugioh-wiki.net/?${encodeURIComponent(title)}` })

    it('名稱完全相同 > 包含 > 有吻合時去掉其他（不分大小寫、全形半形、空白）', () => {
        const packs = [p('Amazing Defenders'), p('IMMORTAL PHOENIX 収録'), p('Duel Power'), p('Immortal Phoenix')]
        expect(pickWikiPacks(packs, 'ＩＭＭＯＲＴＡＬ phoenix').map((x) => x.title)).toEqual(['Immortal Phoenix', 'IMMORTAL PHOENIX 収録'])
    })
    it('都沒吻合（例：用卡號搜）時維持 wiki 的順序，最多取 max 筆', () => {
        const packs = [p('B'), p('A'), p('C')]
        expect(pickWikiPacks(packs, 'IMPH-JP001', 2).map((x) => x.title)).toEqual(['B', 'A'])
    })
})

describe('parseWikiPackInfo', () => {
    it('讀出發售日與略號', () => {
        const text = 'PREV:IMMORTAL PHOENIX　NEXT:…\n2026年11月21日発売。　略号は「RV02」。（REVOLUTION BOOSTER）'
        expect(parseWikiPackInfo(text)).toEqual({ releaseDate: '2026-11-21', code: 'RV02' })
    })
    it('月日補零、全形數字也讀得到、取第一個發售日', () => {
        expect(parseWikiPackInfo('２０２６年３月１日発売。翌月発売の…2026年4月25日発売').releaseDate).toBe('2026-03-01')
    })
    it('不存在的日期、沒寫的欄位回 null', () => {
        expect(parseWikiPackInfo('2026年2月30日発売。')).toEqual({ releaseDate: null, code: null })
        expect(parseWikiPackInfo('収録カードリスト')).toEqual({ releaseDate: null, code: null })
    })
    it('略號轉大寫', () => {
        expect(parseWikiPackInfo('略号は「imph」。').code).toBe('IMPH')
    })
})
