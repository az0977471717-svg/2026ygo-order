import { Suspense } from 'react'
import Opening from './opening'

// 讀取 params 的 Client Component 必須包在 Suspense 內（同 /box/[code]）
export default function OpeningPage() {
    return (
        <Suspense fallback={<div className="p-8 text-center text-gray-500">載入開盒資料中...</div>}>
            <Opening />
        </Suspense>
    )
}
