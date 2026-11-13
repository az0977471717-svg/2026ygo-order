import { describe, expect, it } from 'vitest'
import { pastStaffRole, roleAt, toRoleChange, type RoleChange } from './role-history'

const d = (day: number) => new Date(Date.UTC(2026, 10, day))
// 11/5 一般會員 → 助手；11/10 助手 → 一般會員
const changes: RoleChange[] = [
    { at: d(5), from: 'PLAYER', to: 'ASSISTANT' },
    { at: d(10), from: 'ASSISTANT', to: 'PLAYER' },
]

describe('roleAt', () => {
    it('依時間點推算當時的角色', () => {
        expect(roleAt(changes, d(3), 'PLAYER')).toBe('PLAYER') // 第一次變更之前 → 改之前的角色
        expect(roleAt(changes, d(7), 'PLAYER')).toBe('ASSISTANT') // 當助手的期間
        expect(roleAt(changes, d(12), 'PLAYER')).toBe('PLAYER')
    })

    it('沒改過角色用目前的角色', () => {
        expect(roleAt([], d(7), 'ADMIN')).toBe('ADMIN')
    })
})

describe('toRoleChange', () => {
    it('只有角色真的改變才算', () => {
        expect(toRoleChange(d(1), { role: 'PLAYER' }, { role: 'ASSISTANT' })).toEqual({ at: d(1), from: 'PLAYER', to: 'ASSISTANT' })
        expect(toRoleChange(d(1), { role: 'PLAYER', status: 'PENDING' }, { role: 'PLAYER', status: 'APPROVED' })).toBeNull()
        expect(toRoleChange(d(1), { status: 'PENDING' }, { status: 'APPROVED' })).toBeNull() // 舊紀錄沒有 role
    })
})

describe('pastStaffRole', () => {
    it('曾經當過的最高後台角色', () => {
        expect(pastStaffRole(changes)).toBe('ASSISTANT')
        expect(pastStaffRole([...changes, { at: d(11), from: 'PLAYER', to: 'ADMIN' }])).toBe('ADMIN')
        expect(pastStaffRole([])).toBeNull()
    })
})
