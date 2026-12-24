import { describe, expect, it } from 'vitest'
import { chunk, compareCardList, isSetCardNumber, isYugipediaImageUrl, jaNameOf, normalizeJaName, pickBoxCoverImage, pickGalleryFile, sameJaName, setCodeOf } from './yugipedia'

describe('setCodeOf', () => {
    it('日版卡號取卡盒代號', () => {
        expect(setCodeOf('RV02-JP008')).toBe('RV02')
        expect(setCodeOf('27pp-jp020')).toBe('27PP')
        expect(setCodeOf('20TH-JPC63')).toBe('20TH')
    })
    it('不是日版卡號', () => {
        expect(setCodeOf('RV02-EN008')).toBeNull()
        expect(setCodeOf('隨便')).toBeNull()
    })
})

describe('pickGalleryFile', () => {
    const files = [
        'File:DuzatheMeteorCubicVessel-20TH-JP-ScR.png',
        'File:DuzatheMeteorCubicVessel-LOD2-JP-VG.png',
        'File:DuzatheMeteorCubicVessel-RV02-JP-ScR.png',
        'File:DuzatheMeteorCubicVessel-RV02-JP-C.png',
        'File:DuzatheMeteorCubicVessel-RV02-EN-C.png',
    ]
    it('挑這一盒日版、最普通的稀有度', () => {
        expect(pickGalleryFile(files, 'RV02')).toBe('File:DuzatheMeteorCubicVessel-RV02-JP-C.png')
        expect(pickGalleryFile(files, 'rv02')).toBe('File:DuzatheMeteorCubicVessel-RV02-JP-C.png')
    })
    it('只有發售前公開的圖（OP）也接受', () => {
        expect(pickGalleryFile(['File:ProtectoroftheGrandTower-27PP-JP-OP.png'], '27PP')).toBe('File:ProtectoroftheGrandTower-27PP-JP-OP.png')
    })
    it('有正式圖時不挑 OP', () => {
        expect(pickGalleryFile(['File:X-27PP-JP-OP.png', 'File:X-27PP-JP-SR.png'], '27PP')).toBe('File:X-27PP-JP-SR.png')
    })
    it('排除遊戲畫面與插畫，沒有這一盒的回 null', () => {
        expect(pickGalleryFile(['File:X-LOD2-JP-VG.png', 'File:X-LOD2-JP-VG-artwork.png'], 'LOD2')).toBeNull()
        expect(pickGalleryFile(files, 'BETB')).toBeNull()
    })
})

describe('jaNameOf', () => {
    const page = (ja: string) => `{{CardTable2\n| en_name = X\n| ja_name = ${ja}\n| romaji_name = x\n}}`
    it('讀出 ja_name，讀音標記只留漢字', () => {
        expect(jaNameOf(page('魔力掌握'))).toBe('魔力掌握')
        expect(jaNameOf(page('{{Ruby|闇|やみ}}の{{Ruby|誘|ゆう}}{{Ruby|惑|わく}}'))).toBe('闇の誘惑')
        expect(jaNameOf(page('{{ruby|神|しん}}{{ruby|聖|せい}}{{ruby|魔|ま}}{{ruby|導|どう}}{{ruby|王|おう}} エンディミオン'))).toBe('神聖魔導王 エンディミオン')
        expect(jaNameOf(page('{{Ruby|Ｄ－ＨＥＲＯ|デステニーヒーロー}} {{Ruby|Ｂｌｏｏ－Ｄ|ブルーディー}}'))).toBe('Ｄ－ＨＥＲＯ Ｂｌｏｏ－Ｄ')
    })
    it('沒有 ja_name 或是空的回 null', () => {
        expect(jaNameOf('{{CardTable2\n| en_name = X\n}}')).toBeNull()
        expect(jaNameOf(page(''))).toBeNull()
    })
})

describe('sameJaName', () => {
    it('全形半形、空白、標點寫法不同視為同一張', () => {
        expect(sameJaName('Ｅ・ＨＥＲＯ スパークマン', 'E・HERO スパークマン')).toBe(true)
        expect(sameJaName('Ｄ．Ｄ．クロウ', 'D.D.クロウ')).toBe(true)
        expect(sameJaName('ドロール＆ロックバード', 'ドロール&ロックバード')).toBe(true)
        expect(sameJaName('焔征竜－ブラスター', '焔征竜-ブラスター')).toBe(true)
        expect(sameJaName('結晶魔術 光の涙', '結晶魔術　光の涙')).toBe(true)
        expect(sameJaName('《魔力統轄》', '魔力統轄')).toBe(true)
    })
    it('長音與文字保留：不同的卡不會被當成同一張', () => {
        expect(sameJaName('テラ・フォーミング', '魔力掌握')).toBe(false)
        expect(sameJaName('魔力統轄', '魔法都市の実験施設')).toBe(false)
        expect(sameJaName('ブラック・マジシャン', 'ブラック・マジシャン・ガール')).toBe(false)
        expect(normalizeJaName('テラ・フォーミング')).toBe('テラフォーミング')
    })
})

