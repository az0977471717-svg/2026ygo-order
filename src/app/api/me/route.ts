import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/core/current-user'
import { serverErrorMessage } from '@/lib/core/api-error'

// 前端用來判斷登入狀態：未登入時 user 為 null
export async function GET() {
    try {
        const user = await getCurrentUser()
        return NextResponse.json({
            success: true,
            user: user && {
                id: user.id,
                lineUserId: user.lineUserId,
                lineDisplayName: user.lineDisplayName,
                groupNickname: user.groupNickname,
                role: user.role,
                status: user.status,
            },
        })
    } catch (error: any) {
        return NextResponse.json({ success: false, error: serverErrorMessage(error) }, { status: 500 })
    }
}
