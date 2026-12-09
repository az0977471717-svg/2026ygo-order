import type { SkuRow } from '@/app/admin/_components/sku-rows'
import type { AppendMode } from './use-append-mode'

// 開盒配卡頁底部操作列
// - 公布後調低開出張數：上方多一格原因（必填，受影響的群友看得到），沒填不能儲存 / 公布
// - 追加模式：取消追加 / 儲存追加
// - 一般模式：儲存張數，加上「公布配卡 / 重新公布」（準備中的卡盒改成前往露天）

export default function BottomBar({
    append,
    decreased,
    reason,
    onReasonChange,
    saving,
    dirty,
    isDraft,
    isPublished,
    canPublish,
    onSave,
    onPublish,
    onGoRuten,
}: {
    append: AppendMode
    decreased: SkuRow[] // 公布後調低開出張數的品項（有就要填原因）
    reason: string
    onReasonChange: (reason: string) => void
    saving: boolean
    dirty: boolean
    isDraft: boolean
    isPublished: boolean
    canPublish: boolean // 已截單（沒人訂購也能公布：開出的卡全部算剩卡）
    onSave: () => void
    onPublish: () => void
    onGoRuten: () => void
}) {
    const reasonMissing = decreased.length > 0 && !reason.trim()

    return (
        <div className="fixed bottom-0 inset-x-0 bg-white border-t shadow-lg p-3 typing-hidden">
            {decreased.length > 0 && (
                <div className="max-w-md mx-auto mb-2 space-y-1">
                    <label className="block text-xs font-bold text-amber-800">
                        調低開出張數的原因（必填，這張卡有沒配到的群友看得到）：
                        {decreased.map((r) => `${r.cardNumber} ${r.rarity}`).join('、')}
                    </label>
                    <input
                        value={reason}
                        onChange={(e) => onReasonChange(e.target.value)}
                        maxLength={200}
                        placeholder="例：剩卡已於面交售出、張數填錯更正"
                        className={`w-full text-sm border rounded-lg px-3 py-2 ${reasonMissing ? 'border-amber-400 bg-amber-50' : 'bg-gray-50'}`}
                    />
                </div>
            )}
            {append.active ? (
                <div className="max-w-md mx-auto flex gap-2">
                    <button
                        onClick={append.exit}
                        disabled={saving}
                        className="flex-1 bg-slate-200 text-slate-800 py-3 rounded-lg font-bold text-sm disabled:opacity-50"
                    >
                        取消追加
                    </button>
                    <button
                        onClick={append.save}
                        disabled={saving || append.invalid || append.itemCount === 0}
                        className="flex-1 bg-sky-600 text-white py-3 rounded-lg font-bold text-sm disabled:opacity-50"
                    >
                        {saving ? '處理中...' : append.invalid ? '追加張數格式錯誤' : `💾 儲存追加（${append.itemCount} 項 +${append.total}）`}
                    </button>
                </div>
            ) : (
                <div className="max-w-md mx-auto flex gap-2">
                    <button
                        onClick={onSave}
                        disabled={saving || !dirty || reasonMissing}
                        className="flex-1 bg-slate-200 text-slate-800 py-3 rounded-lg font-bold text-sm disabled:opacity-50"
                    >
                        {saving ? '處理中...' : '💾 儲存張數'}
                    </button>
                    {isDraft ? (
                        <button
                            onClick={onGoRuten}
                            disabled={saving}
                            className="flex-1 text-center bg-sky-600 text-white py-3 rounded-lg font-bold text-sm disabled:opacity-50"
                        >
                            {dirty ? '💾 儲存並前往露天' : '🛒 露天上架'}
                        </button>
                    ) : (
                        <button
                            onClick={onPublish}
                            disabled={saving || !canPublish || reasonMissing}
                            className="flex-1 bg-emerald-600 text-white py-3 rounded-lg font-bold text-sm disabled:opacity-50"
                        >
                            {isPublished ? '🔄 重新公布' : '📢 公布配卡'}
                        </button>
                    )}
                </div>
            )}
        </div>
    )
}
