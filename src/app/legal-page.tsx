import Link from 'next/link'

// 隱私權政策 / 使用條款共用的版面
export default function LegalPage({
    title,
    updatedAt,
    children,
}: {
    title: string
    updatedAt: string
    children: React.ReactNode
}) {
    return (
        <main className="min-h-screen bg-gray-100 pb-12 text-gray-800">
            <header className="bg-white border-b border-gray-200 sticky top-0 z-10">
                <div className="max-w-md mx-auto px-4 py-3 flex items-center justify-between gap-2">
                    <h1 className="text-lg font-black text-gray-800">{title}</h1>
                    <Link href="/" className="shrink-0 text-xs font-bold text-emerald-700 border border-emerald-200 bg-emerald-50 px-3 py-1.5 rounded-lg">
                        ← 回到大廳
                    </Link>
                </div>
            </header>
            <article className="max-w-md mx-auto p-4 space-y-4">
                <div className="bg-white p-5 rounded-xl shadow-sm border border-gray-100 space-y-5 text-sm leading-relaxed [&_h2]:font-bold [&_h2]:text-base [&_h2]:mb-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1">
                    {children}
                    <p className="text-xs text-gray-500 pt-2 border-t border-gray-100">最後更新：{updatedAt}</p>
                </div>
                <div className="text-center">
                    <Link href="/" className="inline-block bg-white border border-gray-300 text-gray-700 px-5 py-2.5 rounded-xl font-bold text-sm shadow-sm">
                        ← 回到團購大廳
                    </Link>
                </div>
            </article>
        </main>
    )
}
