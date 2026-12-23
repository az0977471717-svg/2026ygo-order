import Link from 'next/link'
import { useIsAdmin } from '@/app/admin/_components/use-role'

// 開盒配卡頁上方依卡盒狀態的提醒（擇一或多個）：
// - 已結束：唯讀提示
// - 準備中：提醒需先公開預購；若只上露天改從後台「賣這盒 → 上架露天」
// - 未截單：需求還會變，截單後才能公布配卡
// - 已截單、還沒公布：訂單固定（群友不能下單、取消或申請退卡）
// - 已公布：只調剩卡按「儲存張數」即可；前往分卡清單

export default function StatusNotices({
    code,
    closeAt,
    allocatedAt,
    isDraft,
    isClosed,
    isArchived,
    checkedOutCount,
}: {
    code: string
    closeAt: string | null
    allocatedAt: string | null
    isDraft: boolean
    isClosed: boolean
    isArchived: boolean
    checkedOutCount: number
}) {
    // 預購設定只有管理員能進：助手看到的是請管理員公開，不給點不進去的連結
    const admin = useIsAdmin()
    return (
        <>
            {isArchived && (
                <div className="bg-slate-100 border border-slate-300 text-slate-700 text-sm p-3 rounded-lg">
                    <strong>📦 這次單卡預購已結束</strong>
                    <p className="text-xs mt-1">目前為唯讀狀態，不能再修改開出張數或追加開盒。</p>
                </div>
            )}
            {!isArchived && isDraft && (
                <div className="bg-sky-50 border border-sky-200 text-sky-900 text-sm p-3 rounded-lg space-y-2">
                    <p>
                        這盒<strong>還沒公開給群友</strong>（準備中），不能公布配卡。
                        {admin ? '要開團請先到預購設定「公開給玩家」。' : '要開團請管理員到預購設定「公開給玩家」。'}
                    </p>
                    {admin && (
                        <>
                            <p className="text-xs">如果這盒不開團、只想直接上露天，請回後台點這盒的「🛒 露天・庫存」補貨、導出。</p>
                            <Link
                                href={`/admin/settings/${encodeURIComponent(code)}`}
                                className="block w-full text-center bg-sky-600 text-white py-2 rounded-lg font-bold"
                            >
                                ⚙️ 前往預購設定 →
                            </Link>
                        </>
                    )}
                </div>
            )}
            {!isArchived && !isDraft && !isClosed && (
                <div className="bg-amber-50 border border-amber-200 text-amber-800 text-sm p-3 rounded-lg">
                    尚未截單{closeAt && `（${new Date(closeAt).toLocaleString()}）`}，需求張數可能還會變動，截單後才能公布配卡。
                </div>
            )}
            {!isArchived && !isDraft && isClosed && !allocatedAt && (
                <div className="bg-slate-50 border border-slate-300 text-slate-700 text-sm p-3 rounded-lg">
                    <strong>🔒 已截單，訂單不會再變動</strong>
                    <br />
                    群友現在不能下單、取消或申請退卡，照畫面分卡就好。公布配卡後開放退卡申請；定版後可到「露天・庫存」開群內現貨。
                </div>
            )}
            {allocatedAt && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm p-3 rounded-lg space-y-2">
                    <p>已於 {new Date(allocatedAt).toLocaleString()} 公布配卡結果。</p>
                    {!isArchived && (
                        <p className="text-xs">
                            {checkedOutCount > 0
                                ? `已有 ${checkedOutCount} 位群友結帳，不能重新公布；調整張數直接按「儲存張數」即可（只用來更正數錯；調低的卡如果還有群友在排隊，會請你填原因）。`
                                : '調整開出張數按「儲存張數」即可（只用來更正數錯；剩卡壞了或遺失請到「露天・庫存」扣減）；要重新分配配到的卡才需要「重新公布」。調低的卡如果還有群友在排隊，會請你填原因，他們會在「我的訂單」看到。'}
                        </p>
                    )}
                    <Link href={`/admin/orders/${encodeURIComponent(code)}`} className="block text-center bg-emerald-600 text-white py-2 rounded-lg font-bold">
                        📋 前往分卡清單 →
                    </Link>
                </div>
            )}
        </>
    )
}
