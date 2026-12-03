// 群友端配色：暖米色（配色 A），每個人可以自己切換深色模式（存在這台裝置的 localStorage）
// - 只套用群友端（/admin 以外的頁面）；後台維持原本的顏色
// - 做法：<html> 加 class，globals.css 在這個 class 底下改寫 Tailwind 的白色與灰階等顏色變數，頁面的 class 不用改
//   player-theme：暖米色；再加 player-dark：深色
// - 第一次載入在畫面出來前就加好（root layout 的 beforeInteractive script），不會先閃一下白色；
//   之後在前台 / 後台之間切換頁面由 PlayerThemeSync 跟著網址更新

export const THEME_CLASS = 'player-theme'
export const DARK_CLASS = 'player-dark'
export const DARK_STORAGE_KEY = 'player-dark-mode'

export const isPlayerPath = (pathname: string) => !(pathname === '/admin' || pathname.startsWith('/admin/'))

// 跟 isPlayerPath 同樣的規則（這裡不能 import，寫成字串；測試會比對兩者結果一致）
export const PLAYER_THEME_SCRIPT = `(function(){try{var p=location.pathname;if(p==='/admin'||p.indexOf('/admin/')===0)return;var c=document.documentElement.classList;c.add('${THEME_CLASS}');if(localStorage.getItem('${DARK_STORAGE_KEY}')==='1')c.add('${DARK_CLASS}')}catch(e){}})()`
