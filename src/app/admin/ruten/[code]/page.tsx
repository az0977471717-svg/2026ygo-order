import { Suspense } from 'react'
import RutenGate from './ruten-gate'

// 讀取 params 的 Client Component 必須包在 Suspense 內（同 /box/[code]）；先由 ruten-gate 決定看哪一種露天
export default function RutenPage() {
    return (
        <Suspense fallback={<div className="p-8 text-center text-gray-500">載入剩卡中...</div>}>
            <RutenGate />
        </Suspense>
    )
}
