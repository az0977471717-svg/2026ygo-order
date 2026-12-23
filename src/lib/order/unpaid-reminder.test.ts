import { describe, expect, it } from 'vitest'
import { countPeople, groupUnpaidByBox, reminderMessage, type UnpaidRow } from './unpaid-reminder'

const row = (userName: string, boxCode: string, days: number, qty = 1, amount = 100): UnpaidRow => ({
    userId: userName,
    userName,
    boxCode,
    boxName: `${boxCode} 名稱`,
    qty,
    amount,
    unpricedQty: 0,
    supplement: false,
    pendingReturn: false,
    days,
})

describe('groupUnpaidByBox', () => {
    it('依卡盒分組並加總張數、金額；卡盒與盒內都依天數由多到少', () => {
        const groups = groupUnpaidByBox([row('A', 'AAA', 8, 2, 300), row('B', 'BBB', 20), row('C', 'AAA', 12, 3, 500)])
        expect(groups.map((g) => g.boxCode)).toEqual(['BBB', 'AAA'])
        expect(groups[1]).toMatchObject({ qty: 5, amount: 800, maxDays: 12 })
        expect(groups[1].rows.map((r) => r.userName)).toEqual(['C', 'A'])
    })
})

describe('countPeople', () => {
    it('同一個人欠好幾盒只算一位', () => {
        expect(countPeople([row('A', 'AAA', 8), row('A', 'BBB', 9), row('B', 'AAA', 10)])).toBe(2)
    })
})

describe('reminderMessage', () => {
    const box = { boxCode: 'IMPH', boxName: '不朽鳳凰' }

    it('只點名暱稱，不含張數與金額；現貨待補結帳另外一行', () => {
        const msg = reminderMessage(box, { pending: ['小明', '阿華'], supplement: ['阿德'] }, 'https://x.test/orders')
        expect(msg).toBe(
            '【IMPH 不朽鳳凰】配卡已定版，麻煩到系統確認並結帳 🙏\n還沒按結帳：小明、阿華\n現貨待補結帳：阿德\n👉 https://x.test/orders'
        )
        expect(msg).not.toMatch(/\$|\d+ ?張/)
    })

    it('沒有的那一類不列', () => {
        expect(reminderMessage(box, { pending: [], supplement: ['阿德'] }, 'u')).toBe(
            '【IMPH 不朽鳳凰】配卡已定版，麻煩到系統確認並結帳 🙏\n現貨待補結帳：阿德\n👉 u'
        )
    })

    it('整盒預購寫已到貨', () => {
        expect(reminderMessage({ ...box, boxName: '不朽鳳凰（整盒）', wholeBox: true }, { pending: ['小明'], supplement: [] }, 'u')).toBe(
            '【IMPH 不朽鳳凰（整盒）】已到貨，麻煩到系統確認並結帳 🙏\n還沒按結帳：小明\n👉 u'
        )
    })
})
