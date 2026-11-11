import { describe, expect, it } from 'vitest'
import { parseAppendRequestId } from './append-request'

describe('追加開盒送出編號', () => {
    it('接受 UUID', () => {
        expect(parseAppendRequestId('3f2b8c1e-9a4d-4c3e-8f0a-1b2c3d4e5f60')).toBe('3f2b8c1e-9a4d-4c3e-8f0a-1b2c3d4e5f60')
    })

    it('不是字串、太短、太長、含特殊字元都不接受', () => {
        expect(parseAppendRequestId(undefined)).toBeNull()
        expect(parseAppendRequestId(123)).toBeNull()
        expect(parseAppendRequestId('abc')).toBeNull()
        expect(parseAppendRequestId('a'.repeat(65))).toBeNull()
        expect(parseAppendRequestId("abcd1234'; DROP")).toBeNull()
    })
})
