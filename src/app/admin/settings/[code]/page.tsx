import { Suspense } from 'react'
import Settings from './settings'
import AdminOnly from '@/app/admin/_components/admin-only'

// 讀取 params 的 Client Component 必須包在 Suspense 內（同 /box/[code]）
// 只有管理員能用：助手打開時顯示說明（AdminOnly）
export default function SettingsPage() {
    return (
        <Suspense fallback={<div className="p-8 text-center text-gray-500">載入卡盒設定中...</div>}>
            <AdminOnly title="🗂️ 卡盒設定">
                <Settings />
            </AdminOnly>
        </Suspense>
    )
}
