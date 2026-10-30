import { prisma } from '@/lib/prisma'

// 尚未串接 LINE Login，暫時固定使用 seed 建立的測試玩家
// 之後串接登入時，只需改這個檔案：從 session / cookie 取得真正的 lineUserId
export const TEST_LINE_USER_ID = 'test_line_user_danny'

export async function getCurrentUser() {
    return prisma.user.findUnique({
        where: { lineUserId: TEST_LINE_USER_ID },
    })
}
