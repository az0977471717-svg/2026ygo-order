// 確認朋友站的部署結果（npm run deploy:friend）
// 朋友的 repo 已改為公開，Vercel 的 Git 整合會在 git push friend main 後自動部署
// （Hobby 方案的私人 repo 只接受擁有者的 commit；公開 repo 依 Vercel 文件可以免費協作）。這個指令只負責：
// 1. 確認朋友 repo 的 main 和本機 main 一致（忘了 git push friend main 就先停下）
// 2. 等這個 commit 的 Vercel 部署狀態（GitHub commit status），最多約 10 分鐘
// 3. 回報結果；失敗時提示怎麼判斷是程式問題還是朋友那邊的設定問題（建置日誌在朋友的 Vercel，只有朋友看得到）

import { execFileSync } from 'node:child_process'

const FRIEND_REPO = 'az0977471717-svg/2026ygo-order'
const POLL_MS = 10_000
const TIMEOUT_MS = 10 * 60_000

const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const fail = (msg) => {
    console.error(`✗ ${msg}`)
    process.exit(1)
}

// gh 剛裝好時 PATH 可能還沒更新，退回預設安裝路徑
function findGh() {
    for (const cmd of ['gh', 'C:\\Program Files\\GitHub CLI\\gh.exe']) {
        try {
            run(cmd, ['--version'])
            return cmd
        } catch {}
    }
    return null
}
const gh = findGh()
if (!gh) fail('找不到 gh（GitHub CLI），請先安裝並 gh auth login。')

// 1. 朋友 repo 的 main 要和本機 main 一致
const remote = run('git', ['ls-remote', 'friend', 'refs/heads/main']).split(/\s+/)[0]
const local = run('git', ['rev-parse', 'main'])
if (!remote) fail('讀不到朋友 repo 的 main（git remote friend 是否設定好？）')
if (remote !== local) {
    fail(`朋友 repo 的 main（${remote.slice(0, 7)}）和本機 main（${local.slice(0, 7)}）不一樣，請先 git push friend main。`)
}
const version = run('git', ['describe', '--tags', '--always', remote])
console.log(`朋友 repo main：${remote.slice(0, 7)}（${version}）`)

// 2. 等 Vercel 回報這個 commit 的部署結果（同一個 commit 有多筆時看最新一筆）
console.log('等待 Vercel 部署結果（最多約 10 分鐘）…')
const startedAt = Date.now()
while (Date.now() - startedAt < TIMEOUT_MS) {
    let statuses
    try {
        statuses = JSON.parse(run(gh, ['api', `repos/${FRIEND_REPO}/commits/${remote}/statuses`]))
    } catch (e) {
        fail(`gh 查詢失敗：${e.stderr?.trim() || e.message}（gh 是否已登入？）`)
    }
    const latest = statuses.find((s) => s.context === 'Vercel')
    if (latest && latest.state !== 'pending') {
        if (latest.state === 'success') {
            console.log(`✓ 部署成功（${version}）：${latest.description}`)
            process.exit(0)
        }
        fail(
            `部署沒有成功：${latest.description}\n  詳細（朋友登入 Vercel 才看得到）：${latest.target_url}\n` +
                '  判斷方式：本機 npm run build 也失敗 → 程式問題，我們修；本機正常 → 朋友 Vercel 的設定或環境變數問題，' +
                '請朋友打開上面的連結，把建置日誌整段複製去問 AI 或傳過來。\n' +
                '  若是「Git author ... must have access」→ repo 可能還不是公開，或 Vercel 的 Git 連結還沒接回來。'
        )
    }
    await sleep(POLL_MS)
}
fail('10 分鐘內沒等到 Vercel 的結果：請確認朋友的 Vercel 專案已重新連結 Git（Settings → Git），或請朋友到 Deployments 頁面查看。')
