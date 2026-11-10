// 玩家顯示名稱：有群組暱稱用暱稱，沒有用 LINE 名稱
// 前台與後台共用；此檔不可 import prisma，因為瀏覽器端也會使用
export function displayName(user: { groupNickname: string | null; lineDisplayName: string }) {
    return user.groupNickname || user.lineDisplayName
}

// 伺服器端查詢出來的使用者：暱稱記在這家店的成員資料（memberships 已依店家篩選，見 lib/core/shop 的 userNameSelect）
export function memberDisplayName(user: { lineDisplayName: string; memberships: { groupNickname: string | null }[] }) {
    return user.memberships[0]?.groupNickname || user.lineDisplayName
}

// 卡片顯示名稱：有中文名用中文名，沒有用日文名（name 是日文官方名稱）
export function cardName(card: { name: string; nameZh?: string | null }) {
    return card.nameZh || card.name
}

// 搜尋卡名時同時比對中文名與日文名（已轉小寫）
export function cardNameMatches(card: { name: string; nameZh?: string | null; nameJp?: string | null }, keyword: string) {
    const kw = keyword.toLowerCase()
    return [card.name, card.nameZh, card.nameJp].some((n) => !!n && n.toLowerCase().includes(kw))
}
