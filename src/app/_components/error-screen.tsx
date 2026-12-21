import type { ReactNode } from 'react'

// 找不到頁面 / 發生錯誤時的畫面（not-found、error、global-error 共用）
// 群友端顏色靠改寫 Tailwind 顏色變數（lib/core/player-theme），這裡只用一般的 gray / emerald，不寫死色碼
export default function ErrorScreen({ icon, title, children, actions }: { icon: string; title: string; children: ReactNode; actions: ReactNode }) {
    return (
        <main className="min-h-screen flex-1 bg-gray-100 text-gray-800 flex items-center justify-center p-6">
            <div className="max-w-sm w-full bg-white rounded-2xl shadow-sm p-6 text-center space-y-3">
                <p className="text-4xl" aria-hidden>
                    {icon}
                </p>
                <h1 className="text-lg font-bold">{title}</h1>
                <div className="text-sm text-gray-600 space-y-1">{children}</div>
                <div className="flex flex-wrap justify-center gap-2 pt-1">{actions}</div>
            </div>
        </main>
    )
}

export const primaryButton = 'bg-emerald-600 text-white px-4 py-2 rounded-lg text-sm font-bold'
export const secondaryButton = 'bg-white text-gray-700 border border-gray-300 px-4 py-2 rounded-lg text-sm font-bold'
