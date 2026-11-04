import { Suspense } from 'react'
import Settings from './settings'

// 讀取 params 的 Client Component 必須包在 Suspense 內（同 /box/[code]）
export default function SettingsPage() {
    return (
        <Suspense fallback={<div className="p-8 text-center text-gray-500">載入卡盒設定中...</div>}>
            <Settings />
        </Suspense>
    )
}
