import 'server-only'

import * as Sentry from '@sentry/nextjs'
import { Prisma } from '@/generated/prisma/client'
import { unstable_rethrow } from 'next/navigation'
import { UserFacingError } from '@/lib/core/user-facing-error'
import { scheduleErrorAlert } from '@/lib/core/alert'

// API 發生非預期錯誤時給使用者看的訊息（只在伺服器端使用）
// - 資料庫逾時、連不上、同時操作衝突：換成看得懂的說明，並附上代碼方便查 Vercel log
// - 其他資料庫錯誤：不直接顯示 Prisma 的原始訊息（又長又看不懂），只顯示代碼
// - 寫給使用者看的錯誤（UserFacingError，商業規則錯誤都是）：照原本的訊息
// - 其他錯誤：正式環境只回通用提示，本機開發照原本的訊息
// 原始錯誤一律印到伺服器 log（Vercel → Logs）
const RETRY = '請重新整理確認結果後再試一次'

const PRISMA_MESSAGES: Record<string, string> = {
    // 交易執行太久被關閉（預設 5 秒），或等候開始交易逾時
    P2028: `處理時間太久，被資料庫中斷（交易逾時），這次操作沒有完成。${RETRY}`,
    // 連線池滿了，等不到連線
    P2024: `資料庫忙碌中，等候連線逾時，這次操作沒有完成。${RETRY}`,
    // 查詢逾時
    P1008: `資料庫回應逾時，這次操作沒有完成。${RETRY}`,
    // 同時有其他操作改到同一筆資料（寫入衝突或死結）
    P2034: `剛好有其他操作同時修改同一筆資料，這次操作沒有完成。${RETRY}`,
}

// 連不上資料庫（資料庫休眠喚醒中、網路問題、連線被中斷）
const CONNECT_CODES = new Set(['P1001', 'P1002', 'P1017'])
const CONNECT_MESSAGE = `暫時連不上資料庫（可能正在喚醒或網路不穩），請稍等幾秒後${RETRY}`

// 未預期錯誤同步回報 Sentry（30 天留存與 Source Map 還原）與 Discord Webhook（各自依環境變數獨立開關）
function reportUnexpectedApiError(error: unknown, code?: string) {
    Sentry.captureException(error, {
        tags: { source: 'api', ...(code ? { error_code: code } : {}) },
    })
    scheduleErrorAlert({ source: 'API', error, code })
}

export function serverErrorMessage(error: unknown): string {
    // Next.js 內部用的錯誤（例如預先產生頁面時讀 cookies 而中止）要交還給 Next.js 處理，不當成一般錯誤印出或回傳
    unstable_rethrow(error)
    console.error(error)

    // 寫給使用者看的錯誤（商業規則錯誤）照原文回傳，不視為系統故障、不發告警
    if (error instanceof UserFacingError) return error.message

    // 應用端查詢逾時（lib/core/prisma query_timeout）：node-pg 的訊息是 Query read timeout，可能被 Prisma 包一層
    if (error instanceof Error && /Query read timeout/i.test(error.message)) {
        reportUnexpectedApiError(error, 'P1008')
        return PRISMA_MESSAGES.P1008
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
        reportUnexpectedApiError(error, error.code)
        if (PRISMA_MESSAGES[error.code]) return `${PRISMA_MESSAGES[error.code]}（代碼 ${error.code}）`
        if (CONNECT_CODES.has(error.code)) return `${CONNECT_MESSAGE}（代碼 ${error.code}）`
        return `資料庫發生錯誤（代碼 ${error.code}）。${RETRY}，若持續發生請截圖給店長`
    }
    if (error instanceof Prisma.PrismaClientInitializationError) {
        reportUnexpectedApiError(error, error.errorCode ?? 'INIT')
        return `${CONNECT_MESSAGE}（代碼 ${error.errorCode ?? '連線失敗'}）`
    }
    if (error instanceof Prisma.PrismaClientUnknownRequestError || error instanceof Prisma.PrismaClientRustPanicError) {
        reportUnexpectedApiError(error, 'PRISMA_UNKNOWN')
        return `資料庫發生未預期的錯誤。${RETRY}，若持續發生請截圖給店長`
    }
    if (error instanceof Prisma.PrismaClientValidationError) {
        reportUnexpectedApiError(error, 'PRISMA_VALIDATION')
        return '送出的資料格式有誤，請重新整理後再試，若持續發生請截圖給店長'
    }
    // 其他非預期錯誤：同步回報 Sentry 與背景發即時通知；正式環境不回原文（可能含內部設定或主機資訊），本機開發照原文方便除錯
    reportUnexpectedApiError(error)
    if (process.env.NODE_ENV === 'production') return `系統發生錯誤，這次操作沒有完成。${RETRY}，若持續發生請截圖給店長`
    return error instanceof Error ? error.message : String(error)
}
