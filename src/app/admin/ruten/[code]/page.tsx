import { Suspense } from 'react'
import RutenExport from './ruten-export'

// 讀取 params 的 Client Component 必須包在 Suspense 內（同 /box/[code]）
export default function RutenPage() {
    return (
        <Suspense fallback={<div className="p-8 text-center text-gray-500">載入剩卡中...</div>}>
            <RutenExport />
        </Suspense>
    )
}
