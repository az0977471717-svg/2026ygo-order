import { describe, expect, it } from 'vitest'
import { chunk, isYugipediaImageUrl, pickGalleryFile, setCodeOf } from './yugipedia'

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

describe('isYugipediaImageUrl', () => {
    it('只接受 img.yugipedia.com 的原圖', () => {
        expect(isYugipediaImageUrl('https://img.yugipedia.com/4/4b/CubicDharma-RV02-JP-C.png')).toBe(true)
        expect(isYugipediaImageUrl('http://img.yugipedia.com/4/4b/CubicDharma-RV02-JP-C.png')).toBe(false)
        expect(isYugipediaImageUrl('https://img.yugipedia.com.evil.com/4/4b/a.png')).toBe(false)
        expect(isYugipediaImageUrl('https://img.yugipedia.com/4/4b/../../x.png')).toBe(false)
        expect(isYugipediaImageUrl('https://img.yugipedia.com/4/4b/a.png?x=1')).toBe(false)
    })
})

describe('chunk', () => {
    it('分批', () => {
        expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
    })
})
