import { prisma } from '@/lib/prisma'

// 告訴 Next.js 這個頁面是動態渲染，不要在編譯時預先靜態打包
export const dynamic = 'force-dynamic'

export default async function Home() {
    // 抓出 1307 盒及其底下的卡片與 SKU
    const box = await prisma.box.findUnique({
        where: { code: '1307' },
        include: {
            cards: {
                include: { skus: true },
            },
        },
    })

    // 抓出測試玩家的訂單與號碼牌
    const orders = await prisma.order.findMany({
        include: {
            tickets: {
                include: { sku: { include: { card: true } } },
            },
        },
    })

    return (
        <main className="min-h-screen bg-gray-50 pb-12 text-gray-800">
            {/* 頂部 Header */}
            <header className="bg-emerald-600 text-white p-4 shadow-md sticky top-0 z-10">
                <h1 className="text-lg font-bold">🃏 卡片預購系統 (SA 雛型)</h1>
                <p className="text-xs text-emerald-100">群組預購與號碼牌分配測試</p>
            </header>

            <div className="max-w-md mx-auto p-4 space-y-6">
                {/* 尚未塞入測試資料時的提示 */}
                {!box ? (
                    <div className="bg-white p-6 rounded-xl shadow-sm text-center space-y-4">
                        <p className="text-sm text-gray-600">目前資料庫還沒有預購盒資料。</p>
                        <a
                            href="/api/seed"
                            target="_blank"
                            className="inline-block bg-emerald-600 text-white px-4 py-2 rounded-lg font-medium text-sm hover:bg-emerald-700"
                        >
                            🚀 點此一鍵初始化測試資料
                        </a>
                    </div>
                ) : (
                    <>
                        {/* 盒資訊卡片 */}
                        <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100">
                            <div className="flex justify-between items-center">
                                <span className="bg-emerald-100 text-emerald-800 text-xs font-semibold px-2.5 py-0.5 rounded">
                                  進行中
                                </span>
                                <span className="text-xs text-gray-500">截單：10/30 23:59</span>
                            </div>
                            <h2 className="text-xl font-bold mt-2">{box.name} ({box.code})</h2>
                            <p className="text-xs text-gray-500 mt-1">單價於結算時依露天最低價填入，採先搶先贏號碼牌制。</p>
                        </div>

                        {/* 卡表與下單區 */}
                        <div className="space-y-4">
                            <h3 className="font-bold text-gray-700">📦 開放預購卡表</h3>
                            {box.cards.map((card) => (
                                <div key={card.id} className="bg-white p-4 rounded-xl shadow-sm flex gap-4 items-center">
                                    <img src={card.imageUrl || ''} alt={card.name} className="w-16 h-22 object-cover rounded bg-gray-100" />
                                    <div className="flex-1">
                                        <div className="text-xs text-gray-400">{card.cardNumber}</div>
                                        <div className="font-bold">{card.name}</div>
                                        <div className="flex flex-wrap gap-1 mt-2">
                                            {card.skus.map((sku) => (
                                                <span key={sku.id} className="text-xs bg-gray-100 border border-gray-200 px-2 py-1 rounded">
                                                  {sku.rarity}
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>

                        {/* 目前玩家的訂單與號碼牌結果 */}
                        <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 space-y-3">
                            <h3 className="font-bold text-gray-700">🎟️ 我的預購與號碼牌 (LIFO)</h3>
                            {orders.length === 0 ? (
                                <p className="text-xs text-gray-400">目前尚無預購明細。</p>
                            ) : (
                                orders.map((o) => (
                                    <div key={o.id} className="text-xs space-y-2 border-t pt-2">
                                        <div className="font-semibold text-emerald-700">玩家：{o.userId}</div>
                                        {o.tickets.map((t) => (
                                            <div key={t.id} className="flex justify-between bg-gray-50 p-2 rounded">
                                                <span>{t.sku.card.name} ({t.sku.rarity})</span>
                                                <span className="font-bold text-blue-600">號碼牌 #{t.id}</span>
                                            </div>
                                        ))}
                                    </div>
                                ))
                            )}
                        </div>
                    </>
                )}
            </div>
        </main>
    )
}