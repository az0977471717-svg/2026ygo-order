'use client'

import { OFFICIAL_PRODUCTS_URL, parseOfficialUrl } from '@/lib/box/official-url'

// 卡盒的官方商品頁網址欄位（新增卡盒、卡盒設定共用）
// 預購時卡盒還沒發售，官方資料庫查不到新卡；官方商品頁會陸續公開卡圖，填了之後群友的卡盒頁會出現「官方卡圖」連結
// 只接受 yugioh-card.com（規則見 lib/box/official-url），格式不對時即時提示；伺服器儲存時會再檢查一次
export default function OfficialUrlField({ value, onChange, className }: { value: string; onChange: (v: string) => void; className: string }) {
    const parsed = parseOfficialUrl(value)
    return (
        <label className="space-y-1 sm:col-span-2 block">
            <span>官方商品頁網址（選填）</span>
            <div className="flex gap-2">
                <input
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    placeholder={`${OFFICIAL_PRODUCTS_URL}paso/`}
                    inputMode="url"
                    className={`${className} flex-1 min-w-0`}
                />
                {parsed.ok && parsed.url && (
                    <a
                        href={parsed.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0 self-center text-[11px] text-sky-700 underline"
                    >
                        開啟確認
                    </a>
                )}
            </div>
            {!parsed.ok ? (
                <span className="block text-[11px] text-amber-700">{parsed.error}</span>
            ) : (
                <span className="block text-[11px] text-gray-500">
                    預購時新卡在官方資料庫還查不到，官方商品頁會陸續公開卡圖。到{' '}
                    <a href={OFFICIAL_PRODUCTS_URL} target="_blank" rel="noopener noreferrer" className="text-sky-700 underline">
                        官方商品一覽
                    </a>{' '}
                    點進這盒的頁面、複製網址貼上，群友的卡盒頁就會出現「看官方卡圖」連結。
                </span>
            )}
        </label>
    )
}
