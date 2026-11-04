// 玩家顯示名稱：有群組暱稱用暱稱，沒有用 LINE 名稱
// 前台與後台共用；此檔不可 import prisma，因為瀏覽器端也會使用
export function displayName(user: { groupNickname: string | null; lineDisplayName: string }) {
    return user.groupNickname || user.lineDisplayName
}
