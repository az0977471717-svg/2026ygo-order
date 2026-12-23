import type { AppendMode } from './use-append-mode'
import { LOST_HINT } from './opening-rules'

// 開盒配卡頁底部操作列
// - 已結束：不顯示操作列
// - 追加模式：取消追加 / 儲存追加
// - 一般模式：儲存張數；未公開或已有人結帳不顯示可點擊的公布按鈕；公布後調低張數的原因由獨立彈窗填寫（不受 typing-hidden 影響）

export default function BottomBar({
    append,
    decreasedCount,
    loweredCount = 0,
    saving,
    dirty,
    dirtyCount = 0,
    invalid = false,
    isDraft,
    isPublished,
    isArchived,
    checkedOutCount,
    canPublish,
    onSave,
    onPublish,
}: {
    append: AppendMode
    decreasedCount: number
    loweredCount?: number // 公布後調低開出張數的品項數（不管有沒有人排隊）：提醒剩卡壞了要到庫存扣減
    saving: boolean
    dirty: boolean
    dirtyCount?: number // 改了幾項還沒存（含按「✓ 正確」的），顯示在儲存鈕上
    invalid?: boolean // 有開出張數格式不對（負數、小數、超過 999）：不能儲存 / 公布
    isDraft: boolean
    isPublished: boolean
    isArchived: boolean
    checkedOutCount: number
    canPublish: boolean // 已截單（沒人訂購也能公布：開出的卡全部算庫存）
    onSave: () => void
    onPublish: () => void
}) {
    if (isArchived) return null

    const republishLocked = isPublished && checkedOutCount > 0

    return (
        <div className="fixed bottom-0 inset-x-0 bg-white border-t shadow-lg p-3 typing-hidden">
            {loweredCount > 0 && !append.active && <p className="max-w-md mx-auto mb-1 text-xs text-slate-600 text-center">{LOST_HINT}</p>}
            {decreasedCount > 0 && !append.active && (
                <p className="max-w-md mx-auto mb-2 text-xs font-bold text-amber-800 text-center">
                    ⚠️ 調低的品項中有 {decreasedCount} 項有群友在排隊，按儲存後會請你填寫原因
                </p>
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
                        disabled={saving || !dirty || invalid}
                        className="flex-1 bg-slate-200 text-slate-800 py-3 rounded-lg font-bold text-sm disabled:opacity-50"
                    >
                        {saving ? '處理中...' : invalid ? '開出張數格式錯誤' : dirtyCount > 0 ? `💾 儲存張數（${dirtyCount} 項）` : '💾 儲存張數'}
                    </button>
                    {!isDraft && !republishLocked && (
                        <button
                            onClick={onPublish}
                            disabled={saving || !canPublish || invalid}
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
