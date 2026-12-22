import { Suspense } from 'react'
import RutenExport from './ruten-export'

// 讀取 params 的 Client Component 必須包在 Suspense 內（同 /box/[code]）；露天・庫存一盒一頁，帶 ?sale= 是已結束的舊露天上架（唯讀）
export default function RutenPage() {
    return (
        <Suspense fallback={<div className="p-8 text-center text-gray-500">載入中...</div>}>
            <RutenExport />
        </Suspense>
    )
}