describe('isSetCardNumber', () => {
    it('這個卡盒代號的日版卡號才算，Token 不算', () => {
        expect(isSetCardNumber('CH03-JP001', 'CH03')).toBe(true)
        expect(isSetCardNumber('ch03-jpp05', 'CH03')).toBe(true)
        expect(isSetCardNumber('CH03-JPT01', 'CH03')).toBe(false)
        expect(isSetCardNumber('CH03-EN001', 'CH03')).toBe(false)
        expect(isSetCardNumber('CH030-JP001', 'CH03')).toBe(false)
        expect(isSetCardNumber('CH03-JP001 (Alt)', 'CH03')).toBe(false)
    })
})

describe('compareCardList', () => {
    const yugipedia = new Map<string, string | null>([
        ['CH03-JP033', '魔法都市エンディミオン'],
        ['CH03-JP034', '魔力掌握'],
        ['CH03-JP035', '魔力統轄'],
        ['CH03-JP040', 'テラ・フォーミング'],
        ['CH03-JPP01', null], // Yugipedia 沒寫日文卡名：只比對卡號
    ])
    const box = [
        { id: 1, cardNumber: 'CH03-JP033', name: '魔法都市エンディミオン' }, // 正確
        { id: 2, cardNumber: 'ch03-jp034', name: 'テラ・フォーミング' }, // 卡號排錯
        { id: 3, cardNumber: 'CH03-JP099', name: '不存在' }, // 多出來的卡號
        { id: 4, cardNumber: 'CH03-JPP01', name: '隨便' }, // 沒有日文卡名可比
        { id: 5, cardNumber: '自訂品項', name: 'X' }, // 不是日版卡號
    ]
    it('分出少收錄、多出來、卡名不符、無法比對', () => {
        expect(compareCardList(box, yugipedia)).toEqual({
            missing: [
                { cardNumber: 'CH03-JP035', yugipediaName: '魔力統轄' },
                { cardNumber: 'CH03-JP040', yugipediaName: 'テラ・フォーミング' },
            ],
            extra: [box[2]],
            mismatch: [{ ...box[1], yugipediaName: '魔力掌握' }],
            unchecked: [box[4]],
        })
    })
    it('卡表和 Yugipedia 一致時三類都是空的', () => {
        const same = [...yugipedia].map(([cardNumber, ja], i) => ({ id: i, cardNumber, name: ja ?? '?' }))
        expect(compareCardList(same, yugipedia)).toEqual({ missing: [], extra: [], mismatch: [], unchecked: [] })
    })
})

describe('isYugipediaImageUrl', () => {
    it('只接受 img.yugipedia.com 的原圖', () => {
        expect(isYugipediaImageUrl('https://img.yugipedia.com/4/4b/CubicDharma-RV02-JP-C.png')).toBe(true)
        expect(isYugipediaImageUrl('http://img.yugipedia.com/4/4b/CubicDharma-RV02-JP-C.png')).toBe(false)
        expect(isYugipediaImageUrl('https://img.yugipedia.com.evil.com/4/4b/a.png')).toBe(false)
        expect(isYugipediaImageUrl('https://img.yugipedia.com/4/4b/../../x.png')).toBe(false)
        expect(isYugipediaImageUrl('https://img.yugipedia.com/4/4b/a.png?x=1')).toBe(false)
    })
})

describe('pickBoxCoverImage', () => {
    it('優先挑日版卡包圖，排除 logo 與外部網址', () => {
        const poster = { name: 'RV02-Poster-JP.png', url: 'https://img.yugipedia.com/c/ce/RV02-Poster-JP.png' }
        const booster = { name: 'RV02-BoosterJP.png', url: 'https://img.yugipedia.com/4/4a/RV02-BoosterJP.png' }
        const logo = { name: 'RV02-LogoJP.png', url: 'https://img.yugipedia.com/1/11/RV02-LogoJP.png' }
        const en = { name: 'RV02-BoosterEN.png', url: 'https://img.yugipedia.com/2/22/RV02-BoosterEN.png' }
        expect(pickBoxCoverImage([logo, en, poster, booster], 'rv02')).toEqual(booster)
        expect(pickBoxCoverImage([logo, poster], 'RV02')).toEqual(poster)
        expect(pickBoxCoverImage([logo], 'RV02')).toBeNull()
        expect(pickBoxCoverImage([{ name: 'RV02-BoosterJP.png', url: 'https://evil.example/a.png' }], 'RV02')).toBeNull()
    })
})

describe('chunk', () => {
    it('分批', () => {
        expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
    })
})
