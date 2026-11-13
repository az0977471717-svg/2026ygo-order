import { describe, expect, it } from 'vitest'
import { checkMemberUpdate, isAdmin, isStaff } from './roles'

const admin = { id: 'admin', role: 'ADMIN' }
const assistant = { id: 'asst', role: 'ASSISTANT' }
const member = (over: Partial<{ id: string; role: string; status: string; configuredAdmin: boolean }> = {}) => ({
    id: 'p1',
    role: 'PLAYER',
    status: 'APPROVED',
    configuredAdmin: false,
    ...over,
})

describe('isAdmin / isStaff', () => {
    it('管理員與助手都要已核准', () => {
        expect(isAdmin({ role: 'ADMIN', status: 'APPROVED' })).toBe(true)
        expect(isAdmin({ role: 'ASSISTANT', status: 'APPROVED' })).toBe(false)
        expect(isStaff({ role: 'ASSISTANT', status: 'APPROVED' })).toBe(true)
        expect(isStaff({ role: 'ADMIN', status: 'APPROVED' })).toBe(true)
        expect(isStaff({ role: 'ASSISTANT', status: 'DISABLED' })).toBe(false)
        expect(isStaff({ role: 'PLAYER', status: 'APPROVED' })).toBe(false)
        expect(isStaff(null)).toBe(false)
    })
})

describe('checkMemberUpdate：角色', () => {
    it('管理員可以設定別人的角色', () => {
        for (const role of ['ASSISTANT', 'ADMIN', 'PLAYER']) {
            expect(checkMemberUpdate(admin, member(), { role })).toBeNull()
        }
    })

    it('助手不能改任何人的角色，包含自己', () => {
        expect(checkMemberUpdate(assistant, member(), { role: 'ASSISTANT' })).toBe('只有管理員可以設定角色')
        expect(checkMemberUpdate(assistant, member({ id: 'asst', role: 'ASSISTANT' }), { role: 'ADMIN' })).toBe('只有管理員可以設定角色')
        expect(checkMemberUpdate(assistant, member({ id: 'x', role: 'ADMIN' }), { role: 'PLAYER' })).toBe('只有管理員可以設定角色')
    })

    it('管理員不能改自己的角色', () => {
        expect(checkMemberUpdate(admin, member({ id: 'admin', role: 'ADMIN' }), { role: 'PLAYER' })).toBe('不能修改自己的角色')
    })

    it('店主（環境變數指定）不能被改成其他角色', () => {
        expect(checkMemberUpdate(admin, member({ role: 'ADMIN', configuredAdmin: true }), { role: 'ASSISTANT' })).toMatch('ADMIN_LINE_USER_IDS')
    })

    it('沒核准的會員不能設為助手或管理員', () => {
        expect(checkMemberUpdate(admin, member({ status: 'PENDING' }), { role: 'ASSISTANT' })).toMatch('請先核准')
        expect(checkMemberUpdate(admin, member({ status: 'PENDING' }), { role: 'ASSISTANT', status: 'APPROVED' })).toBeNull()
    })

    it('角色值錯誤', () => {
        expect(checkMemberUpdate(admin, member(), { role: 'OWNER' })).toBe('角色值錯誤')
    })
})

describe('checkMemberUpdate：狀態與暱稱', () => {
    it('助手只能核准待審核的會員', () => {
        expect(checkMemberUpdate(assistant, member({ status: 'PENDING' }), { status: 'APPROVED' })).toBeNull()
        expect(checkMemberUpdate(assistant, member(), { status: 'DISABLED' })).toMatch('助手只能核准')
        expect(checkMemberUpdate(assistant, member({ status: 'DISABLED' }), { status: 'APPROVED' })).toMatch('助手只能核准')
    })

    it('助手可以改暱稱', () => {
        expect(checkMemberUpdate(assistant, member(), { groupNickname: '小明' })).toBeNull()
    })

    it('不能停用自己', () => {
        expect(checkMemberUpdate(admin, member({ id: 'admin', role: 'ADMIN' }), { status: 'DISABLED' })).toBe('不能停用自己的帳號')
    })

    it('停用管理員或助手前要先改回一般會員', () => {
        expect(checkMemberUpdate(admin, member({ role: 'ASSISTANT' }), { status: 'DISABLED' })).toMatch('請先改回一般會員')
        expect(checkMemberUpdate(admin, member({ role: 'ASSISTANT' }), { status: 'DISABLED', role: 'PLAYER' })).toBeNull()
        expect(checkMemberUpdate(admin, member(), { status: 'DISABLED' })).toBeNull()
    })

    it('管理員或助手也不能改回待審核（不然助手核准時會帶著角色回來）', () => {
        expect(checkMemberUpdate(admin, member({ role: 'ADMIN' }), { status: 'PENDING' })).toMatch('請先改回一般會員')
        expect(checkMemberUpdate(admin, member({ role: 'ASSISTANT' }), { status: 'PENDING', role: 'PLAYER' })).toBeNull()
    })

    it('助手不能核准角色是管理員 / 助手的待審核帳號（例如舊資料）', () => {
        expect(checkMemberUpdate(assistant, member({ role: 'ADMIN', status: 'PENDING' }), { status: 'APPROVED' })).toMatch('助手只能核准')
        expect(checkMemberUpdate(assistant, member({ role: 'ASSISTANT', status: 'PENDING' }), { status: 'APPROVED' })).toMatch('助手只能核准')
    })
})
