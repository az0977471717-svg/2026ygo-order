'use client'

import { useState } from 'react'
import { rutenSearchUrl } from '@/lib/ruten/ruten'

// 填價格時參考露天行情：「🔍 露天」在新分頁開啟露天搜尋（用卡號、價格由低到高），
// 「📋」複製卡號，露天搜尋結果不準時可以自己換關鍵字搜尋
// 用在定價與費用頁、露天上架頁的每個品項

// 複製：優先用 Clipboard API；不支援時（例如非 https、部分內建瀏覽器）改用選取文字複製
async function copyText(text: string) {
    try {
        await navigator.clipboard.writeText(text)
        return true
    } catch {
        const el = document.createElement('textarea')
        el.value = text
        el.setAttribute('readonly', '')
        el.style.position = 'fixed'
        el.style.opacity = '0'
        document.body.appendChild(el)
        el.select()
        const ok = document.execCommand('copy')
        el.remove()
        return ok
    }
}

export default function RutenLookup({ cardNumber }: { cardNumber: string }) {
    const [copied, setCopied] = useState(false)

    const copy = async () => {
        if (!(await copyText(cardNumber))) {
            alert(`複製失敗，請手動複製：${cardNumber}`)
            return
        }
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1500)
    }

    return (
        <span className="inline-flex items-center gap-1 shrink-0">
            <a
                href={rutenSearchUrl(cardNumber)}
                target="_blank"
                rel="noopener noreferrer"
                title={`在露天搜尋 ${cardNumber}（價格由低到高）`}
                className="text-[10px] text-orange-700 bg-orange-50 border border-orange-200 px-1.5 py-0.5 rounded hover:bg-orange-100"
            >
                🔍 露天
            </a>
            <button
                type="button"
                onClick={copy}
                title={`複製卡號 ${cardNumber}`}
                aria-label={`複製卡號 ${cardNumber}`}
                className="text-[10px] text-slate-600 bg-slate-50 border border-slate-200 px-1.5 py-0.5 rounded hover:bg-slate-100"
            >
                {copied ? '已複製' : '📋'}
            </button>
        </span>
    )
}
