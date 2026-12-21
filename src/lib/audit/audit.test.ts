import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ACTIONS, actionTypesFor, summarize, type AuditLogLike, type SummaryContext } from './actions'
import { toCsv } from './csv'
import { cleanupCutoff, DEFAULT_RETENTION_DAYS, expiringRange, KEEP_ACTIONS, retentionDays } from './retention'

// 掃描 src 底下寫入操作紀錄的程式，收集所有 actionType 字串
function sourceActionTypes(): Set<string> {
    const found = new Set<string>()
    const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name)
            if (name === 'generated' || name === 'node_modules') continue
            if (statSync(path).isDirectory()) walk(path)
            else if (/\.tsx?$/.test(name) && !name.endsWith('.test.ts')) {
                for (const line of readFileSync(path, 'utf8').split('\n')) {
                    if (!line.includes('actionType:')) continue
                    for (const m of line.matchAll(/'([A-Z][A-Z_]{3,})'/g)) found.add(m[1])
                }
            }
        }
    }
    walk(join(__dirname, '..', '..'))
    return found
}

describe('動作類型', () => {
    it('程式裡寫入的每一種 actionType 都有中文名稱', () => {
        const types = sourceActionTypes()
        expect(types.size).toBeGreaterThan(30)
        const missing = [...types].filter((t) => !ACTIONS[t])
        expect(missing).toEqual([])
    })

    it('保留不刪的動作都是已知的類型，且包含 USER_UPDATE 供角色歷史推算', () => {
        for (const t of KEEP_ACTIONS) expect(ACTIONS[t]).toBeDefined()
        expect(KEEP_ACTIONS).toContain('USER_UPDATE')
    })

    it('依分類與是否包含群友操作篩選', () => {
        expect(actionTypesFor('FINANCE', false)).toEqual(['PAYMENT_CONFIRM', 'PAYMENT_CANCEL', 'ADJUSTMENT_CREATE', 'ADJUSTMENT_CLOSE'])
        expect(actionTypesFor('FINANCE', true)).toContain('ORDER_CHECKOUT')
        expect(actionTypesFor(null, false)).not.toContain('TICKET_RETURN_REQUEST')
    })
})

describe('summarize', () => {
    const ctx: SummaryContext = {
        sku: (id) => (id === 7 ? 'QCCU-JP001 SER' : null),
        user: (id) => (id === 'u2' ? '阿明' : null),
    }
    const log = (actionType: string, over: Partial<AuditLogLike> = {}): AuditLogLike => ({
        actionType,
        skuId: null,
        beforeVal: null,
        afterVal: null,
        ticketIds: [],
        ...over,
    })

    it('定版後改價', () => {
        expect(
            summarize(log('SKU_REPRICE_LOCKED', { skuId: 7, beforeVal: { price: 1200 }, afterVal: { price: 980, kind: 'CORRECTION', reason: '訂錯價' } }), ctx)
        ).toBe('QCCU-JP001 SER：$1200 → $980（修正價格：訂錯價）')
    })

    it('代為退卡：遞補、轉成剩卡', () => {
        expect(
            summarize(log('TICKET_RETURN_BY_ADMIN', { skuId: 7, beforeVal: { isAllocated: true }, afterVal: { promotedUserId: 'u2', reason: '私訊說不要' } }), ctx)
        ).toBe('QCCU-JP001 SER：遞補給 阿明・私訊說不要')
        expect(
            summarize(log('CARD_IMAGE_REFERENCE_FILL', { afterVal: { cardNumbers: ['A-001', 'A-002'], firstAt: '2026-12-10T06:01:00Z', lastAt: '2026-12-10T06:03:00Z' } }), ctx)
        ).toMatch(/^補了 2 張（\d\d:01–\d\d:03）$/)
        expect(summarize(log('TICKET_RETURN_BY_ADMIN', { skuId: 9, beforeVal: { isAllocated: true }, afterVal: { backfill: false } }), ctx)).toBe(
            '品項 #9：轉成剩卡'
        )
    })

    it('會員角色與狀態變更', () => {
        expect(
            summarize(
                log('USER_UPDATE', {
                    beforeVal: { role: 'PLAYER', status: 'APPROVED', groupNickname: null },
                    afterVal: { role: 'ASSISTANT', status: 'APPROVED', groupNickname: null },
                }),
                ctx
            )
        ).toBe('角色 一般會員 → 助手')
    })

    it('單一品項定價顯示前後價格，多個顯示數量', () => {
        expect(summarize(log('SKU_PRICE_UPDATE', { beforeVal: { 7: null }, afterVal: { 7: 300 } }), ctx)).toBe('QCCU-JP001 SER：未定價 → $300')
        expect(summarize(log('SKU_PRICE_UPDATE', { beforeVal: {}, afterVal: { 7: 300, 8: 100 } }), ctx)).toBe('2 個品項')
    })

    it('資料格式不對也不會出錯', () => {
        for (const type of Object.keys(ACTIONS)) {
            expect(() => summarize(log(type, { beforeVal: 'x', afterVal: [1] }), ctx)).not.toThrow()
        }
    })
})

