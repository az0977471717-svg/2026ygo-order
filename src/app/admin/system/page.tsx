'use client'

import AdminHeader from '@/app/admin/_components/admin-header'
import AdminOnly from '@/app/admin/_components/admin-only'
import MaintenanceToggle from '@/app/admin/_components/maintenance-toggle'
import SystemTabs from '@/app/admin/_components/system-tabs'

// 系統維護（只有管理員）：在頁首「系統」分頁底下（system-tabs），跟操作紀錄並列
// - 系統維護：緊急煞車，發現異常、部署新版本、直接修資料時讓玩家暫時無法使用
export default function SystemPage() {
    return (
        <AdminOnly title="🛠️ 系統維護">
            <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
                <AdminHeader title="🛠️ 系統維護" subtitle="整間店的設定，跟個別卡盒無關" backHref="/admin" />
                <div className="max-w-2xl mx-auto p-4 space-y-4">
                    <SystemTabs />
                    <MaintenanceToggle />
                </div>
            </main>
        </AdminOnly>
    )
}
