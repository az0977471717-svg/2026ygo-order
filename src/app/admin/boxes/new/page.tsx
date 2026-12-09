'use client'

import AdminOnly from '@/app/admin/_components/admin-only'
import Wizard from './wizard'

// 新增卡盒（選卡盒精靈）：只有管理員能用，助手打開時顯示說明；流程見 wizard.tsx
export default function NewSalePage() {
    return (
        <AdminOnly title="＋ 新增卡盒">
            <Wizard />
        </AdminOnly>
    )
}
