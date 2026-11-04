import type { Metadata } from 'next'
import type { ReactNode } from 'react'

// 分卡分組連結：免登入的唯讀頁，不讓搜尋引擎收錄
export const metadata: Metadata = {
    title: '分卡清單',
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
}

export default function PickLayout({ children }: { children: ReactNode }) {
    return children
}