describe('保留期限', () => {
    it('環境變數：沒設或格式錯用預設，太短拉到 30 天', () => {
        expect(retentionDays(undefined)).toBe(DEFAULT_RETENTION_DAYS)
        expect(retentionDays('abc')).toBe(DEFAULT_RETENTION_DAYS)
        expect(retentionDays('7')).toBe(30)
        expect(retentionDays('180')).toBe(180)
    })

    it('清除線與即將清除的範圍', () => {
        const now = new Date('2026-11-12T00:00:00+08:00')
        expect(cleanupCutoff(now, 365).toISOString()).toBe(new Date('2025-11-12T00:00:00+08:00').toISOString())
        const { from, to } = expiringRange(now, 365)
        expect(from.toISOString()).toBe(new Date('2025-11-12T00:00:00+08:00').toISOString())
        expect(to.toISOString()).toBe(new Date('2025-12-12T00:00:00+08:00').toISOString())
    })
})

describe('toCsv', () => {
    it('BOM、跳脫逗號與雙引號、擋公式', () => {
        const csv = toCsv([
            ['時間', '摘要'],
            ['a,b', '他說"好"'],
            ['=SUM(1)', null],
        ])
        expect(csv.startsWith('﻿')).toBe(true)
        expect(csv).toBe('﻿時間,摘要\r\n"a,b","他說""好"""\r\n\'=SUM(1),\r\n')
    })
})

describe('下單紀錄摘要', () => {
    const ctx: SummaryContext = { sku: () => null, user: () => null }
    const log = (actionType: string, afterVal: unknown): AuditLogLike => ({ actionType, skuId: null, beforeVal: null, afterVal, ticketIds: [] })
    const items = [
        { skuId: 1, qty: 2 },
        { skuId: 2, qty: 1 },
    ]

    it('預購 / 加購顯示階段、號碼牌、品項與張數', () => {
        expect(summarize(log('ORDER_PLACE', { ticketNo: 12, phase: 'OPEN', items }), ctx)).toBe('預購 #12・2 個品項 3 張')
        expect(summarize(log('ORDER_PLACE', { ticketNo: 30, phase: 'ADDON', items }), ctx)).toBe('加購 #30・2 個品項 3 張')
    })

    it('買剩卡：舊紀錄沒有號碼牌也能顯示', () => {
        expect(summarize(log('LEFTOVER_PURCHASE', { ticketNo: 13, items, byAdmin: true }), ctx)).toBe('#13・2 個品項 3 張（後台代加）')
        expect(summarize(log('LEFTOVER_PURCHASE', { items }), ctx)).toBe('2 個品項 3 張')
    })

    it('重送', () => {
        expect(summarize(log('ORDER_RESUBMIT', { ticketNo: 12, phase: 'OPEN' }), ctx)).toBe('網路重送，沿用號碼牌 #12，沒有重複建立')
    })

    it('下單紀錄永久保留', () => {
        expect(KEEP_ACTIONS).toContain('ORDER_PLACE')
    })
})
