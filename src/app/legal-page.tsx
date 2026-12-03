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
            <header className="bg-emerald-600 text-white p-4 shadow-md">
                <Link href="/" className="text-xs text-emerald-100 hover:underline">← 回到團購大廳</Link>
                <h1 className="text-lg font-bold mt-1">{title}</h1>
            </header>
            <article className="max-w-md mx-auto p-4">
                <div className="bg-white p-5 rounded-xl shadow-sm border border-gray-100 space-y-5 text-sm leading-relaxed [&_h2]:font-bold [&_h2]:text-base [&_h2]:mb-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1">
                    {children}
                    <p className="text-xs text-gray-400 pt-2 border-t border-gray-100">最後更新：{updatedAt}</p>
                </div>
            </article>
        </main>
    )
}
