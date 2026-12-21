import type { MetadataRoute } from 'next'

// /robots.txt：只讓搜尋引擎收錄大廳、卡盒頁與說明頁；後台、API、我的訂單、分卡連結、測試登入、維護頁都不收錄
// （後台與 API 本來就要登入；這裡只是不讓它們出現在搜尋結果。LINE 分享預覽不看 robots.txt，不受影響）
export default function robots(): MetadataRoute.Robots {
    return {
        rules: {
            userAgent: '*',
            allow: '/',
            disallow: ['/admin', '/api/', '/orders', '/pick/', '/test-login', '/maintenance'],
        },
    }
}
