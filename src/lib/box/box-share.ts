import { getBoxPhase } from '@/lib/box/box-status'

// 卡盒連結貼到 LINE 群組時的預覽（標題、說明、縮圖）；純函式，卡盒頁的 generateMetadata 使用
// - 還沒開放的卡盒回 null：維持全站通用預覽，不洩漏盒名
// - 縮圖只用存在本站 R2 的卡圖（官網連結、外部圖床的圖不用），沒有就用預設圖
// - 時間用快取當下的時間判斷（cachedAt），和卡盒頁預先渲染的畫面一致

export const SITE_TITLE = '遊戲王群組預購'
export const SITE_DESCRIPTION = '遊戲王卡片群組預購與號碼牌系統'
export const DEFAULT_OG_IMAGE = '/og-default.png'

type ShareBox = {
    code: string
    name: string
    status: string
    openAt: string
    closeAt: string
    allocatedAt: string | null
    leftoverClosedAt: string | null
    shopOpenAt?: string | null // 群內現貨公布時間（卡表快取帶的；預購結束後看群內現貨）
    cachedAt: string
    cards: { imageUrl: string | null }[]
}

// 台灣時間「12/25（四）21:00」
function formatTaipei(iso: string) {
    const parts = new Intl.DateTimeFormat('zh-TW', {
        timeZone: 'Asia/Taipei',
        month: 'numeric',
        day: 'numeric',
        weekday: 'narrow',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).formatToParts(new Date(iso))
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
    return `${get('month')}/${get('day')}（${get('weekday')}）${get('hour')}:${get('minute')}`
}

export function boxShareInfo(box: ShareBox, r2PublicBase: string | undefined) {
    const phase = getBoxPhase(box, new Date(box.cachedAt))
    if (phase === 'NOT_YET') return null
    const title = `${box.name}（${box.code}）｜${SITE_TITLE}`
    const description =
        phase === 'OPEN'
            ? `預購中，${formatTaipei(box.closeAt)} 截單，點進來選卡`
            : phase === 'CLOSED'
              ? '已截單，店長配卡中，公布後可以看配到的卡'
              : phase === 'LEFTOVER'
                ? '現貨販售中（先搶先得），點進來選卡'
                : box.allocatedAt
                  ? '配卡已公布，點進來看這盒的卡表'
                  : '點進來看這盒的卡表'
    const base = r2PublicBase ? `${r2PublicBase.replace(/\/+$/, '')}/` : null
    const image = (base && box.cards.find((c) => c.imageUrl?.startsWith(base))?.imageUrl) || DEFAULT_OG_IMAGE
    return { title, description, image }
}
