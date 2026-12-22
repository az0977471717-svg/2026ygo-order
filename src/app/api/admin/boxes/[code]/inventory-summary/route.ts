import { NextResponse } from 'next/server'
import { prisma } from '@/lib/core/prisma'
import { requireStaff } from '@/lib/core/current-user'
import { shopBoxWhere } from '@/lib/core/shop'
import { serverErrorMessage } from '@/lib/core/api-error'
import { loadInventory } from '@/lib/inventory/inventory'
import { available, needsRutenAdjust } from '@/lib/inventory/inventory-math'

// 後台首頁「庫存」卡片的合計（共用池，lib/inventory）：目前剩餘、露天已賣、群內已賣、露天掛，與要去露天調整數量的品項數
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
    try {
        const auth = await requireStaff()
        if ('error' in auth) return auth.error
        const { code } = await params
        const box = await prisma.box.findUnique({ where: await shopBoxWhere(code), select: { id: true } })
        if (!box) return NextResponse.json({ success: false, error: '找不到此卡盒' }, { status: 404 })
        const { items } = await loadInventory(prisma, box.id)
        const summary = { available: 0, sold: 0, shop: 0, listed: 0, adjustItems: 0 }
        for (const i of items.values()) {
            summary.available += Math.max(0, available(i))
            summary.sold += i.sold
            summary.shop += i.shop
            summary.listed += i.listed
            if (needsRutenAdjust(i)) summary.adjustItems += 1
        }
        return NextResponse.json({ success: true, summary })
    } catch (error) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
