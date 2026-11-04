import { Suspense } from 'react'
import Returns from './returns'

// 讀取 params 的 Client Component 必須包在 Suspense 內（同 /box/[code]）
export default function ReturnsPage() {
    return (
        <Suspense fallback={<div className="p-8 text-center text-gray-500">載入退卡申請中...</div>}>
            <Returns />
        </Suspense>
    )
}
