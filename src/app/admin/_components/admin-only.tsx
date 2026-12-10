'use client'

import type { ReactNode } from 'react'
import AdminHeader from './admin-header'
import { useIsAdmin } from './use-role'

// 只有管理員能用的頁面（卡盒設定、新增卡盒）：助手打開網址時顯示說明，不載入頁面內容
// 頁面裡的 API 也只接受管理員（lib/core/roles.ts），這裡只是讓助手看到清楚的說明
export default function AdminOnly({ title, children }: { title: string; children: ReactNode }) {
    const admin = useIsAdmin()
    if (admin === null) return <div className="p-8 text-center text-gray-500">載入中...</div>
    if (admin) return <>{children}</>
    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <AdminHeader title={title} backHref="/admin" />
            <div className="max-w-2xl mx-auto p-4">
                <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 text-center space-y-2">
                    <p className="text-sm font-bold text-slate-700">🔒 只有管理員可以使用這一頁</p>
                    <p className="text-xs text-gray-500">這一步（預購設定、型錄與卡表、公開、結束等）請管理員處理。</p>
                </div>
            </div>
        </main>
    )
}
