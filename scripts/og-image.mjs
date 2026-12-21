// 產生 LINE / 社群分享的預設預覽圖 public/og-default.png（1200×630）
// 卡盒沒有存在 R2 的卡圖、或貼的是大廳等其他頁面時用這張；要換圖可以直接換掉 png，或改這裡的文字後重跑
// 用法：node scripts/og-image.mjs（用本機 Chrome 截圖，字型用系統的微軟正黑體）
import fs from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'

const chrome = [
    path.join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
].find((p) => fs.existsSync(p))
if (!chrome) throw new Error('找不到 Chrome')

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
  * { margin: 0; box-sizing: border-box; }
  body { width: 1200px; height: 630px; font-family: 'Microsoft JhengHei', 'PingFang TC', 'Noto Sans TC', sans-serif;
         background: #f6f0e4; color: #3b2f22; display: flex; align-items: center; justify-content: center; }
  .card { width: 1080px; height: 510px; border-radius: 40px; background: #fffaf1; border: 4px solid #e7d9bf;
          display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 28px; }
  .icon { font-size: 120px; line-height: 1; }
  h1 { font-size: 92px; font-weight: 800; letter-spacing: 6px; }
  p { font-size: 40px; color: #7a6a55; letter-spacing: 4px; }
  .bar { width: 160px; height: 10px; border-radius: 5px; background: #059669; }
</style></head><body><div class="card">
  <div class="icon">🃏</div><h1>遊戲王群組預購</h1><div class="bar"></div><p>單卡預購・號碼牌・剩卡加購</p>
</div></body></html>`

const browser = await puppeteer.launch({ executablePath: chrome, headless: true, defaultViewport: { width: 1200, height: 630 } })
try {
    const page = await browser.newPage()
    await page.setContent(html, { waitUntil: 'load' })
    const out = path.resolve('public', 'og-default.png')
    await page.screenshot({ path: out })
    console.log(`已產生 ${out}`)
} finally {
    await browser.close()
}
