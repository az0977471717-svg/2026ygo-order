import { describe, expect, it } from 'vitest'
import { displayCardImage } from './card-image'

describe('displayCardImage', () => {
    it('有卡圖用卡圖（就算有實卡照）', () => {
        expect(displayCardImage('https://img/card.jpg', [{ rutenImageUrl: 'https://img/ur.jpg' }])).toBe('https://img/card.jpg')
    })
    it('沒卡圖用第一張有照片的品項實卡照', () => {
        expect(displayCardImage(null, [{ rutenImageUrl: null }, { rutenImageUrl: 'https://img/ser.jpg' }, { rutenImageUrl: 'https://img/pser.jpg' }])).toBe(
            'https://img/ser.jpg'
        )
    })
    it('都沒有就不顯示', () => {
        expect(displayCardImage(null, [{ rutenImageUrl: null }])).toBeNull()
        expect(displayCardImage(null, [])).toBeNull()
    })
})
