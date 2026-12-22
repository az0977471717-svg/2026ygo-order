import { describe, expect, it } from 'vitest'
import { republishBlock } from './republish-rules'

const base = { published: true, pendingReturns: 0, returnedAfterPublish: 0, addedAfterPublish: 0 }

describe('republishBlock：能不能重新公布配卡', () => {
    it('還沒公布過（第一次公布）都可以', () => {
        expect(republishBlock({ ...base, published: false, pendingReturns: 3, addedAfterPublish: 2 })).toBeNull()
    })
    it('公布後沒有任何變動可以重新公布', () => {
        expect(republishBlock(base)).toBeNull()
    })
    it('有待審退卡、公布後退卡、公布後才配到，任一項都不行，並列出原因', () => {
        expect(republishBlock({ ...base, pendingReturns: 1 })).toContain('1 筆退卡申請待審核')
        expect(republishBlock({ ...base, returnedAfterPublish: 2 })).toContain('2 張卡在公布後退掉了')
        const all = republishBlock({ ...base, pendingReturns: 1, returnedAfterPublish: 1, addedAfterPublish: 3 })
        expect(all).toContain('3 張卡是公布後才配到的')
        expect(all).toContain('儲存張數')
    })
    it('有品項在露天或群內現貨賣出就不給重新公布', () => {
        expect(republishBlock({ ...base, rutenItems: 2 })).toContain('2 個品項已經在露天或群內現貨賣出')
        expect(republishBlock({ ...base, rutenItems: 0 })).toBeNull()
    })
})
