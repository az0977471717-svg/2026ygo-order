import type { AppendMode } from './use-append-mode'
import { LOST_HINT } from './opening-rules'

// 開盒配卡頁底部操作列（漸進承諾，防邊點卡邊誤點公布）
// - 已結束：不顯示操作列
// - 追加模式：左「取消追加」/ 右「儲存追加」
// - 一般模式：
//   1. 有未存修改或格式錯誤時：聚焦唯一主鈕「💾 儲存草稿 / 儲存張數」（深灰實心，群友還看不到），不放亮綠公布鈕干擾
//   2. 全部存檔完畢且可公布時：切換為唯一亮綠主鈕「📢 公布配卡給群友」（或「🔄 重新公布配卡」）
//   3. 草稿或已有人結帳且沒有未存修改時：隱藏底部列，減少畫面干擾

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
    dirtyCount?: number // 改了幾項還沒存（含按「✓ 正確」的），顯示在狀態列上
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
    const showPublishBar = !isDraft && !republishLocked

    // 一般模式：沒有未存修改、且這頁不能公布（草稿或已有人結帳）時不用佔住底部空間
    if (!append.active && !dirty && !invalid && !showPublishBar) return null

    return (
        <div className="fixed bottom-0 inset-x-0 z-10 bg-white border-t shadow-lg px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] typing-hidden">
            {loweredCount > 0 && !append.active && <p className="max-w-2xl mx-auto mb-1 text-xs text-slate-600 text-center">{LOST_HINT}</p>}
            {decreasedCount > 0 && !append.active && (
                <p className="max-w-2xl mx-auto mb-2 text-xs font-bold text-amber-800 text-center">
                    ⚠️ 調低的品項中有 {decreasedCount} 項有群友在排隊，按儲存後會請你填寫原因
                </p>
            )}
            {append.active ? (
                <div className="max-w-2xl mx-auto flex items-center justify-between gap-3">
                    <button
                        type="button"
                        onClick={append.exit}
                        disabled={saving}
                        className="border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 px-4 py-2.5 rounded-lg font-bold text-sm disabled:opacity-50"
                    >
                        取消追加
                    </button>
                    <button
                        type="button"
                        onClick={append.save}
                        disabled={saving || append.invalid || append.itemCount === 0}
                        className="flex-1 max-w-xs bg-sky-600 hover:bg-sky-700 text-white py-2.5 px-4 rounded-lg font-bold text-sm disabled:opacity-50"
                    >
                        {saving ? '處理中...' : append.invalid ? '追加張數格式錯誤' : `💾 儲存追加（${append.itemCount} 項 +${append.total}）`}
                    </button>
                </div>
            ) : dirty || invalid ? (
                <div className="max-w-2xl mx-auto flex items-center justify-between gap-3">
                    <div className="min-w-0">
                        {invalid ? (
                            <p className="text-xs font-bold text-red-700">開出張數格式錯誤（請填 0～999 整數）</p>
                        ) : (
                            <>
                                <p className="text-xs font-bold text-slate-800">
                                    {dirtyCount > 0 ? `有 ${dirtyCount} 項尚未存檔` : '有修改尚未存檔'}
                                </p>
                                <p className="text-[11px] text-slate-500">
                                    {isPublished ? '儲存後才會更新配卡與庫存' : '僅存後台草稿，群友還看不到'}
                                </p>
                            </>
                        )}
                    </div>
                    <button
                        type="button"
                        onClick={onSave}
                        disabled={saving || !dirty || invalid}
                        className="shrink-0 bg-slate-800 hover:bg-slate-900 text-white px-5 py-2.5 rounded-lg font-bold text-sm disabled:opacity-40"
                    >
                        {saving ? '儲存中...' : isPublished ? '💾 儲存張數' : '💾 儲存草稿'}
                    </button>
                </div>
            ) : (
                <div className="max-w-2xl mx-auto flex items-center justify-between gap-3">
                    <div className="min-w-0">
                        <p className="text-xs font-bold text-emerald-700">✓ 張數已全部存檔</p>
                        <p className="text-[11px] text-slate-500">
                            {!canPublish
                                ? '截單後才能公布配卡給群友'
                                : isPublished
                                  ? '若需依目前張數重算，可重新公布'
                                  : '確認無誤後即可公布給群友'}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onPublish}
                        disabled={saving || !canPublish}
                        className="shrink-0 bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2.5 rounded-lg font-bold text-sm disabled:opacity-40"
                    >
                        {saving ? '處理中...' : isPublished ? '🔄 重新公布配卡' : '📢 公布配卡給群友'}
                    </button>
                </div>
            )}
        </div>
    )
}
