// LINE 內建瀏覽器 → 手機預設瀏覽器（Safari / Chrome）
// 在 LINE 裡用，一切回聊天室回訊息就得關掉瀏覽器，選到一半的進度會不見；改用手機瀏覽器就沒這個問題
// - LINE 會在網址帶 openExternalBrowser=1 時改用預設瀏覽器打開（LINE 官方參數）
// - 在 LINE 裡打開任何頁面：加上這個參數重新導向（root layout 的 beforeInteractive script，畫面出來前就跳）
// - 已經帶著參數還在 LINE 裡 = LINE 沒接手：不再跳（避免無限重新整理），改顯示提示請群友自己點「用預設瀏覽器開啟」
// - 到了手機瀏覽器後把參數從網址拿掉（群友複製網址時不會帶著）
// 第一次在手機瀏覽器要登入 LINE：iPhone 上跳去 LINE App 按一下允許就回來（2026-12-03 使用者實測）

export const EXTERNAL_PARAM = 'openExternalBrowser'

// LINE App 內建瀏覽器的識別字串帶「Line/版本號」
export const isLineInApp = (ua: string) => /\bLine\/\d/i.test(ua)

// 要不要導向：在 LINE 裡、網址還沒帶參數才導向；回傳要導向的網址，不用導向回傳 null
export function externalBrowserUrl(href: string, ua: string): string | null {
    if (!isLineInApp(ua)) return null
    const url = new URL(href)
    if (url.searchParams.get(EXTERNAL_PARAM) === '1') return null
    url.searchParams.set(EXTERNAL_PARAM, '1')
    return url.toString()
}

// 到了手機瀏覽器（不在 LINE 裡）還帶著參數：回傳拿掉參數後的網址；不用處理回傳 null
export function stripExternalParam(href: string, ua: string): string | null {
    if (isLineInApp(ua)) return null
    const url = new URL(href)
    if (!url.searchParams.has(EXTERNAL_PARAM)) return null
    url.searchParams.delete(EXTERNAL_PARAM)
    return url.toString()
}

// root layout 的 beforeInteractive script：在畫面出來前導向
// 跟 externalBrowserUrl 同樣的規則（這裡不能 import，寫成字串；測試會比對兩者結果一致）
export const LINE_REDIRECT_SCRIPT = `(function(){try{var ua=navigator.userAgent;if(!/\\bLine\\/\\d/i.test(ua))return;var u=new URL(location.href);if(u.searchParams.get('${EXTERNAL_PARAM}')==='1')return;u.searchParams.set('${EXTERNAL_PARAM}','1');location.replace(u.toString())}catch(e){}})()`
